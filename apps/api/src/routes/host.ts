import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { slugify } from '@enhakkore/shared';
import { env } from '../env';
import { ApiError, route } from '../lib/http';
import { shortCode } from '../lib/ids';
import { parseList } from '../lib/json';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/auth';
import { recordActivity } from '../services/activity';
import { notifyMany, notifyStaff } from '../services/notifications';
import { syncPassesForListing } from '../services/passes';
import { organiserSections } from './hosting';
import { activityIsMixedAge, rosterFilter } from '../services/ageSafety';
import { defaultHostName } from '../services/ownerPresence';

/**
 * Host & Organise (Phase 2A): one dashboard for everything a member hosts,
 * and the full life of an activity — draft, publish, schedule (one-time,
 * recurring or ongoing), registrations, announcements, schedule changes,
 * per-session cancellation, pause, cancel and completion.
 *
 * Activities, sessions, participants and passes are the existing records:
 * the public activity page, Discover, search, the member's Account Centre and
 * the admin dashboard all read the same rows.
 */
export const hostRouter = Router();
hostRouter.use(requireAuth);

const limiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: env.isProduction ? 30 : 1000, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'You have created a lot in the last hour. Please try again later.' } } });

const USER = { id: true, name: true, username: true, avatarUrl: true, dateOfBirth: true } as const;

/** Activities owned by this member (organiser, or the account that created them). */
async function ownActivity(id: string, userId: string) {
  const activity = await prisma.activity.findFirst({ where: { id, OR: [{ organiserUserId: userId }, { createdById: userId }] } });
  if (!activity) throw ApiError.notFound('That activity is not yours to manage.');
  return activity;
}

/** Everyone who should hear about a change: approved participants and people registered for upcoming sessions. */
async function audience(activityId: string, sessionId?: string) {
  const [participants, registrations] = await Promise.all([
    sessionId ? [] : prisma.activityParticipant.findMany({ where: { activityId, status: { in: ['APPROVED', 'REQUESTED', 'WAITLIST'] } }, select: { userId: true } }),
    prisma.sessionRegistration.findMany({ where: { status: 'REGISTERED', session: sessionId ? { id: sessionId } : { activityId, startsAt: { gte: new Date() } } }, select: { userId: true } }),
  ]);
  return [...new Set([...participants, ...registrations].map((row) => row.userId))];
}

/* -------------------------------- Dashboard -------------------------------- */

