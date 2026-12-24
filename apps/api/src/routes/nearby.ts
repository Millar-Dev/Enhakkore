import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { ApiError, route } from '../lib/http';
import { prisma } from '../lib/prisma';
import { alertNewReport, fileReport, ALREADY_REPORTED } from '../services/reports';
import { requireAuth } from '../middleware/auth';
import { warmOwnerPresence } from '../services/ownerPresence';
import {
  NEARBY_CONSENT_VERSION,
  SUSPENDED_REASON,
  bump,
  currentMatches,
  dismiss,
  eligibility,
  isUnder16,
  nearbyConfig,
  otherInMatch,
  preferenceOf,
  radiusChoices,
  updateLocation,
  withdraw,
} from '../services/nearby';

/**
 * Enhakkore Nearby for members. Everything here is about the signed-in member
 * only: there is no way to ask for another member's position, and no response
 * contains coordinates of anyone.
 */
export const nearbyRouter = Router();
nearbyRouter.use(requireAuth);
// Whether the website owner is invisible: Nearby's eligibility check reads it.
nearbyRouter.use(warmOwnerPresence);

// At most one position every few seconds per person (the service also ignores updates sent too often).
const locationLimiter = rateLimit({
  windowMs: 60_000,
  limit: process.env.NODE_ENV === 'test' ? 10_000 : 12,
  keyGenerator: (req) => (req as unknown as { auth?: { id: string } }).auth?.id ?? 'anon',
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Too many location updates. Nearby will try again shortly.' } },
});

async function state(userId: string) {
  const [config, pref, user, location] = await Promise.all([
    nearbyConfig(),
    preferenceOf(userId),
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, status: true, dateOfBirth: true, ageCategoryChangedAt: true, profileVisibility: true } }),
    prisma.nearbyLocation.findUnique({ where: { userId }, select: { updatedAt: true, expiresAt: true } }),
  ]);
  const checked = eligibility(user, config);
  const ok: typeof checked = pref?.suspendedAt ? { ok: false, code: 'suspended', reason: SUSPENDED_REASON } : checked;
  // Under-16s have one distance only: within 2 km.
  const choices = ok.ok && isUnder16(ok.group) ? [config.maxRadiusM] : radiusChoices(config);
  const consented = pref?.consentVersion === NEARBY_CONSENT_VERSION;
  const status = !pref || pref.status === 'OFF' ? 'OFF' : !consented ? 'OFF' : pref.status;
  return {
    config: {
      enabled: config.enabled,
      autoDetect: config.autoDetect,
      manualDiscovery: config.manualDiscovery,
      cards: config.cards,
      push: config.push,
      radiusChoices: choices,
      freshnessSec: config.freshnessSec,
      minUpdateIntervalSec: config.minUpdateIntervalSec,
    },
    consentVersion: NEARBY_CONSENT_VERSION,
    eligible: ok.ok,
    reason: ok.ok ? null : ok.reason,
    // Under-16s only ever see, and are seen as, "within 2 km".
    coarseOnly: ok.ok && isUnder16(ok.group),
    // Suspended by the safety team: Nearby cannot be turned on until restored.
    suspended: !!pref?.suspendedAt,
    settings: {
      status,
      invisible: pref?.invisible ?? false,
      autoDetect: pref?.autoDetect ?? true,
      radiusM: choices.includes(pref?.radiusM ?? 0) ? pref!.radiusM : choices[0]!,
      notify: pref?.notify ?? true,
      sharedInterestAlerts: pref?.sharedInterestAlerts ?? true,
      showPhoto: pref?.showPhoto ?? true,
      showUsername: pref?.showUsername ?? true,
      showInterests: pref?.showInterests ?? true,
      consentedAt: consented ? pref!.consentAt : null,
      locationPermission: pref?.locationPermission ?? 'UNKNOWN',
      updatedAt: pref?.updatedAt ?? null,
    },
    // Only whether a fresh position is on file and when it expires — never the position.
    location: location && location.expiresAt > new Date() ? { updatedAt: location.updatedAt, expiresAt: location.expiresAt } : null,
  };
}

nearbyRouter.get(
  '/',
  route(async (req, res) => {
    const s = await state(req.auth!.id);
    const matches = s.settings.status === 'ACTIVE' && !s.settings.invisible && s.eligible ? await currentMatches(req.auth!.id) : [];
    res.json({ ...s, matches });
  }),
);

const SettingsInput = z.object({
  status: z.enum(['OFF', 'ACTIVE', 'PAUSED']).optional(),
  invisible: z.boolean().optional(),
  autoDetect: z.boolean().optional(),
  radiusM: z.number().int().optional(),
  notify: z.boolean().optional(),
  sharedInterestAlerts: z.boolean().optional(),
  showPhoto: z.boolean().optional(),
  showUsername: z.boolean().optional(),
  showInterests: z.boolean().optional(),
  /** True when the member has just read and accepted the Nearby explanation. */
  consent: z.literal(true).optional(),
  locationPermission: z.enum(['GRANTED', 'DENIED', 'PROMPT', 'UNSUPPORTED', 'UNKNOWN']).optional(),
});

