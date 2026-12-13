import { Router } from 'express';
import { z } from 'zod';
import { ApiError, route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { assertPermission } from '../../middleware/auth';
import { audit } from '../../services/audit';
import { NEARBY_DEFAULTS, nearbyConfig, saveNearbyConfig, type NearbyConfig } from '../../services/nearby';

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
  const keys = ['enabled', 'location_updates', 'matches', 'notifications', 'notifications_grouped', 'notifications_suppressed', 'push_delivered', 'push_not_delivered', 'permission_denied', 'rejected_implausible', 'reports'];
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
  minorPolicy: z.enum(['AGE_GROUPS', 'DISABLED', 'MINORS_ONLY']).transform((v) => (v === 'MINORS_ONLY' ? 'AGE_GROUPS' : v)),
  maxSpeedKmh: z.number().int().min(50).max(2000),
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