hostRouter.get(
  '/overview',
  route(async (req, res) => {
    const userId = req.auth!.id;
    const now = new Date();
    const [activities, events, tournaments, sessions, groups, organizer, approvedSections, application] = await Promise.all([
      prisma.activity.findMany({
        where: { OR: [{ organiserUserId: userId }, { createdById: userId }] },
        include: {
          participants: { select: { status: true } },
          sessions: { where: { startsAt: { gte: now }, status: { not: 'CANCELLED' } }, orderBy: { startsAt: 'asc' }, take: 1, include: { _count: { select: { registrations: { where: { status: 'REGISTERED' } } } } } },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      prisma.event.findMany({ where: { managerId: userId }, include: { _count: { select: { registrations: true } } }, orderBy: { startsAt: 'desc' }, take: 50 }),
      prisma.tournament.findMany({ where: { createdById: userId }, include: { _count: { select: { entries: true } } }, orderBy: { createdAt: 'desc' }, take: 50 }),
      prisma.gamingSession.findMany({ where: { organiserId: userId }, include: { _count: { select: { players: true } } }, orderBy: { startsAt: 'desc' }, take: 50 }),
      prisma.communityMember.findMany({ where: { userId, status: 'ACTIVE', role: { in: ['ADMIN', 'OWNER', 'MODERATOR'] } }, include: { community: { include: { _count: { select: { members: { where: { status: 'ACTIVE' } } } } } } } }),
      prisma.organizer.findUnique({ where: { userId }, include: { trips: { select: { id: true, slug: true, title: true, status: true, heroImage: true, _count: { select: { bookings: true } } } } } }),
      organiserSections(userId),
      prisma.organiserApplication.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { status: true } }),
    ]);
    const checkedIn = await prisma.pass.groupBy({ by: ['listingId'], where: { listingType: 'ACTIVITY', listingId: { in: activities.map((a) => a.id) }, status: 'CHECKED_IN' }, _count: { _all: true } });
    const attendance = new Map(checkedIn.map((row) => [row.listingId, row._count._all]));
    const activityRows = activities.map((a) => {
      const approved = a.participants.filter((p) => p.status === 'APPROVED').length;
      const waiting = a.participants.filter((p) => p.status === 'REQUESTED').length;
      const next = a.sessions[0];
      return {
        id: a.id, slug: a.slug, title: a.title, status: a.status, scheduleType: a.scheduleType, coverImage: a.coverImage,
        startsAt: next?.startsAt ?? a.startsAt, nextSessionId: next?.id ?? null, nextSessionRegistered: next?._count.registrations ?? null,
        capacity: a.capacity, approved, waiting, waitlist: a.participants.filter((p) => p.status === 'WAITLIST').length, checkedIn: attendance.get(a.id) ?? 0,
        verification: a.verification, reviewNotes: ['PENDING_REVIEW', 'CHANGES_REQUESTED', 'REJECTED', 'DRAFT', 'SUSPENDED', 'ARCHIVED'].includes(a.status) ? a.reviewNotes : null,
      };
    });
    res.json({
      organiser: { approvedSections, application: application?.status ?? null },
      totals: {
        activities: activityRows.length,
        live: activityRows.filter((a) => ['PUBLISHED', 'FULL'].includes(a.status)).length,
        waiting: activityRows.reduce((sum, a) => sum + a.waiting, 0),
        participants: activityRows.reduce((sum, a) => sum + a.approved, 0),
        checkedIn: activityRows.reduce((sum, a) => sum + a.checkedIn, 0),
      },
      activities: activityRows,
      events: events.map((e) => ({ id: e.id, slug: e.slug, title: e.title, status: e.status, startsAt: e.startsAt, poster: e.poster, registrations: e._count.registrations })),
      trips: (organizer?.trips ?? []).map((t) => ({ id: t.id, slug: t.slug, title: t.title, status: t.status, image: t.heroImage, bookings: t._count.bookings })),
      gaming: [
        ...tournaments.map((t) => ({ kind: 'Tournament', id: t.id, slug: t.slug, title: t.title, status: t.status, startsAt: t.startsAt, count: t._count.entries, href: `/experiences/gaming/${t.slug}` })),
        ...sessions.map((s) => ({ kind: 'Gaming session', id: s.id, slug: s.slug, title: s.title, status: s.status, startsAt: s.startsAt, count: s._count.players, href: `/experiences/gaming/sessions/${s.slug}` })),
      ],
      groups: groups.map((m) => ({ id: m.community.id, slug: m.community.slug, name: m.community.name, kind: m.community.kind, status: m.community.status, role: m.role, members: m.community._count.members, coverImage: m.community.coverImage })),
    });
  }),
);

/* --------------------------- Create and edit activities --------------------------- */

const WEEKDAYS = z.array(z.number().int().min(0).max(6)).max(7);
const activitySchema = z
  .object({
    title: z.string().trim().min(4, 'Give it a title.').max(160),
    summary: z.string().trim().max(300).optional().or(z.literal('')),
    description: z.string().trim().min(20, 'Describe it in a few sentences.').max(8000),
    categoryId: z.string().min(5, 'Choose a category.'),
    communityId: z.string().max(60).optional().or(z.literal('')),
    mode: z.enum(['IN_PERSON', 'ONLINE']).default('IN_PERSON'),
    countryId: z.string().min(5, 'Choose a country.'),
    cityId: z.string().max(60).optional().or(z.literal('')),
    meetingPoint: z.string().trim().max(200).optional().or(z.literal('')),
    onlineDetails: z.string().trim().max(500).optional().or(z.literal('')),
    scheduleType: z.enum(['ONE_TIME', 'RECURRING', 'ONGOING']).default('ONE_TIME'),
    startsAt: z.string().datetime({ message: 'Choose the start date and time.' }),
    endsAt: z.string().datetime().optional().or(z.literal('')),
    /** RECURRING: how it repeats. */
    repeatEvery: z.enum(['WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'CUSTOM']).optional(),
    repeatDays: WEEKDAYS.optional(),
    repeatUntil: z.string().datetime().optional().or(z.literal('')),
    /** CUSTOM: the exact dates. */
    customDates: z.array(z.string().datetime()).max(60).optional(),
    durationMinutes: z.number().int().min(10).max(24 * 60).default(90),
    capacity: z.number().int().min(1).max(100000).optional().nullable(),
    registrationDeadline: z.string().datetime().optional().or(z.literal('')),
    level: z.enum(['ALL', 'BEGINNER', 'INTERMEDIATE', 'ADVANCED']).default('ALL'),
    equipment: z.string().trim().max(1000).optional().or(z.literal('')),
    rules: z.string().trim().max(3000).optional().or(z.literal('')),
    cancellationTerms: z.string().trim().max(2000).optional().or(z.literal('')),
    ageRestriction: z.string().trim().max(60).optional().or(z.literal('')),
    organiserPhone: z.string().trim().min(7, 'A phone or WhatsApp number for the Enhakkore team (never shown publicly).').max(30),
    coverImage: z.string().url().optional().or(z.literal('')),
    paid: z.boolean().default(false),
    verification: z.enum(['NONE', 'QR', 'MANUAL']).default('NONE'),
    // A group chat is on unless the organiser turns it off, so people who join land in it.
    chatEnabled: z.boolean().default(true),
    joinMode: z.enum(['INSTANT', 'APPROVAL']).default('INSTANT'),
    publish: z.boolean().default(false),
    acceptedRules: z.literal(true, { errorMap: () => ({ message: 'Please accept the activity rules.' }) }),
  })
  .superRefine((value, ctx) => {
    if (value.mode === 'IN_PERSON' && !value.meetingPoint) ctx.addIssue({ code: 'custom', path: ['meetingPoint'], message: 'Give a public meeting place (never a home address).' });
    if (value.scheduleType === 'RECURRING') {
      if (!value.repeatEvery) ctx.addIssue({ code: 'custom', path: ['repeatEvery'], message: 'Choose how often it repeats.' });
      if ((value.repeatEvery === 'WEEKLY' || value.repeatEvery === 'FORTNIGHTLY') && !value.repeatDays?.length) ctx.addIssue({ code: 'custom', path: ['repeatDays'], message: 'Choose at least one day.' });
      if (value.repeatEvery === 'CUSTOM' && !value.customDates?.length) ctx.addIssue({ code: 'custom', path: ['customDates'], message: 'Add at least one date.' });
    }
    if (value.endsAt && new Date(value.endsAt) < new Date(value.startsAt)) ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'The end must be after the start.' });
  });

const MAX_SESSIONS = 60;
const EAT_OFFSET_MS = 3 * 3600_000;

/**
 * The dates of a recurring programme, each at the same local time as the
 * first. Weekly / fortnightly on chosen weekdays, monthly on the same day of
 * the month, or exact custom dates. At most 60 sessions or six months ahead;
 * the organiser can add more later.
 */
export function sessionDates(input: { startsAt: string; repeatEvery?: string; repeatDays?: number[]; repeatUntil?: string; customDates?: string[] }): Date[] {
  const first = new Date(input.startsAt);
  if (input.repeatEvery === 'CUSTOM') return [...new Set((input.customDates ?? []).map((d) => new Date(d).getTime()))].sort((a, b) => a - b).slice(0, MAX_SESSIONS).map((t) => new Date(t));
  const limit = Math.min(input.repeatUntil ? new Date(input.repeatUntil).getTime() : Infinity, first.getTime() + 183 * 86_400_000);
  const out: Date[] = [];
  if (input.repeatEvery === 'MONTHLY') {
    for (let i = 0; i < MAX_SESSIONS; i++) {
      const d = new Date(first);
      d.setUTCMonth(first.getUTCMonth() + i);
      if (d.getUTCDate() !== first.getUTCDate()) continue; // e.g. no 31st this month
      if (d.getTime() > limit) break;
      out.push(d);
    }
    return out;
  }
  const days = new Set(input.repeatDays ?? []);
  const step = input.repeatEvery === 'FORTNIGHTLY' ? 2 : 1;
  // Weeks are counted from the week of the first date (local East Africa time).
  const localFirst = new Date(first.getTime() + EAT_OFFSET_MS);
  const weekStart = Date.UTC(localFirst.getUTCFullYear(), localFirst.getUTCMonth(), localFirst.getUTCDate() - localFirst.getUTCDay());
  for (let t = first.getTime(); t <= limit && out.length < MAX_SESSIONS; t += 86_400_000) {
    const local = new Date(t + EAT_OFFSET_MS);
    const week = Math.floor((Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - weekStart) / (7 * 86_400_000));
    if (days.has(local.getUTCDay()) && week % step === 0) out.push(new Date(t));
  }
  return out;
}

hostRouter.post(
  '/activities',
  limiter,
  route(async (req, res) => {
    const input = activitySchema.parse(req.body);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id } });
    if (user.status !== 'ACTIVE') throw ApiError.forbidden('Your account cannot host activities.');
    if (input.communityId) {
      // Linking to a community or group needs an admin or moderator role there; it never enrols anyone.
      const role = await prisma.communityMember.findFirst({ where: { communityId: input.communityId, userId: user.id, status: 'ACTIVE', role: { in: ['ADMIN', 'OWNER', 'MODERATOR'] } } });
      const official = await prisma.community.findFirst({ where: { id: input.communityId, createdById: user.id } });
      if (!role && !official) throw ApiError.forbidden('You can only link an activity to a community or group you manage.');
    }
    let slug = slugify(input.title) || `activity-${shortCode(4).toLowerCase()}`;
    if (await prisma.activity.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
    // Paid or large activities are checked by the team before going live; others publish straight away.
    const enhanced = input.paid || (input.capacity ?? 0) > 50;
    const status = !input.publish ? 'DRAFT' : enhanced ? 'PENDING_REVIEW' : 'PUBLISHED';
    const dates = input.scheduleType === 'RECURRING' ? sessionDates(input) : [];
    if (input.scheduleType === 'RECURRING' && dates.length === 0) throw ApiError.unprocessable('No dates match that schedule. Check the days and the end date.');
    const startsAt = dates[0] ?? new Date(input.startsAt);
    const organiserName = await defaultHostName(user.id, user.name);
    const activity = await prisma.$transaction(async (tx) => {
      const created = await tx.activity.create({
        data: {
          slug,
          title: input.title,
          summary: input.summary || null,
          description: input.description,
          categoryId: input.categoryId,
          communityId: input.communityId || null,
          mode: input.mode,
          countryId: input.countryId,
          cityId: input.cityId || null,
          meetingPoint: input.meetingPoint || null,
          onlineDetails: input.onlineDetails || null,
          scheduleType: input.scheduleType,
          repeatEvery: input.scheduleType === 'RECURRING' ? input.repeatEvery ?? null : null,
          repeatDays: JSON.stringify(input.scheduleType === 'RECURRING' ? input.repeatDays ?? [] : []),
          repeatUntil: input.repeatUntil ? new Date(input.repeatUntil) : null,
          recurrence: input.scheduleType === 'RECURRING' ? describeRepeat(input.repeatEvery, input.repeatDays) : input.scheduleType === 'ONGOING' ? 'Ongoing' : null,
          startsAt,
          endsAt: input.scheduleType === 'ONE_TIME' ? (input.endsAt ? new Date(input.endsAt) : new Date(startsAt.getTime() + input.durationMinutes * 60_000)) : input.endsAt ? new Date(input.endsAt) : null,
          capacity: input.capacity ?? null,
          registrationDeadline: input.registrationDeadline ? new Date(input.registrationDeadline) : null,
          level: input.level,
          equipment: input.equipment || null,
          rules: input.rules || null,
          eligibility: input.ageRestriction ? `Age: ${input.ageRestriction}` : null,
          cancellationTerms: input.cancellationTerms || null,
          organiserName,
          organiserPhone: input.organiserPhone,
          organiserUserId: user.id,
          source: 'COMMUNITY',
          status,
          publishedAt: status === 'PUBLISHED' ? new Date() : null,
          reviewLevel: enhanced ? 'ENHANCED' : 'STANDARD',
          reviewNotes: input.paid ? 'The organiser says this is a paid activity — verify the organiser and the payment arrangements before publishing.' : null,
          coverImage: input.coverImage || null,
          verification: input.verification,
          chatEnabled: input.chatEnabled,
          joinMode: input.joinMode,
          createdById: user.id,
        },
      });
      if (dates.length) {
        await tx.activitySession.createMany({
          data: dates.map((date) => ({ activityId: created.id, startsAt: date, endsAt: new Date(date.getTime() + input.durationMinutes * 60_000), meetingPoint: input.meetingPoint || null, capacity: input.capacity ?? null })),
        });
      }
      return created;
    });
    if (status !== 'DRAFT') await announceNew(activity, status);
    res.status(201).json({
      id: activity.id,
      slug: activity.slug,
      status,
      sessions: dates.length,
      message:
        status === 'DRAFT'
          ? 'Saved as a draft. Publish it when you are ready.'
          : status === 'PENDING_REVIEW'
            ? 'Because it is paid or large, the Enhakkore team checks it before it goes live. You will be notified.'
            : 'Published. It now appears in Discover and on its own page.',
    });
  }),
);

