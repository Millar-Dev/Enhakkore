import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { audit } from '../services/audit';
import { z } from 'zod';
import { recordDeletedHost, settleSpacesOfDeletedHost } from '../services/spaceAge';
import { textContains } from '../lib/search';
import { assertPushEndpoint, publicVapidKey, sendPush } from '../services/push';
import { AGE_CATEGORY_CHANGE_COOLDOWN_DAYS, NOTIFICATION_TOPICS, MEMBER_ACTIVITY_LABELS, OPTIONAL_NOTIFICATIONS, PROFILE_FIELDS, VISIBILITY_LEVELS, ageGroup, inAgeCategoryCooldown, isSupportedLanguage } from '@enhakkore/shared';
import { DOB_LOCKED_MESSAGE, DobAlreadySaved, correctionLimitProblem, dayOf, dobIsLocked, parseDob, toMemberRequest, writeDateOfBirth } from '../services/dobCorrection';
import { notifyStaff } from '../services/notifications';
import { ApiError, route } from '../lib/http';
import { consumeTotp, decryptSecret } from '../lib/totp';
import { stringify } from '../lib/json';
import { announceDebtsOfDeleted, beforeDeletion, debtsToAnnounce } from '../services/accountDeletion';
import { prisma } from '../lib/prisma';
import { assertRecentAuth, requireAuth } from '../middleware/auth';
import { sendSecurityNotice } from '../services/securityNotices';
import { disconnectUser, revalidateUserSockets } from '../realtime/socket';
import { travellerStats } from '../services/stats';
import { usernameProblem } from '../services/usernames';
import { refreshRatings } from '../services/stats';
import { cannotPublish, holdPost, registerHeldPublisher, screenPost, sendHeld, withdrawHold } from '../services/contentScreening';
import { withdrawHeldPostsOfDeletedAccount } from '../services/heldPostRetention';
import { myHeldPosts, presentForAuthor } from '../services/heldPostQueue';
import { chooseMemberTheme, forgetMemberTheme, memberThemeState } from '../services/themes';
import type { Prisma } from '@prisma/client';
import { toDonation, toNotification, toPublicUser, toReview, toTripSummary } from '../serializers';
import { TRIP_SUMMARY_INCLUDE } from '../lib/includes';
import { credentialLimiter } from '../middleware/rateLimits';

export const meRouter = Router();

meRouter.use(requireAuth);

const profileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  avatarUrl: z.string().url().optional().or(z.literal('')),
  phone: z.string().trim().max(40).optional(),
  country: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
  bio: z.string().trim().max(600).optional(),
  headline: z.string().trim().max(120).optional(),
  interests: z.array(z.string().trim().min(1).max(60)).max(80).optional(),
  activityPrefs: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  profileVisibility: z.enum(['MEMBERS', 'HIDDEN']).optional(),
  username: z.string().trim().toLowerCase().max(20).optional(),
  coverImage: z.string().max(600).optional().or(z.literal('')),
  profileFields: z.record(z.enum(PROFILE_FIELDS), z.enum(VISIBILITY_LEVELS)).optional(),
  /** Can be added once; to correct it afterwards the member sends a correction request (age protections depend on it). */
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Preferred language (A3). Must be one Enhakkore offers; English is the default. */
  locale: z.string().trim().refine(isSupportedLanguage, 'That language is not available yet.').optional(),
});

/** Is this username free? */
meRouter.get(
  '/username-available',
  route(async (req, res) => {
    const username = String(req.query.u ?? '').trim().toLowerCase();
    const problem = await usernameProblem(username, req.auth!.id);
    res.json({ username, available: !problem, reason: problem });
  }),
);

/** Enhakkore Nearby preference. Off by default; detection itself needs the mobile app (see the page). */
meRouter.put(
  '/nearby',
  route(async (req, res) => {
    const { mode } = z.object({ mode: z.enum(['OFF', 'M4', 'M10']) }).parse(req.body);
    await prisma.user.update({ where: { id: req.auth!.id }, data: { nearbyMode: mode } });
    res.json({ mode, active: false, reason: 'Nearby discovery needs the Enhakkore mobile app. Web browsers cannot detect nearby phones.' });
  }),
);

/** The colour theme on this account, and the themes that can be chosen now. */
meRouter.get(
  '/theme',
  route(async (req, res) => {
    res.set('Cache-Control', 'private, no-store').json(await memberThemeState(req.auth!.id));
  }),
);

/** Choose a colour theme. One that an administrator has switched off is refused (409 theme_unavailable). */
meRouter.put(
  '/theme',
  route(async (req, res) => {
    const { theme } = z.object({ theme: z.string().max(60) }).strict().parse(req.body);
    res.set('Cache-Control', 'private, no-store').json(await chooseMemberTheme(req.auth!.id, theme));
  }),
);