nearbyRouter.put(
  '/settings',
  route(async (req, res) => {
    const input = SettingsInput.parse(req.body);
    const userId = req.auth!.id;
    const [config, pref, user] = await Promise.all([
      nearbyConfig(),
      preferenceOf(userId),
      prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, status: true, dateOfBirth: true, ageCategoryChangedAt: true, profileVisibility: true } }),
    ]);
    const consented = input.consent === true || pref?.consentVersion === NEARBY_CONSENT_VERSION;
    if (input.status === 'ACTIVE') {
      if (!consented) throw ApiError.badRequest('Read and accept how Nearby works before turning it on.');
      if (pref?.suspendedAt) throw ApiError.forbidden(SUSPENDED_REASON);
      const ok = eligibility(user, config);
      if (!ok.ok) throw ApiError.forbidden(ok.reason);
    }
    if (input.radiusM !== undefined && !radiusChoices(config).includes(input.radiusM)) throw ApiError.badRequest('That distance is not available.');
    // Under-16s: any saved distance becomes 2 km (older apps may still send another value).
    const mine = eligibility(user, config);
    if (input.radiusM !== undefined && mine.ok && isUnder16(mine.group)) input.radiusM = config.maxRadiusM;
    if (input.locationPermission === 'DENIED' && pref?.locationPermission !== 'DENIED') await bump('permission_denied');
    const data = {
      ...(input.status ? { status: input.status } : {}),
      ...(input.invisible !== undefined ? { invisible: input.invisible } : {}),
      ...(input.autoDetect !== undefined ? { autoDetect: input.autoDetect } : {}),
      ...(input.radiusM !== undefined ? { radiusM: input.radiusM } : {}),
      ...(input.notify !== undefined ? { notify: input.notify } : {}),
      ...(input.sharedInterestAlerts !== undefined ? { sharedInterestAlerts: input.sharedInterestAlerts } : {}),
      ...(input.showPhoto !== undefined ? { showPhoto: input.showPhoto } : {}),
      ...(input.showUsername !== undefined ? { showUsername: input.showUsername } : {}),
      ...(input.showInterests !== undefined ? { showInterests: input.showInterests } : {}),
      ...(input.consent ? { consentVersion: NEARBY_CONSENT_VERSION, consentAt: new Date() } : {}),
      ...(input.locationPermission ? { locationPermission: input.locationPermission } : {}),
    };
    const saved = await prisma.nearbyPreference.upsert({
      where: { userId },
      create: { userId, radiusM: radiusChoices(config)[0]!, ...data },
      update: data,
    });
    if (input.status === 'ACTIVE' && pref?.status !== 'ACTIVE') await bump('enabled');
    // Paused, off or invisible: the position is deleted and every match ends at once.
    if (saved.status !== 'ACTIVE' || saved.invisible) await withdraw(userId);
    res.json(await state(userId));
  }),
);

/** Withdraw consent: Nearby off, position deleted, consent cleared. */
nearbyRouter.delete(
  '/',
  route(async (req, res) => {
    const userId = req.auth!.id;
    await withdraw(userId);
    await prisma.nearbyPreference.updateMany({ where: { userId }, data: { status: 'OFF', consentVersion: null, consentAt: null } });
    res.json(await state(userId));
  }),
);

nearbyRouter.post(
  '/location',
  locationLimiter,
  route(async (req, res) => {
    const input = z
      .object({
        lat: z.number().finite().min(-90).max(90),
        lng: z.number().finite().min(-180).max(180),
        accuracy: z.number().finite().min(0).max(100_000),
      })
      .parse(req.body);
    // (0, 0) is what broken devices report; it is never a real member's position.
    if (Math.abs(input.lat) < 1e-6 && Math.abs(input.lng) < 1e-6) throw ApiError.badRequest('That location is not valid.');
    const result = await updateLocation(req.auth!.id, input);
    res.json({ ...result, matches: await currentMatches(req.auth!.id) });
  }),
);

nearbyRouter.get(
  '/matches',
  route(async (req, res) => {
    res.json({ items: await currentMatches(req.auth!.id) });
  }),
);

nearbyRouter.post(
  '/matches/:id/dismiss',
  route(async (req, res) => {
    if (!(await dismiss(req.auth!.id, req.params.id!))) throw ApiError.notFound();
    res.json({ ok: true });
  }),
);

/** Report (and optionally block) the member behind a Nearby card. The reported member is never told who reported them. */
nearbyRouter.post(
  '/matches/:id/report',
  route(async (req, res) => {
    const input = z.object({ reason: z.string().trim().min(3).max(120), details: z.string().trim().max(2000).optional(), block: z.boolean().default(false) }).parse(req.body);
    const otherId = await otherInMatch(req.auth!.id, req.params.id!);
    if (!otherId) throw ApiError.notFound();
    const { report, duplicate } = await fileReport({ reporterId: req.auth!.id, targetType: 'USER', targetId: otherId, reason: input.reason, details: ['Reported from Enhakkore Nearby', input.details].filter(Boolean).join('\n') });
    if (!duplicate) void alertNewReport(report, { subjectUserId: otherId });
    if (input.block) {
      await prisma.block.upsert({ where: { blockerId_blockedId: { blockerId: req.auth!.id, blockedId: otherId } }, create: { blockerId: req.auth!.id, blockedId: otherId }, update: {} });
      await prisma.connection.deleteMany({ where: { OR: [{ requesterId: req.auth!.id, addresseeId: otherId }, { requesterId: otherId, addresseeId: req.auth!.id }] } });
    }
    await dismiss(req.auth!.id, req.params.id!);
    if (duplicate) return void res.json({ ok: true, alreadyReported: true, message: ALREADY_REPORTED });
    await bump('reports');
    res.status(201).json({ ok: true, message: 'Thank you. The safety team will review it.' });
  }),
);