export function describeRepeat(every?: string, days?: number[]) {
  const names = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
  const list = (days ?? []).map((d) => names[d]).join(', ');
  if (every === 'WEEKLY') return `Every week on ${list}`;
  if (every === 'FORTNIGHTLY') return `Every other week on ${list}`;
  if (every === 'MONTHLY') return 'Every month';
  return 'On selected dates';
}

export async function announceNew(activity: { id: string; slug: string; title: string; organiserUserId: string | null; createdById: string | null }, status: string) {
  await notifyStaff('activities.view', {
    type: 'HOSTED_ACTIVITY',
    title: status === 'PUBLISHED' ? `New activity published: ${activity.title}` : `Activity waiting for review: ${activity.title}`,
    body: status === 'PUBLISHED' ? 'Published by a member. Look into it if anything is reported.' : 'Paid or large: check the organiser and arrangements before publishing.',
    link: `/admin/r/activities/${activity.id}`,
  });
  const owner = activity.organiserUserId ?? activity.createdById;
  if (owner && status === 'PUBLISHED') await recordActivity({ userId: owner, action: 'CREATED_ACTIVITY', title: `Hosted ${activity.title}`, link: `/activities/${activity.slug}`, subjectType: 'ACTIVITY', subjectId: activity.id });
}

const editSchema = z.object({
  title: z.string().trim().min(4).max(160).optional(),
  summary: z.string().trim().max(300).optional(),
  description: z.string().trim().min(20).max(8000).optional(),
  meetingPoint: z.string().trim().max(200).optional(),
  onlineDetails: z.string().trim().max(500).optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().optional().or(z.literal('')),
  capacity: z.number().int().min(1).max(100000).nullable().optional(),
  coverImage: z.string().url().optional().or(z.literal('')),
  rules: z.string().trim().max(3000).optional(),
  equipment: z.string().trim().max(1000).optional(),
  verification: z.enum(['NONE', 'QR', 'MANUAL']).optional(),
  chatEnabled: z.boolean().optional(),
  joinMode: z.enum(['INSTANT', 'APPROVAL']).optional(),
  notice: z.string().trim().max(500).optional(),
});