/** Which optional notifications to receive, and quiet hours. Essential notices are always sent. */
meRouter.put(
  '/notification-prefs',
  route(async (req, res) => {
    const keys = OPTIONAL_NOTIFICATIONS.map((item) => item.key) as [string, ...string[]];
    const input = z
      .object({
        off: z.array(z.enum(keys)).max(30).default([]),
        v: z.literal(2).optional(),
        quietStart: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
        quietEnd: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
        channels: z.object({ push: z.boolean().default(true), email: z.boolean().default(false), whatsapp: z.boolean().default(false) }).optional(),
      })
      .parse(req.body);
    await prisma.user.update({ where: { id: req.auth!.id }, data: { notificationPrefs: JSON.stringify({ ...input, v: 2 }) } });
    res.json({ ...input, v: 2 });
  }),
);

/** Switch one channel on or off without touching the rest of the saved preferences. */
meRouter.patch(
  '/notification-prefs/channels',
  route(async (req, res) => {
    const input = z.object({ push: z.boolean().optional(), email: z.boolean().optional() }).strict().parse(req.body);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id }, select: { notificationPrefs: true } });
    let prefs: Record<string, unknown> = {};
    try { prefs = JSON.parse(user.notificationPrefs ?? '{}') ?? {}; } catch { prefs = {}; }
    const current = (prefs.channels ?? {}) as Record<string, boolean>;
    const next = { ...prefs, channels: { push: current.push !== false, email: !!current.email, whatsapp: false, ...input } };
    await prisma.user.update({ where: { id: req.auth!.id }, data: { notificationPrefs: JSON.stringify(next) } });
    res.json(next);
  }),
);

meRouter.patch(
  '/',
  route(async (req, res) => {
    const input = profileSchema.parse(req.body);
    if (input.username) {
      const problem = await usernameProblem(input.username, req.auth!.id);
      if (problem) throw ApiError.conflict(problem, 'username_unavailable');
    }
    // Date of birth (docs/nearby/AGE_SAFETY_POLICY.md): a member adds it once, while no valid
    // date is on file. After that it is locked: sending the same date is ignored, a different one
    // is refused (409 dob_locked) and the member sends a correction request for staff review
    // (POST /me/date-of-birth/correction). The age category always follows the saved date.
    let firstDob: Date | undefined;
    let firstDobFrom: Date | null = null;
    if (input.dateOfBirth) {
      const current = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id }, select: { dateOfBirth: true } });
      const dob = parseDob(input.dateOfBirth);
      if (dobIsLocked(current.dateOfBirth)) {
        if (dayOf(current.dateOfBirth) !== input.dateOfBirth) throw ApiError.conflict(DOB_LOCKED_MESSAGE, 'dob_locked');
      } else {
        firstDob = dob;
        firstDobFrom = current.dateOfBirth;
      }
    }
    const user = await prisma.user.update({
      where: { id: req.auth!.id },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl || null } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.country !== undefined ? { country: input.country } : {}),
        ...(input.city !== undefined ? { city: input.city } : {}),
        ...(input.bio !== undefined ? { bio: input.bio } : {}),
        ...(input.headline !== undefined ? { headline: input.headline || null } : {}),
        ...(input.interests ? { interests: JSON.stringify(Array.from(new Set(input.interests))) } : {}),
        ...(input.activityPrefs ? { activityPrefs: JSON.stringify(Array.from(new Set(input.activityPrefs))) } : {}),
        ...(input.profileVisibility ? { profileVisibility: input.profileVisibility } : {}),
        ...(input.username ? { username: input.username } : {}),
        ...(input.coverImage !== undefined ? { coverImage: input.coverImage || null } : {}),
        ...(input.profileFields ? { profileFields: JSON.stringify(input.profileFields) } : {}),
        ...(input.locale ? { locale: input.locale } : {}),
      },
      include: { organizer: { select: { id: true } } },
    });
    if (firstDob) {
      // Conditional on the date still being the one checked above (none or invalid): of concurrent
      // first writes exactly one wins; the others get 409 dob_locked (or succeed as a no-op when the
      // winner saved the same date).
      await writeDateOfBirth(req, user.id, firstDob, 'Date of birth added by the member', { firstSetFrom: firstDobFrom }).catch((error) => {
        if (!(error instanceof DobAlreadySaved)) throw error;
      });
      return res.json(toPublicUser(await prisma.user.findUniqueOrThrow({ where: { id: user.id }, include: { organizer: { select: { id: true } } } })));
    }
    res.json(toPublicUser(user));
  }),
);

/* --------------------------- Date-of-birth corrections --------------------------- */

