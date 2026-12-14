import { Router } from 'express';
import { z } from 'zod';
import { ApiError, route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { assertPermission } from '../../middleware/auth';
import { audit } from '../../services/audit';
import { MINIMUM_AGE, ageFrom, ageGroup } from '@enhakkore/shared';
import { textContains } from '../../lib/search';
import { NEARBY_DEFAULTS, nearbyConfig, saveNearbyConfig, withdraw, type NearbyConfig } from '../../services/nearby';
import { writeDateOfBirth } from '../../services/dobCorrection';

/**
 * Admin → Platform settings → Enhakkore Nearby. Settings and counts only:
 * there is deliberately no list of members' positions and no map.
 */
export const nearbyAdminRouter = Router();

nearbyAdminRouter.get('/nearby', route(async (req, res) => {
  assertPermission(req, 'settings.view');
  const now = new Date();
  const since7 = new Date(now.getTime() - 7 * 24 * 3600_000).toISOString().slice(0, 10);
  const [config, enabled, paused, invisible, activeLocations, openMatches, stats] = await Promise.all([
    nearbyConfig(),
    prisma.nearbyPreference.count({ where: { status: 'ACTIVE' } }),
    prisma.nearbyPreference.count({ where: { status: 'PAUSED' } }),
    prisma.nearbyPreference.count({ where: { invisible: true } }),
    prisma.nearbyLocation.count({ where: { expiresAt: { gt: now } } }),
    prisma.nearbyMatch.count({ where: { status: 'NEAR' } }),
    prisma.nearbyStat.findMany({ where: { day: { gte: since7 } } }),
  ]);
  const today = now.toISOString().slice(0, 10);
  const sum = (key: string, day?: string) => stats.filter((s) => s.key === key && (!day || s.day === day)).reduce((n, s) => n + s.count, 0);
  const keys = ['enabled', 'location_updates', 'matches', 'notifications', 'notifications_grouped', 'notifications_suppressed', 'push_delivered', 'push_not_delivered', 'permission_denied', 'rejected_implausible', 'rejected_rate', 'reports'];
  res.json({
    config,
    defaults: NEARBY_DEFAULTS,
    canEdit: req.auth!.role === 'ADMIN',
    now: { membersOn: enabled, paused, invisible, freshLocations: activeLocations, pairsNearNow: openMatches },
    today: Object.fromEntries(keys.map((k) => [k, sum(k, today)])),
    last7Days: Object.fromEntries(keys.map((k) => [k, sum(k)])),
  });
}));

const ConfigInput = z.object({
  enabled: z.boolean(),
  autoDetect: z.boolean(),
  manualDiscovery: z.boolean(),
  cards: z.boolean(),
  push: z.boolean(),
  radiusChoices: z.array(z.number().int().min(50).max(5000)).min(1).max(6),
  defaultRadiusM: z.number().int().min(50).max(5000),
  minRadiusM: z.number().int().min(50).max(5000),
  maxRadiusM: z.number().int().min(50).max(5000),
  freshnessSec: z.number().int().min(30).max(1800),
  minUpdateIntervalSec: z.number().int().min(5).max(600),
  maxAccuracyM: z.number().int().min(10).max(1000),
  exitMarginPct: z.number().int().min(0).max(100),
  cooldownMin: z.number().int().min(1).max(1440),
  maxNotificationsPerDay: z.number().int().min(0).max(50),
  sharedInterestNotifications: z.boolean(),
  maxSpeedKmh: z.number().int().min(50).max(2000),
  // Minutes before a pair that separated can match again (anti-probing). Never below 5.
  rematchMin: z.number().int().min(5).max(240).default(15),
});

// Only the owner (Super Admin) changes Nearby: it affects members' safety.
nearbyAdminRouter.put('/nearby', route(async (req, res) => {
  assertPermission(req, 'settings.edit');
  if (req.auth!.role !== 'ADMIN') throw ApiError.forbidden('Only the owner can change Enhakkore Nearby settings.');
  const input = ConfigInput.parse(req.body) as NearbyConfig;
  if (input.minRadiusM > input.maxRadiusM) throw ApiError.badRequest('The minimum distance must not be more than the maximum.');
  if (input.defaultRadiusM < input.minRadiusM || input.defaultRadiusM > input.maxRadiusM) throw ApiError.badRequest('The default distance must be between the minimum and maximum.');
  const choices = [...new Set(input.radiusChoices)].filter((r) => r >= input.minRadiusM && r <= input.maxRadiusM).sort((a, b) => a - b);
  if (!choices.length) throw ApiError.badRequest('Keep at least one distance members can choose, between the minimum and maximum.');
  const before = await nearbyConfig();
  const next = { ...input, radiusChoices: choices };
  await saveNearbyConfig(next);
  const changed = (Object.keys(next) as (keyof NearbyConfig)[]).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(before[k]));
  await audit(req, { action: 'update', entityType: 'settings', entityId: 'nearby', summary: `Enhakkore Nearby settings changed: ${changed.join(', ') || 'nothing'}${!next.enabled && before.enabled ? ' (switched off for everyone; all positions deleted)' : ''}`, sensitive: true });
  res.json({ ok: true, config: next });
}));

/* ------------------------------------------------ age safety: per-account moderation */

/**
 * Find a member to review: their Nearby status, suspension and age category
 * (computed from the stored date of birth). Never their position.
 */