/** Edits the same activity record; a change of time or place is told to everyone registered. */
hostRouter.patch(
  '/activities/:id',
  route(async (req, res) => {
    const activity = await ownActivity(req.params.id, req.auth!.id);
    const input = editSchema.parse(req.body);
    if (input.capacity && input.capacity < activity.spotsTaken) throw ApiError.unprocessable(`${activity.spotsTaken} people are already approved; the capacity cannot be lower.`);
    const { notice, ...fields } = input;
    const data: Record<string, unknown> = { ...fields };
    if (fields.startsAt) data.startsAt = new Date(fields.startsAt);
    if (fields.endsAt !== undefined) data.endsAt = fields.endsAt ? new Date(fields.endsAt) : null;
    if (fields.coverImage !== undefined) data.coverImage = fields.coverImage || null;
    const updated = await prisma.activity.update({ where: { id: activity.id }, data });
    const moved = (fields.startsAt && new Date(fields.startsAt).getTime() !== activity.startsAt?.getTime()) || (fields.meetingPoint !== undefined && fields.meetingPoint !== (activity.meetingPoint ?? ''));
    if (moved && ['PUBLISHED', 'FULL', 'PAUSED'].includes(activity.status)) {
      await notifyMany(await audience(activity.id), { type: 'EVENT_CHANGE', title: `Schedule change · ${activity.title}`, body: notice || 'The organiser changed the time or meeting place. Check the details.', link: `/activities/${activity.slug}` });
      if (activity.verification !== 'NONE') await syncPassesForListing('ACTIVITY', activity.id);
    }
    res.json({ id: updated.id, slug: updated.slug, status: updated.status, notified: !!moved });
  }),
);