/** The member's date-of-birth status: locked or not, their latest correction request, and any discovery pause. */
meRouter.get(
  '/date-of-birth',
  route(async (req, res) => {
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id }, select: { dateOfBirth: true, ageCategoryChangedAt: true } });
    const latest = await prisma.dobCorrectionRequest.findFirst({ where: { userId: req.auth!.id }, orderBy: { createdAt: 'desc' } });
    const paused = inAgeCategoryCooldown(me.ageCategoryChangedAt);
    res.json({
      dateOfBirth: dayOf(me.dateOfBirth),
      locked: dobIsLocked(me.dateOfBirth),
      ageCategory: ageGroup(me.dateOfBirth),
      request: latest ? toMemberRequest(latest) : null,
      discoveryPausedUntil: paused && me.ageCategoryChangedAt ? new Date(me.ageCategoryChangedAt.getTime() + AGE_CATEGORY_CHANGE_COOLDOWN_DAYS * 86_400_000).toISOString() : null,
    });
  }),
);

/**
 * Ask the safety team to correct a saved date of birth. Never applied
 * directly: staff review it (/cc/age-reviews). One pending request at a time,
 * at most a few a year. Audited without the dates.
 */
meRouter.post(
  '/date-of-birth/correction',
  route(async (req, res) => {
    const input = z.object({ dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter your date of birth.'), reason: z.string().trim().min(10, 'Tell the team briefly why the saved date is wrong.').max(500) }).parse(req.body);
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id }, select: { id: true, dateOfBirth: true, updatedAt: true } });
    if (!dobIsLocked(me.dateOfBirth)) throw ApiError.badRequest('You have no date of birth saved yet. Add it in your profile instead.');
    const requestedDob = parseDob(input.dateOfBirth);
    if (dayOf(me.dateOfBirth) === input.dateOfBirth) throw ApiError.badRequest('That is the date already saved.');
    const problem = await correctionLimitProblem(me.id);
    if (problem) throw ApiError.conflict(problem, 'correction_limit');
    // One pending request at a time, even under concurrent sends. The member's own row is the lock
    // token: the request is written first, then claimed with a conditional update on User.updatedAt
    // (the value read above, before the limit check). Of the requests that read the same value exactly
    // one claim succeeds; the others remove their row. A request that read the row after a claim also
    // finds the winner's row in the limit check (it was written before the claim), so it is refused.
    const created = await prisma.dobCorrectionRequest.create({ data: { userId: me.id, currentDob: me.dateOfBirth!, requestedDob, reason: input.reason } });
    const claimed = await prisma.user.updateMany({ where: { id: me.id, updatedAt: me.updatedAt }, data: { updatedAt: new Date(Math.max(Date.now(), me.updatedAt.getTime() + 1)) } });
    if (claimed.count !== 1) {
      await prisma.dobCorrectionRequest.delete({ where: { id: created.id } });
      const other = await prisma.dobCorrectionRequest.findFirst({ where: { userId: me.id, status: 'PENDING' }, select: { id: true } });
      throw other ? ApiError.conflict('You already have a correction request waiting for review.', 'correction_limit') : ApiError.conflict('Your profile changed at the same time. Try again.', 'dob_conflict');
    }
    const before = ageGroup(me.dateOfBirth);
    const after = ageGroup(requestedDob);
    await audit(req, { action: 'create', entityType: 'user', entityId: me.id, summary: `Date-of-birth correction requested by the member (category ${before === after ? `${after}, unchanged` : `${before} → ${after}`})`, sensitive: true });
    void notifyStaff('ages.edit', { type: 'SYSTEM_ALERT', title: 'Date-of-birth correction to review', body: before === after ? 'A member asked to correct their date of birth.' : 'A member asked for a date-of-birth correction that changes their age category.', link: '/admin/age-reviews' }).catch(() => undefined);
    res.status(201).json(toMemberRequest(created));
  }),
);

meRouter.get(
  '/stats',
  route(async (req, res) => {
    res.json(await travellerStats(req.auth!.id));
  }),
);

/* -------------------------------- Impact ---------------------------------- */