nearbyAdminRouter.get('/nearby/accounts', route(async (req, res) => {
  assertPermission(req, 'members.view');
  const q = typeof req.query.q === 'string' ? req.query.q.trim().replace(/^@/, '').slice(0, 80) : '';
  const suspendedOnly = req.query.suspended === '1';
  if (!q && !suspendedOnly) return res.json({ items: [] });
  const rows = await prisma.user.findMany({
    where: suspendedOnly
      ? { nearbyPreference: { suspendedAt: { not: null } } }
      : { OR: [{ username: textContains(q.toLowerCase()) }, { email: textContains(q.toLowerCase()) }, { name: textContains(q) }] },
    select: { id: true, name: true, username: true, email: true, dateOfBirth: true, status: true, nearbyPreference: { select: { status: true, invisible: true, suspendedAt: true, suspendedReason: true } } },
    take: 25,
    orderBy: { createdAt: 'desc' },
  });
  // How often a reviewed correction (or the owner) moved them between categories.
  const changes = rows.length
    ? await prisma.auditLog.groupBy({ by: ['entityId'], where: { entityType: 'user', entityId: { in: rows.map((r) => r.id) }, summary: { startsWith: 'Date of birth' }, AND: [{ summary: { contains: ' → ' } }] }, _count: { _all: true } })
    : [];
  const changeCount = new Map(changes.map((c) => [c.entityId, c._count._all]));
  res.json({
    items: rows.map((u) => ({
      id: u.id,
      name: u.name,
      username: u.username,
      email: u.email,
      status: u.status,
      // The date itself only for admins (who alone can correct it); other staff see the category.
      dateOfBirth: req.auth!.role === 'ADMIN' ? u.dateOfBirth : null,
      hasDateOfBirth: !!u.dateOfBirth,
      // Self-declared: a date of birth on file is not a verified age.
      ageVerified: false,
      ageCategory: ageGroup(u.dateOfBirth),
      categoryChanges: changeCount.get(u.id) ?? 0,
      nearby: { status: u.nearbyPreference?.status ?? 'OFF', invisible: u.nearbyPreference?.invisible ?? false, suspendedAt: u.nearbyPreference?.suspendedAt ?? null, suspendedReason: u.nearbyPreference?.suspendedReason ?? null },
    })),
  });
}));

/** Suspend one member's Nearby access. Their position is deleted and open matches end at once. Audited. */
nearbyAdminRouter.post('/nearby/accounts/:userId/suspend', route(async (req, res) => {
  assertPermission(req, 'members.edit');
  const { reason } = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.params.userId }, select: { id: true } });
  if (!user) throw ApiError.notFound('That member does not exist.');
  const data = { suspendedAt: new Date(), suspendedReason: reason, suspendedById: req.auth!.id };
  await prisma.nearbyPreference.upsert({ where: { userId: user.id }, create: { userId: user.id, ...data }, update: data });
  await withdraw(user.id);
  await audit(req, { action: 'update', entityType: 'user', entityId: user.id, summary: `Nearby access suspended: ${reason}`, sensitive: true });
  res.json({ ok: true, suspended: true });
}));

nearbyAdminRouter.post('/nearby/accounts/:userId/restore', route(async (req, res) => {
  assertPermission(req, 'members.edit');
  const pref = await prisma.nearbyPreference.findUnique({ where: { userId: req.params.userId } });
  if (!pref?.suspendedAt) throw ApiError.badRequest('Nearby is not suspended for this member.');
  // Restoring does not switch Nearby back on: the member chooses that themselves.
  await prisma.nearbyPreference.update({ where: { userId: pref.userId }, data: { suspendedAt: null, suspendedReason: null, suspendedById: null, status: 'OFF' } });
  await audit(req, { action: 'update', entityType: 'user', entityId: pref.userId, summary: 'Nearby access restored', sensitive: true });
  res.json({ ok: true, suspended: false });
}));

/**
 * Correct a member's date of birth directly (owner only, e.g. after checking a
 * document; everyday corrections go through /cc/age-reviews). The age category
 * follows from it on the server. A change of category applies the same
 * consequences as an approved request (services/dobCorrection.ts): Nearby off
 * and consent withdrawn, cross-category pending requests cancelled, under-16
 * profiles hidden and a 14-day discovery pause. Audited, with the reason and
 * the category before and after (never the dates themselves).
 */
nearbyAdminRouter.put('/members/:userId/date-of-birth', route(async (req, res) => {
  assertPermission(req, 'members.edit');
  if (req.auth!.role !== 'ADMIN') throw ApiError.forbidden('Only the owner can correct a date of birth.');
  const input = z.object({ dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().trim().min(5).max(300) }).parse(req.body);
  const dob = new Date(`${input.dateOfBirth}T00:00:00.000Z`);
  if (Number.isNaN(dob.getTime()) || dob > new Date()) throw ApiError.badRequest('That date of birth is not valid.');
  const age = ageFrom(dob);
  if (age === null || age > 120) throw ApiError.badRequest('That date of birth is not valid.');
  const user = await prisma.user.findUnique({ where: { id: req.params.userId }, select: { id: true } });
  if (!user) throw ApiError.notFound('That member does not exist.');
  const result = await writeDateOfBirth(req, user.id, dob, `Date of birth corrected by the owner${age < MINIMUM_AGE ? ' — below the minimum age' : ''}: ${input.reason}`);
  // Nearby is switched off in every case so the member re-joins in the right category.
  await prisma.nearbyPreference.updateMany({ where: { userId: user.id }, data: { status: 'OFF' } });
  await withdraw(user.id);
  res.json({ ok: true, ageCategory: result.after });
}));