/* ------------------------------- Lifecycle ------------------------------- */

const LIFECYCLE: Record<string, { from: string[]; to: string }> = {
  publish: { from: ['DRAFT'], to: 'PUBLISHED' },
  unpublish: { from: ['PUBLISHED', 'FULL'], to: 'DRAFT' },
  pause: { from: ['PUBLISHED', 'FULL'], to: 'PAUSED' },
  resume: { from: ['PAUSED'], to: 'PUBLISHED' },
  cancel: { from: ['DRAFT', 'PUBLISHED', 'FULL', 'PAUSED', 'PENDING_REVIEW'], to: 'CANCELLED' },
  complete: { from: ['PUBLISHED', 'FULL', 'PAUSED'], to: 'COMPLETED' },
};

hostRouter.post(
  '/activities/:id/status',
  route(async (req, res) => {
    const { action, reason } = z.object({ action: z.enum(['publish', 'unpublish', 'pause', 'resume', 'cancel', 'complete']), reason: z.string().trim().max(500).optional() }).parse(req.body);
    const activity = await ownActivity(req.params.id, req.auth!.id);
    const rule = LIFECYCLE[action]!;
    if (!rule.from.includes(activity.status)) throw ApiError.unprocessable(`An activity that is ${activity.status.toLowerCase().replace('_', ' ')} cannot be ${action === 'publish' ? 'published' : `${action}d`}.`);
    if (action === 'unpublish' && (await prisma.activityParticipant.count({ where: { activityId: activity.id, status: 'APPROVED' } })) > 0) {
      throw ApiError.unprocessable('People are already registered. Pause or cancel it instead, so they are told.');
    }
    // Publishing a paid or large draft goes to the team first.
    const to = action === 'publish' && activity.reviewLevel === 'ENHANCED' ? 'PENDING_REVIEW' : action === 'resume' ? activity.pausedFrom ?? 'PUBLISHED' : rule.to;
    const changed = await prisma.activity.updateMany({
      where: { id: activity.id, status: activity.status },
      data: { status: to, ...(action === 'pause' ? { pausedFrom: activity.status } : {}), ...(to === 'PUBLISHED' && !activity.publishedAt ? { publishedAt: new Date() } : {}) },
    });
    if (!changed.count) throw ApiError.conflict('It was changed a moment ago. Refresh and try again.');
    if (action === 'publish') await announceNew(activity, to);
    if (action === 'cancel') {
      await prisma.activitySession.updateMany({ where: { activityId: activity.id, startsAt: { gte: new Date() }, status: { not: 'CANCELLED' } }, data: { status: 'CANCELLED', notice: reason ?? 'Cancelled by the organiser.' } });
      await prisma.pass.updateMany({ where: { listingType: 'ACTIVITY', listingId: activity.id, status: 'VALID' }, data: { status: 'CANCELLED' } });
    }
    if (['pause', 'resume', 'cancel'].includes(action)) {
      const words = { pause: 'is paused for now', resume: 'is back on', cancel: 'has been cancelled' } as Record<string, string>;
      await notifyMany(await audience(activity.id), { type: 'EVENT_CHANGE', title: `${activity.title} ${words[action]}`, body: reason ?? (action === 'cancel' ? 'The organiser cancelled it.' : 'See the activity page for details.'), link: `/activities/${activity.slug}` });
    }
    res.json({ id: activity.id, status: to });
  }),
);