meRouter.get(
  '/donations',
  route(async (req, res) => {
    const donations = await prisma.donation.findMany({
      where: { userId: req.auth!.id, status: 'SUCCEEDED' },
      include: { project: true, booking: { select: { reference: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ items: donations.map(toDonation) });
  }),
);

/* ------------------------------ Saved trips -------------------------------- */

meRouter.get(
  '/saved',
  route(async (req, res) => {
    const saved = await prisma.savedTrip.findMany({
      where: { userId: req.auth!.id },
      include: {
        trip: {
          include: TRIP_SUMMARY_INCLUDE,
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ items: saved.map((row) => toTripSummary(row.trip)) });
  }),
);

meRouter.post(
  '/saved/:tripId',
  route(async (req, res) => {
    const existing = await prisma.savedTrip.findUnique({
      where: { userId_tripId: { userId: req.auth!.id, tripId: req.params.tripId } },
    });

    if (existing) {
      await prisma.savedTrip.delete({ where: { id: existing.id } });
      return res.json({ saved: false });
    }

    await prisma.savedTrip.create({ data: { userId: req.auth!.id, tripId: req.params.tripId } });
    res.json({ saved: true });
  }),
);

/* ----------------------------- Notifications ------------------------------ */

const TABS = ['all', 'unread', 'messages', 'requests', 'updates', 'archived'] as const;

/** My Notifications: tabs, search and paging. Counts are unread per tab (archived excluded). */
meRouter.get(
  '/notifications',
  route(async (req, res) => {
    const tab = z.enum(TABS).catch('all').parse(req.query.tab ?? 'all');
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const topic = NOTIFICATION_TOPICS.find((item) => item.key === req.query.topic) ?? null;
    const take = Math.min(60, Number(req.query.limit ?? 40) || 40);
    const before = typeof req.query.before === 'string' ? new Date(req.query.before) : undefined;
    const base = { userId: req.auth!.id };
    const where = {
      ...base,
      ...(tab === 'archived' ? { archivedAt: { not: null } } : { archivedAt: null }),
      ...(tab === 'unread' ? { read: false } : {}),
      ...(tab === 'messages' ? { category: 'MESSAGES' } : tab === 'requests' ? { category: 'REQUESTS' } : tab === 'updates' ? { category: 'UPDATES' } : {}),
      ...(topic ? { type: { in: topic.types } } : {}),
      ...(q ? { OR: [{ title: textContains(q) }, { body: textContains(q) }] } : {}),
      ...(before && !Number.isNaN(before.getTime()) ? { createdAt: { lt: before } } : {}),
    };
    const [items, unread, messages, requests, updates] = await Promise.all([
      prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take }),
      prisma.notification.count({ where: { ...base, read: false, archivedAt: null } }),
      prisma.notification.count({ where: { ...base, read: false, archivedAt: null, category: 'MESSAGES' } }),
      prisma.notification.count({ where: { ...base, read: false, archivedAt: null, category: 'REQUESTS' } }),
      prisma.notification.count({ where: { ...base, read: false, archivedAt: null, category: 'UPDATES' } }),
    ]);
    res.json({
      items: items.map((item) => ({ ...toNotification(item), category: item.category, archived: !!item.archivedAt })),
      unread,
      counts: { unread, messages, requests, updates },
      hasMore: items.length === take,
    });
  }),
);

meRouter.post(
  '/notifications/read',
  route(async (req, res) => {
    const input = z.object({ ids: z.array(z.string()).max(200).optional(), read: z.boolean().default(true) }).parse(req.body ?? {});
    await prisma.notification.updateMany({
      where: { userId: req.auth!.id, ...(input.ids ? { id: { in: input.ids } } : {}) },
      data: { read: input.read },
    });
    res.json({ ok: true });
  }),
);

/** Delete notifications for good (the member's own only). Essential security notices can be deleted too: they are copies, the account log keeps its own record. */
meRouter.post(
  '/notifications/delete',
  route(async (req, res) => {
    const input = z.object({ ids: z.array(z.string()).min(1).max(200).optional(), allArchived: z.boolean().optional() }).parse(req.body ?? {});
    if (!input.ids && !input.allArchived) throw ApiError.badRequest('Choose what to delete.');
    const removed = await prisma.notification.deleteMany({ where: { userId: req.auth!.id, ...(input.ids ? { id: { in: input.ids } } : { archivedAt: { not: null } }) } });
    res.json({ ok: true, removed: removed.count });
  }),
);

/** Archive (clear from the inbox) or bring back. Archiving also marks as read. */
meRouter.post(
  '/notifications/archive',
  route(async (req, res) => {
    const input = z.object({ ids: z.array(z.string()).max(200).optional(), archive: z.boolean().default(true), allRead: z.boolean().optional() }).parse(req.body ?? {});
    await prisma.notification.updateMany({
      where: { userId: req.auth!.id, ...(input.ids ? { id: { in: input.ids } } : {}), ...(input.allRead ? { read: true } : {}) },
      data: input.archive ? { archivedAt: new Date(), read: true } : { archivedAt: null },
    });
    res.json({ ok: true });
  }),
);

/* ------------------------------ Activity Centre ----------------------------- */

meRouter.get(
  '/activity',
  route(async (req, res) => {
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const groups: Record<string, string[]> = {
      communities: ['JOINED_COMMUNITY', 'CREATED_COMMUNITY', 'JOINED_GROUP', 'CREATED_GROUP'],
      study: ['JOINED_STUDY_GROUP', 'CREATED_STUDY_GROUP'],
      gaming: ['TOURNAMENT_REGISTERED', 'TOURNAMENT_CREATED', 'TOURNAMENT_COMPLETED', 'FRIEND_ADDED', 'TEAM_CREATED', 'TEAM_JOINED', 'GAMING_SESSION_JOINED', 'GAMING_SESSION_CREATED'],
      trips: ['TRIP_JOINED'],
      events: ['EVENT_REGISTERED', 'HOSTED_ACTIVITY', 'CREATED_ACTIVITY', 'ACTIVITY_REGISTERED'],
      saved: ['SAVED'],
    };
    const before = typeof req.query.before === 'string' ? new Date(req.query.before) : undefined;
    const items = await prisma.memberActivity.findMany({
      where: { userId: req.auth!.id, ...(groups[filter] ? { action: { in: groups[filter] } } : {}), ...(before && !Number.isNaN(before.getTime()) ? { createdAt: { lt: before } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ items: items.map((item) => ({ id: item.id, action: item.action, label: MEMBER_ACTIVITY_LABELS[item.action] ?? item.action, title: item.title, link: item.link, createdAt: item.createdAt })), hasMore: items.length === 50 });
  }),
);

/* ---------------------------------- Push ----------------------------------- */

meRouter.get(
  '/push/key',
  route(async (_req, res) => {
    res.json({ publicKey: await publicVapidKey() });
  }),
);

meRouter.post(
  '/push/subscribe',
  route(async (req, res) => {
    const input = z
      .object({
        // Web-push endpoints are always https to a public push service. Refuse
        // non-https, unusual ports and any endpoint that literally points at a
        // private/loopback address. Names are checked again at send time (see
        // services/push.ts), so a stored subscription cannot turn the sender into an SSRF.
        endpoint: z
          .string()
          .url()
          .max(1000)
          .refine((raw) => {
            try {
              assertPushEndpoint(raw);
              return true;
            } catch {
              return false;
            }
          }, 'That is not a valid push endpoint.'),
        keys: z.object({ p256dh: z.string().min(10).max(300), auth: z.string().min(4).max(100) }),
      })
      .parse(req.body);
    await prisma.pushSubscription.upsert({
      where: { endpoint: input.endpoint },
      create: { userId: req.auth!.id, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent: String(req.headers['user-agent'] ?? '').slice(0, 200) },
      update: { userId: req.auth!.id, p256dh: input.keys.p256dh, auth: input.keys.auth },
    });
    res.status(201).json({ ok: true });
  }),
);

meRouter.post(
  '/push/unsubscribe',
  route(async (req, res) => {
    const { endpoint } = z.object({ endpoint: z.string().url().max(1000) }).parse(req.body);
    await prisma.pushSubscription.deleteMany({ where: { endpoint, userId: req.auth!.id } });
    res.json({ ok: true });
  }),
);

/** The Enhakkore iPhone/Android app registers itself for notifications. */
meRouter.post(
  '/devices',
  route(async (req, res) => {
    const input = z
      .object({
        token: z.string().min(20).max(4096),
        platform: z.enum(['IOS', 'ANDROID']),
        // Optional (A3): the language this phone shows and the app version, for push text and support.
        locale: z.string().trim().refine(isSupportedLanguage).optional(),
        appVersion: z.string().trim().regex(/^\d{1,3}\.\d{1,3}\.\d{1,3}$/).optional(),
      })
      .parse(req.body);
    const extra = { ...(input.locale ? { locale: input.locale } : {}), ...(input.appVersion ? { appVersion: input.appVersion } : {}) };
    // A token belongs to one install; if someone else signed in on that phone before, it moves to this member.
    await prisma.deviceToken.upsert({
      where: { token: input.token },
      create: { userId: req.auth!.id, token: input.token, platform: input.platform, ...extra },
      update: { userId: req.auth!.id, platform: input.platform, lastSeenAt: new Date(), ...extra },
    });
    res.json({ ok: true });
  }),
);

/** Signing out of the app stops notifications to that phone. */
meRouter.post(
  '/devices/remove',
  route(async (req, res) => {
    const { token } = z.object({ token: z.string().min(1).max(4096) }).parse(req.body);
    await prisma.deviceToken.deleteMany({ where: { token, userId: req.auth!.id } });
    res.json({ ok: true });
  }),
);

/** Sends a test push to this member's devices and says honestly what the push service answered. */
meRouter.post(
  '/push/test',
  route(async (req, res) => {
    const devices = (await prisma.pushSubscription.count({ where: { userId: req.auth!.id } })) + (await prisma.deviceToken.count({ where: { userId: req.auth!.id } }));
    if (devices === 0) return res.json({ devices: 0, accepted: 0, message: 'Push is not switched on for any of your devices yet.' });
    const result = await sendPush(req.auth!.id, { title: 'Enhakkore test notification', body: 'Push notifications are working on this device.', link: '/account/notifications' });
    res.json({ devices, accepted: result.accepted, message: result.accepted > 0 ? 'The push service accepted it. It should appear on your device shortly — browsers do not confirm when it is shown.' : 'The push service did not accept it. Try switching push off and on again.' });
  }),
);

/* -------------------------------- Reviews --------------------------------- */

const reviewSchema = z.object({
  bookingReference: z.string().trim().min(1),
  rating: z.number().int().min(1, 'Choose a rating.').max(5),
  title: z.string().trim().max(120).optional(),
  body: z.string().trim().min(20, 'Tell other travellers a little more.').max(3000),
  photos: z.array(z.string().url()).max(6).default([]),
});

/**
 * Reviews are tied to a completed booking, never written freely. That link is
 * what makes ratings on this platform mean something.
 */
meRouter.post(
  '/reviews',
  route(async (req, res) => {
    const input = reviewSchema.parse(req.body);

    const booking = await prisma.booking.findUnique({
      where: { reference: input.bookingReference },
      include: { trip: true, departure: true, review: true },
    });

    if (!booking || booking.userId !== req.auth!.id) {
      throw ApiError.notFound('We could not find that booking.');
    }
    if (booking.review) {
      throw ApiError.conflict('You have already reviewed this trip.', 'already_reviewed');
    }
    if (booking.status === 'CANCELLED' || booking.status === 'REFUNDED') {
      throw ApiError.unprocessable('Cancelled bookings cannot be reviewed.', 'cancelled');
    }
    if (new Date(booking.departure.endDate).getTime() > Date.now()) {
      throw ApiError.unprocessable('You can review this trip once it has finished.', 'trip_not_finished');
    }
    // One review per booking, also while one is waiting for a moderator.
    if (await prisma.moderationHold.findFirst({ where: { surface: 'TRIP_REVIEW', contextId: booking.id, authorId: req.auth!.id, status: 'PENDING' }, select: { id: true } })) {
      throw ApiError.conflict('Your review of this trip is waiting for a moderator.', 'review_pending');
    }
    // Abusive-word moderation: a review with a listed word waits for a moderator.
    const matches = await screenPost({ title: input.title, body: input.body });
    if (matches) {
      const payload = { rating: input.rating, title: input.title ?? null, body: input.body, photos: input.photos };
      return sendHeld(res, await holdPost({ surface: 'TRIP_REVIEW', contextId: booking.id, authorId: req.auth!.id, payload, matches }));
    }

    const review = await createReview(prisma, booking, req.auth!.id, { ...input, title: input.title ?? null });
    await refreshRatings(booking.tripId, booking.trip.organizerId);

    res.status(201).json(toReview(review));
  }),
);

/** Saves a review and marks its booking completed. Used for new reviews and for held ones on approval. */
function createReview(
  db: Prisma.TransactionClient,
  booking: { id: string; tripId: string; trip: { organizerId: string } },
  userId: string,
  input: { rating: number; title: string | null; body: string; photos: string[] },
) {
  return db.review
    .create({
      data: {
        tripId: booking.tripId,
        organizerId: booking.trip.organizerId,
        userId,
        bookingId: booking.id,
        rating: input.rating,
        title: input.title,
        body: input.body,
        photos: stringify(input.photos),
      },
      include: { user: true, trip: { select: { title: true } } },
    })
    .then(async (review) => {
      await db.booking.update({ where: { id: booking.id }, data: { status: 'COMPLETED', completedAt: new Date() } });
      return review;
    });
}

registerHeldPublisher('TRIP_REVIEW', {
  async check(hold) {
    const booking = await prisma.booking.findUnique({ where: { id: hold.contextId }, include: { review: true } });
    if (!booking || booking.userId !== hold.authorId) throw cannotPublish('The booking for this review no longer exists.');
    if (booking.review) throw cannotPublish('The author has already reviewed this trip.');
    if (booking.status === 'CANCELLED' || booking.status === 'REFUNDED') throw cannotPublish('This booking was cancelled.');
  },
  async create(tx, hold, payload) {
    const booking = await tx.booking.findUniqueOrThrow({ where: { id: hold.contextId }, include: { trip: { select: { organizerId: true } } } });
    const review = await createReview(tx, booking, hold.authorId, {
      rating: Number(payload.rating),
      title: typeof payload.title === 'string' ? payload.title : null,
      body: String(payload.body),
      photos: Array.isArray(payload.photos) ? (payload.photos as string[]) : [],
    });
    return {
      id: review.id,
      after: async () => {
        await refreshRatings(booking.tripId, booking.trip.organizerId);
      },
    };
  },
  async link(hold) {
    const booking = await prisma.booking.findUnique({ where: { id: hold.contextId }, select: { trip: { select: { slug: true } } } });
    return booking ? `/travel/${booking.trip.slug}` : null;
  },
});

meRouter.get(
  '/reviews',
  route(async (req, res) => {
    const reviews = await prisma.review.findMany({
      where: { userId: req.auth!.id },
      include: { user: true, trip: { select: { title: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ items: reviews.map(toReview) });
  }),
);

/* -------------------------- Posts waiting for review -------------------------- */

/**
 * The member's own posts held by abusive-word moderation: waiting, published,
 * not published or withdrawn, with the same messages the app shows. Their own
 * text only — never the matched word or a moderator's internal note.
 */
meRouter.get(
  '/held-posts',
  route(async (req, res) => {
    const q = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN']).optional() }).parse(req.query);
    res.json(await myHeldPosts(req.auth!.id, q.status));
  }),
);

/** The author takes back a post that is still waiting. Nothing is published. */
meRouter.post(
  '/held-posts/:id/withdraw',
  route(async (req, res) => {
    const hold = await withdrawHold(req, String(req.params.id));
    res.json((await presentForAuthor([hold]))[0]);
  }),
);

/* --------------------------------- Sessions --------------------------------- */

/** The member's signed-in devices. */
meRouter.get(
  '/sessions',
  route(async (req, res) => {
    const rows = await prisma.session.findMany({ where: { userId: req.auth!.id, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: 'desc' }, take: 30 });
    res.json({ items: rows.map((row) => ({ id: row.id, userAgent: row.userAgent, createdAt: row.createdAt, lastSeenAt: row.lastSeenAt, current: row.id === req.auth!.sessionId })) });
  }),
);

/**
 * Signs devices out: `others` (every session but this one), or one session by id.
 * Signing out THIS device is always allowed. Signing out any other device needs
 * step-up (A6: a full sign-in in the last 10 minutes or an X-Reauth token), so a
 * stolen or renewed session cannot sign the holder out everywhere. Only the
 * caller's own sessions are ever touched. The holder is told when another
 * device was signed out.
 */
meRouter.post(
  '/sessions/:id/revoke',
  route(async (req, res) => {
    const others = req.params.id === 'others';
    const current = !others && req.params.id === req.auth!.sessionId;
    if (!current) await assertRecentAuth(req);
    const result = await prisma.session.updateMany({
      where: { userId: req.auth!.id, revokedAt: null, ...(others ? { id: { not: req.auth!.sessionId } } : { id: req.params.id }) },
      data: { revokedAt: new Date(), revokedBy: req.auth!.id },
    });
    await revalidateUserSockets(req.auth!.id);
    if (!current && result.count > 0) {
      await audit(req, { action: 'security', entityType: 'users', entityId: req.auth!.id, summary: `Signed out ${result.count} other device${result.count === 1 ? '' : 's'}`, sensitive: true });
      await sendSecurityNotice(req.auth!.id, 'others_signed_out', result.count);
    }
    res.json({ ok: true });
  }),
);

/** Shown above the password on the "Delete my account" screen. */
meRouter.get(
  '/delete-account/summary',
  route(async (req, res) => {
    res.json(await beforeDeletion(req.auth!.id));
  }),
);

/**
 * Delete my account (App Store and Play Store require this inside the app).
 *
 * Confirmed with the password. Everything that identifies the person is
 * erased at once: name, email, username, photo, phone, bio, birthday, location,
 * two-factor secret, sessions, devices, Nearby, saved items, friends, blocks,
 * notifications and Nia history. The sign-in email is freed, so the person can
 * join again later with it. What other people or the law still need stays, but
 * no longer points to anyone: messages already sent show "Deleted member", and
 * bookings and payments are kept for the accounts. The owner account cannot
 * delete itself (that would lock everyone out of the control centre).
 */
meRouter.post(
  '/delete-account',
  // It checks the password: wrong guesses are limited per account, as on the sign-in routes.
  credentialLimiter(),
  route(async (req, res) => {
    const input = z
      .object({ password: z.string().min(1).max(200), confirm: z.literal('DELETE'), code: z.string().trim().max(10).optional() })
      .parse(req.body);
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id } });
    const bcrypt = (await import('bcryptjs')).default;
    if (!(await bcrypt.compare(input.password, me.passwordHash))) throw ApiError.badRequest('Your password is not correct.');
    // With two-step sign-in on, a password alone never deletes the account: the current
    // authenticator code is needed too (same codes and messages as sign-in, one use per code).
    // 403, not 401: the session is fine, and clients treat 401 as signed out.
    // Lost authenticator: team-assisted reset (POST /cc/people/people/:id/two-factor/reset).
    if (me.totpEnabled) {
      if (!input.code) {
        throw new ApiError(403, 'Enter the 6-digit code from your authenticator app to delete your account.', 'two_factor_required');
      }
      const secret = me.totpSecret ? decryptSecret(me.totpSecret) : null;
      if (!secret || !(await consumeTotp(me.id, secret, input.code))) {
        throw new ApiError(403, 'That code is not right. Check your authenticator app and try again.', 'two_factor_invalid');
      }
    }
    if (me.role === 'ADMIN' && !me.adminRoleId) throw ApiError.forbidden('The owner account cannot be deleted from the app. Hand ownership to someone else first.');

    const id = me.id;
    // Money owed back stays owed. Whatever goes wrong with telling Finance, the account is still deleted: the debts stay on their list.
    const owed = await debtsToAnnounce(id).catch(() => []);
    const randomHash = await bcrypt.hash(randomUUID() + randomUUID(), 10);
    // Each removal stands alone: one missing table must not leave personal data behind.
    const removals = [
      prisma.session.deleteMany({ where: { userId: id } }),
      prisma.pushSubscription.deleteMany({ where: { userId: id } }),
      prisma.nearbyPreference.deleteMany({ where: { userId: id } }),
      prisma.nearbyLocation.deleteMany({ where: { userId: id } }),
      prisma.savedItem.deleteMany({ where: { userId: id } }),
      prisma.notification.deleteMany({ where: { userId: id } }),
      prisma.niaConversation.deleteMany({ where: { userId: id } }),
      prisma.memberActivity.deleteMany({ where: { userId: id } }),
      prisma.connection.deleteMany({ where: { OR: [{ requesterId: id }, { addresseeId: id }] } }),
      prisma.block.deleteMany({ where: { OR: [{ blockerId: id }, { blockedId: id }] } }),
      prisma.passwordResetToken.deleteMany({ where: { userId: id } }),
      prisma.emailVerificationCode.deleteMany({ where: { userId: id } }),
      prisma.deviceToken.deleteMany({ where: { userId: id } }),
      forgetMemberTheme(id),
    ];
    const results = await Promise.allSettled(removals);
    results.forEach((r) => { if (r.status === 'rejected') console.error('[delete-account] cleanup step failed', r.reason); });
    // The spaces this person hosted keep their age category (only the category is kept, never the
    // date): written before the date of birth is erased, and the deletion stops if it cannot be (B2).
    await recordDeletedHost(id, me.dateOfBirth);
    // A deleted account is never staff (B3, B17): the staff type and every extra role go with it.
    await prisma.userAdminRole.deleteMany({ where: { userId: id } });

    await prisma.user.update({
      where: { id },
      data: {
        status: 'DELETED',
        statusReason: 'Deleted by the member',
        email: `deleted-${id}@deleted.invalid`,
        passwordHash: randomHash,
        passwordChangedAt: new Date(),
        name: 'Deleted member',
        username: null,
        avatarUrl: null,
        coverImage: null,
        phone: null,
        bio: null,
        headline: null,
        city: null,
        dateOfBirth: null,
        interests: '[]',
        activityPrefs: '[]',
        gamingProfile: '{}',
        profileFields: '{}',
        profileVisibility: 'HIDDEN',
        nearbyMode: 'OFF',
        nearbyGaming: false,
        friendLocation: false,
        approxLat: null,
        approxLng: null,
        approxLocatedAt: null,
        totpSecret: null,
        totpEnabled: false,
        adminRoleId: null,
        ...(me.role === 'STAFF' || me.role === 'ADMIN' ? { role: 'TRAVELER' } : {}),
      },
    });
    await disconnectUser(id);
    // An under-16 host's spaces: members of the other category lose their place, joining pauses until
    // the safety team reviews them, and the team is told (one notice per space, naming no child).
    await settleSpacesOfDeletedHost(id).catch((error) => console.error('[delete-account] settling hosted spaces failed', error instanceof Error ? error.message : error));
    // B9: an organiser application still waiting for a decision is closed: it can never be approved now. Decided ones keep their decision.
    const closed = await prisma.organiserApplication.updateMany({ where: { userId: id, status: { in: ['SUBMITTED', 'UNDER_REVIEW', 'MORE_INFO'] } }, data: { status: 'CLOSED', reviewedAt: new Date() } }).catch((error) => { console.error('[delete-account] closing organiser applications failed', error instanceof Error ? error.message : error); return { count: 0 }; });
    if (closed.count) await audit(null, { action: 'organiser_application.review', entityType: 'OrganiserApplication', entityId: null, summary: `${closed.count} organiser application(s) closed: the applicant deleted their account`, actorLabel: 'System' });
    await audit(req, { action: 'ACCOUNT_DELETED', entityType: 'User', entityId: id, summary: 'A member deleted their own account', actorLabel: 'Deleted member' });
    // Held posts still waiting for review are withdrawn, never published. If this fails, the
    // retention job withdraws them later; their content is removed 90 days after the deletion.
    await withdrawHeldPostsOfDeletedAccount(id).catch((error) => console.error('[delete-account] withdrawing held posts failed', error instanceof Error ? error.message : error));
    await announceDebtsOfDeleted(owed).catch((error) => console.error('[delete-account] finance was not told about money owed', error instanceof Error ? error.name : 'error'));
    res.json({ ok: true });
  }),
);