/* -------------------------------- Sessions -------------------------------- */

hostRouter.get(
  '/activities/:id',
  route(async (req, res) => {
    const activity = await ownActivity(req.params.id, req.auth!.id);
    const [sessions, participants, scans] = await Promise.all([
      prisma.activitySession.findMany({
        where: { activityId: activity.id },
        orderBy: { startsAt: 'asc' },
        include: { registrations: { where: { status: 'REGISTERED' }, include: { user: { select: USER } } } },
      }),
      prisma.activityParticipant.findMany({ where: { activityId: activity.id }, include: { user: { select: USER } }, orderBy: { createdAt: 'asc' } }),
      prisma.pass.findMany({ where: { listingType: 'ACTIVITY', listingId: activity.id }, select: { userId: true, subjectType: true, subjectId: true, status: true, checkedInAt: true } }),
    ]);
    const checked = new Map(scans.filter((p) => p.status === 'CHECKED_IN').map((p) => [`${p.subjectType}:${p.subjectId}`, p.checkedInAt]));
    // Age safety: a member-hosted activity is single-category, so its organiser sees only their own
    // category; in an approved mixed-age activity they see everyone they are responsible for.
    const sees = await rosterFilter(req.auth!.id, await activityIsMixedAge(activity));
    const person = (u: { id: string; name: string; username: string | null; avatarUrl: string | null }) => ({ id: u.id, name: u.name, username: u.username, avatarUrl: u.avatarUrl });
    res.json({
      activity: { ...activity, repeatDays: parseList(activity.repeatDays), organiserPhone: undefined },
      sessions: sessions.map((s) => ({
        id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, meetingPoint: s.meetingPoint, status: s.status, notice: s.notice, capacity: s.capacity ?? activity.capacity,
        registered: s.registrations.filter((r) => sees(r.user)).map((r) => ({ id: r.id, attended: r.attended || checked.has(`SESSION_REGISTRATION:${r.id}`), user: person(r.user) })),
      })),
      participants: participants.filter((p) => sees(p.user)).map((p) => ({ id: p.id, status: p.status, message: p.message, createdAt: p.createdAt, checkedInAt: checked.get(`ACTIVITY_PARTICIPANT:${p.id}`) ?? null, attendedAt: p.attendedAt, user: person(p.user) })),
    });
  }),
);

/** Adds a date to a recurring programme (or a first date to an ongoing one). */
hostRouter.post(
  '/activities/:id/sessions',
  route(async (req, res) => {
    const activity = await ownActivity(req.params.id, req.auth!.id);
    const input = z.object({ startsAt: z.string().datetime(), endsAt: z.string().datetime().optional(), meetingPoint: z.string().trim().max(200).optional(), capacity: z.number().int().min(1).max(100000).optional() }).parse(req.body);
    if (new Date(input.startsAt).getTime() < Date.now()) throw ApiError.unprocessable('Choose a date in the future.');
    if ((await prisma.activitySession.count({ where: { activityId: activity.id, startsAt: { gte: new Date() } } })) >= 120) throw ApiError.unprocessable('That is the maximum number of upcoming dates.');
    const session = await prisma.activitySession.create({ data: { activityId: activity.id, startsAt: new Date(input.startsAt), endsAt: input.endsAt ? new Date(input.endsAt) : null, meetingPoint: input.meetingPoint ?? activity.meetingPoint, capacity: input.capacity ?? activity.capacity } });
    if (activity.scheduleType === 'ONE_TIME') await prisma.activity.update({ where: { id: activity.id }, data: { scheduleType: 'RECURRING', repeatEvery: 'CUSTOM', recurrence: 'On selected dates' } });
    res.status(201).json(session);
  }),
);

/**
 * Changes or cancels one session. Cancelling one date never cancels the
 * programme: only the people registered for that date are told.
 */
hostRouter.patch(
  '/activities/:id/sessions/:sessionId',
  route(async (req, res) => {
    const activity = await ownActivity(req.params.id, req.auth!.id);
    const input = z.object({ cancel: z.boolean().optional(), startsAt: z.string().datetime().optional(), meetingPoint: z.string().trim().max(200).optional(), notice: z.string().trim().max(500).optional() }).parse(req.body);
    const session = await prisma.activitySession.findFirst({ where: { id: req.params.sessionId, activityId: activity.id } });
    if (!session) throw ApiError.notFound();
    if (session.status === 'CANCELLED') throw ApiError.unprocessable('That date is already cancelled.');
    const updated = await prisma.activitySession.update({
      where: { id: session.id },
      data: input.cancel ? { status: 'CANCELLED', notice: input.notice ?? 'Cancelled by the organiser.' } : { status: 'CHANGED', ...(input.startsAt ? { startsAt: new Date(input.startsAt) } : {}), ...(input.meetingPoint ? { meetingPoint: input.meetingPoint } : {}), notice: input.notice ?? null },
    });
    const day = session.startsAt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Dar_es_Salaam' });
    await notifyMany(await audience(activity.id, session.id), {
      type: 'EVENT_CHANGE',
      title: input.cancel ? `${activity.title}: ${day} is cancelled` : `${activity.title}: ${day} has changed`,
      body: input.notice ?? (input.cancel ? 'Only this date is cancelled; the other dates go ahead.' : 'Check the new time or meeting place.'),
      link: `/activities/${activity.slug}`,
    });
    if (activity.verification !== 'NONE') await syncPassesForListing('ACTIVITY', activity.id);
    res.json(updated);
  }),
);

/** Organiser announcement to everyone taking part (in-app, plus push where the member allows it). */
hostRouter.post(
  '/activities/:id/announce',
  limiter,
  route(async (req, res) => {
    const activity = await ownActivity(req.params.id, req.auth!.id);
    const { message } = z.object({ message: z.string().trim().min(3).max(1000) }).parse(req.body);
    const people = await audience(activity.id);
    await notifyMany(people, { type: 'HOSTED_ACTIVITY', title: `${activity.title}: message from the organiser`, body: message, link: `/activities/${activity.slug}` });
    res.json({ sentTo: people.length });
  }),
);

/** Participants as a CSV file: names and statuses only — never phone numbers or emails. */
hostRouter.get(
  '/activities/:id/export',
  route(async (req, res) => {
    const activity = await ownActivity(req.params.id, req.auth!.id);
    const [participants, registrations] = await Promise.all([
      prisma.activityParticipant.findMany({ where: { activityId: activity.id }, include: { user: { select: { id: true, name: true, username: true, dateOfBirth: true } } } }),
      prisma.sessionRegistration.findMany({ where: { session: { activityId: activity.id } }, include: { user: { select: { id: true, name: true, username: true, dateOfBirth: true } }, session: { select: { startsAt: true, status: true } } } }),
    ]);
    const sees = await rosterFilter(req.auth!.id, await activityIsMixedAge(activity));
    const esc = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['Type', 'Name', 'Username', 'Session', 'Status', 'Attended', 'Joined'],
      ...participants.filter((p) => sees(p.user)).map((p) => ['Participant', p.user.name, p.user.username ? `@${p.user.username}` : '', '', p.status, '', p.createdAt.toISOString().slice(0, 10)]),
      ...registrations.filter((r) => sees(r.user)).map((r) => ['Session', r.user.name, r.user.username ? `@${r.user.username}` : '', r.session.startsAt.toLocaleString('en-GB', { timeZone: activity.timezone || 'Africa/Dar_es_Salaam', dateStyle: 'medium', timeStyle: 'short' }), r.session.status === 'CANCELLED' ? 'SESSION CANCELLED' : r.status, r.attended ? 'Yes' : '', r.createdAt.toISOString().slice(0, 10)]),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${activity.slug}-participants.csv"`);
    res.send(rows.map((row) => row.map(esc).join(',')).join('\n'));
  }),
);

/** Marks attendance for a session registration by hand (manual check-in), once. */
hostRouter.post(
  '/activities/:id/attendance',
  route(async (req, res) => {
    const activity = await ownActivity(req.params.id, req.auth!.id);
    const { registrationId } = z.object({ registrationId: z.string().min(5) }).parse(req.body);
    const changed = await prisma.sessionRegistration.updateMany({ where: { id: registrationId, attended: false, status: 'REGISTERED', session: { activityId: activity.id } }, data: { attended: true } });
    if (!changed.count) throw ApiError.conflict('Already checked in, or not registered for this activity.');
    res.json({ ok: true });
  }),
);

