import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  HOST_GROUPS,
  type HostContext,
  type HostDestination,
  type HostField,
  type HostOption,
  cleanDetails,
  fieldsFor,
  hostDecision,
  missingDetails,
  otherOption,
  slugify,
  shortenText,
} from '@enhakkore/shared';
import { env } from '../env';
import { ApiError, route } from '../lib/http';
import { shortCode, uniqueSlug } from '../lib/ids';
import { prisma } from '../lib/prisma';
import { requireConfirmedEmail } from '../services/emailGate';
import { can, requireAuth, type AuthUser } from '../middleware/auth';
import { defaultHostName, ownersHiddenFrom } from '../services/ownerPresence';
import { recordActivity } from '../services/activity';
import { ageGroup, canPrivatelyInteract } from '../services/ageSafety';
import { allBuilderOptions } from '../services/builderSettings';
import { notifyStaff } from '../services/notifications';
import { announceNew, describeRepeat, sessionDates } from './host';
import { organiserSections } from './hosting';
import { httpUrl } from '../lib/httpUrl';

/**
 * The Universal Hosting Builder: one way to create activities, events and
 * trips. Each published listing is ONE record in the table that already feeds
 * its page (Activity → Explore › Activities, Event → Explore › Events, Trip →
 * Travel), so nothing is ever listed twice. Drafts are saved as the member
 * types. Who may publish what, and what the team checks first, is decided
 * here on the server by the same rules the builder shows.
 */
export const hostBuilderRouter = Router();
hostBuilderRouter.use(requireAuth);

const publishLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: env.isProduction ? 20 : 1000, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'You have published a lot in the last hour. Please try again later.' } } });
const draftLimiter = rateLimit({ windowMs: 60 * 1000, limit: env.isProduction ? 60 : 10000, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Saving too often. Wait a moment.' } } });

const MAX_DRAFTS = 30;
const MAX_DRAFT_BYTES = 120_000;

/* ------------------------------ Who is hosting ------------------------------ */

function ageFrom(dob: Date | null): number | null {
  if (!dob) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const m = now.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) age--;
  return age;
}

export async function hostContext(req: Request): Promise<HostContext & { organizerId: string | null }> {
  const userId = req.auth!.id;
  const [user, organizer, sections] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { dateOfBirth: true, status: true } }),
    prisma.organizer.findUnique({ where: { userId }, select: { id: true, verificationStatus: true } }),
    organiserSections(userId),
  ]);
  if (user.status !== 'ACTIVE') throw ApiError.forbidden('Your account cannot host right now.');
  return {
    canPublishEvents: can(req, 'events.publish'),
    canPublishActivities: can(req, 'activities.publish'),
    verifiedOrganizer: organizer?.verificationStatus === 'VERIFIED',
    approvedOrganiser: sections.length > 0,
    age: ageFrom(user.dateOfBirth),
    organizerId: organizer?.verificationStatus === 'VERIFIED' ? organizer.id : null,
  };
}

/** Categories the options file under, with the admin's builder settings. */
type BuilderOption = Awaited<ReturnType<typeof allBuilderOptions>>[number];

async function builderCategories(options: HostOption[]) {
  const slugs = [...new Set(options.flatMap((o) => o.categorySlugs ?? []))];
  const rows = await prisma.category.findMany({
    where: { slug: { in: slugs }, kind: { in: ['ACTIVITY', 'EVENT'] } },
    select: { id: true, kind: true, slug: true, parentId: true, builderFields: true, requiresReview: true, hostable: true, status: true },
  });
  return rows;
}

type CategoryRow = Awaited<ReturnType<typeof builderCategories>>[number];

function categoryFor(option: HostOption, rows: CategoryRow[]): CategoryRow | null {
  const kind = option.destination === 'EVENT' ? 'EVENT' : 'ACTIVITY';
  for (const slug of option.categorySlugs ?? []) {
    const row = rows.find((r) => r.slug === slug && r.kind === kind);
    if (row) return row;
  }
  return null;
}

function configuredFields(row: CategoryRow | null): HostField[] | null {
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.builderFields);
    return Array.isArray(parsed) && parsed.length ? (parsed as HostField[]) : null;
  } catch {
    return null;
  }
}

/* --------------------------------- Config --------------------------------- */

hostBuilderRouter.get(
  '/config',
  route(async (req, res) => {
    const all = await allBuilderOptions();
    const [ctx, rows, destinations] = await Promise.all([
      hostContext(req),
      builderCategories(all),
      prisma.destination.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, country: true, region: true }, take: 300 }),
    ]);
    const options = all.flatMap(({ enabled, sortOrder: _sortOrder, fieldsOverride, ...option }) => {
      if (!enabled) return [];
      const row = categoryFor(option, rows);
      if (row && (!row.hostable || row.status !== 'PUBLISHED')) return [];
      if (option.custom && option.destination !== 'TRAVEL' && !row) return [];
      return [{ ...option, categoryId: row?.id ?? null, alwaysReviewed: !!row?.requiresReview || !!option.alwaysReview, fields: fieldsFor(option, fieldsOverride ?? configuredFields(row)) }];
    });
    const { organizerId: _organizerId, ...context } = ctx;
    res.json({ groups: HOST_GROUPS, options, context, destinations: ctx.verifiedOrganizer ? destinations : [] });
  }),
);

/* --------------------------------- Drafts --------------------------------- */

const draftSchema = z.object({
  optionKey: z.string().min(1).max(40),
  destination: z.enum(['ACTIVITY', 'EVENT', 'TRAVEL']),
  title: z.string().max(200).default(''),
  data: z.record(z.unknown()).default({}),
});

function draftOut(row: { id: string; optionKey: string; destination: string; title: string; data: string; publishedType: string | null; publishedId: string | null; updatedAt: Date; createdAt: Date }) {
  let data: unknown = {};
  try {
    data = JSON.parse(row.data);
  } catch {
    data = {};
  }
  return { id: row.id, optionKey: row.optionKey, destination: row.destination, title: row.title, data, publishedType: row.publishedType, publishedId: row.publishedId, updatedAt: row.updatedAt, createdAt: row.createdAt };
}

async function validOption(key: string, destination: string) {
  if (key === 'other') return true;
  const option = (await allBuilderOptions()).find((o) => o.key === key);
  return !!option && option.destination === destination;
}

hostBuilderRouter.get(
  '/drafts',
  route(async (req, res) => {
    const rows = await prisma.hostDraft.findMany({ where: { userId: req.auth!.id, publishedId: null }, orderBy: { updatedAt: 'desc' }, take: MAX_DRAFTS });
    res.json({ items: rows.map(draftOut) });
  }),
);

hostBuilderRouter.get(
  '/drafts/:id',
  route(async (req, res) => {
    const row = await prisma.hostDraft.findFirst({ where: { id: req.params.id, userId: req.auth!.id } });
    if (!row) throw ApiError.notFound('That draft was not found.');
    res.json(draftOut(row));
  }),
);

hostBuilderRouter.post(
  '/drafts',
  draftLimiter,
  route(async (req, res) => {
    const input = draftSchema.parse(req.body);
    if (!(await validOption(input.optionKey, input.destination))) throw ApiError.badRequest('Choose what you want to host.');
    const data = JSON.stringify(input.data);
    if (data.length > MAX_DRAFT_BYTES) throw ApiError.unprocessable('This draft is too large. Shorten the description or lists.');
    const count = await prisma.hostDraft.count({ where: { userId: req.auth!.id, publishedId: null } });
    if (count >= MAX_DRAFTS) throw ApiError.conflict(`You can keep up to ${MAX_DRAFTS} drafts. Delete one to start another.`);
    const row = await prisma.hostDraft.create({ data: { userId: req.auth!.id, optionKey: input.optionKey, destination: input.destination, title: shortenText(input.title, 200), data } });
    res.status(201).json(draftOut(row));
  }),
);

hostBuilderRouter.put(
  '/drafts/:id',
  draftLimiter,
  route(async (req, res) => {
    const input = draftSchema.parse(req.body);
    if (!(await validOption(input.optionKey, input.destination))) throw ApiError.badRequest('Choose what you want to host.');
    const data = JSON.stringify(input.data);
    if (data.length > MAX_DRAFT_BYTES) throw ApiError.unprocessable('This draft is too large. Shorten the description or lists.');
    const found = await prisma.hostDraft.findFirst({ where: { id: req.params.id, userId: req.auth!.id } });
    if (!found) throw ApiError.notFound('That draft was not found.');
    if (found.publishedId) throw ApiError.conflict('This draft has already been published. Edit the listing instead.');
    const row = await prisma.hostDraft.update({ where: { id: found.id }, data: { optionKey: input.optionKey, destination: input.destination, title: shortenText(input.title, 200), data } });
    res.json(draftOut(row));
  }),
);

hostBuilderRouter.delete(
  '/drafts/:id',
  route(async (req, res) => {
    const found = await prisma.hostDraft.findFirst({ where: { id: req.params.id, userId: req.auth!.id } });
    if (!found) throw ApiError.notFound('That draft was not found.');
    await prisma.hostDraft.delete({ where: { id: found.id } });
    res.json({ ok: true });
  }),
);

/* --------------------------------- Publish -------------------------------- */

const optional = (schema: z.ZodString) => schema.optional().or(z.literal(''));
const iso = z.string().datetime();

export const listingSchema = z
  .object({
    draftId: z.string().max(60).optional(),
    optionKey: z.string().min(1).max(40),
    /** "Something else": where it belongs. */
    destination: z.enum(['ACTIVITY', 'EVENT', 'TRAVEL']).optional(),
    title: z.string().trim().min(4, 'Give it a title.').max(160),
    summary: optional(z.string().trim().max(300)),
    description: z.string().trim().min(20, 'Describe it in a few sentences.').max(8000),
    coverImage: optional(z.string().url('Add a cover image.')),
    gallery: z.array(httpUrl()).max(12).default([]),
    videoUrl: optional(httpUrl()),
    tags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
    details: z.record(z.unknown()).default({}),
    schedule: z.object({
      type: z.enum(['ONE_TIME', 'MULTI_DAY', 'RECURRING', 'ONGOING']).default('ONE_TIME'),
      startsAt: iso,
      endsAt: optional(iso),
      timezone: z.string().max(60).default('Africa/Dar_es_Salaam'),
      repeatEvery: z.enum(['WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'CUSTOM']).optional(),
      repeatDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
      repeatUntil: optional(iso),
      customDates: z.array(iso).max(60).optional(),
      durationMinutes: z.number().int().min(10).max(24 * 60).default(120),
      registrationDeadline: optional(iso),
    }),
    location: z.object({
      mode: z.enum(['IN_PERSON', 'ONLINE']).default('IN_PERSON'),
      countryId: z.string().min(5, 'Choose a country.'),
      region: optional(z.string().trim().max(120)),
      cityId: optional(z.string().max(60)),
      venue: optional(z.string().trim().max(200)),
      meetingPoint: optional(z.string().trim().max(200)),
      directions: optional(z.string().trim().max(1000)),
      /** Exact place, shown only to approved participants. */
      privateLocation: optional(z.string().trim().max(300)),
      onlineDetails: optional(z.string().trim().max(500)),
    }),
    participation: z.object({
      price: z.number().int().min(0).max(100_000_000).default(0),
      currency: z.string().length(3).default('TZS'),
      paymentInstructions: optional(z.string().trim().max(1000)),
      capacity: z.number().int().min(1).max(100_000).nullable().optional(),
      minParticipants: z.number().int().min(1).max(100_000).nullable().optional(),
      /** OPEN: join at once. APPROVAL: the host accepts each request. INVITE: private link + approval. */
      joinMode: z.enum(['OPEN', 'APPROVAL', 'INVITE']).default('OPEN'),
      waitlist: z.boolean().default(true),
      ageRestriction: optional(z.string().trim().max(60)),
      eligibility: optional(z.string().trim().max(500)),
      requirements: optional(z.string().trim().max(1000)),
      cancellationTerms: optional(z.string().trim().max(2000)),
    }),
    host: z.object({
      hostType: z.enum(['INDIVIDUAL', 'COMMUNITY', 'CLUB', 'ORGANISATION']).default('INDIVIDUAL'),
      communityId: optional(z.string().max(60)),
      displayName: optional(z.string().trim().max(120)),
      /** Optional: only the Enhakkore team sees it. Falls back to the phone on the member's profile. */
      organiserPhone: optional(z.string().trim().min(7, 'Enter a full phone or WhatsApp number, or leave it empty.').max(30)),
      coHostUsernames: z.array(z.string().trim().min(2).max(40)).max(5).default([]),
    }),
    settings: z
      .object({
        chatEnabled: z.boolean().default(false),
        attendeesVisible: z.boolean().default(true),
        verification: z.enum(['NONE', 'QR', 'MANUAL']).default('NONE'),
      })
      .default({}),
    trip: z
      .object({
        destinationId: z.string().min(1, 'Choose a destination.'),
        durationDays: z.number().int().min(1).max(60),
        durationNights: z.number().int().min(0).max(60),
        style: z.enum(['BUDGET', 'COMFORT', 'LUXURY']).default('COMFORT'),
        departures: z.array(z.object({ startDate: iso, endDate: iso, capacity: z.number().int().min(1).max(200), price: z.number().int().positive().nullable().optional() })).min(1, 'Add at least one departure date.').max(20),
      })
      .optional(),
    acceptedRules: z.literal(true, { errorMap: () => ({ message: 'Please accept the hosting rules.' }) }),
  })
  .superRefine((value, ctx) => {
    if (value.location.mode === 'IN_PERSON' && !value.location.venue && !value.location.meetingPoint && !value.location.privateLocation) {
      ctx.addIssue({ code: 'custom', path: ['location', 'meetingPoint'], message: 'Add a venue or public meeting point (never a home address).' });
    }
    if (value.location.mode === 'ONLINE' && !value.location.onlineDetails) ctx.addIssue({ code: 'custom', path: ['location', 'onlineDetails'], message: 'Say where it happens online (the link is shared with participants only).' });
    const s = value.schedule;
    if (s.endsAt && new Date(s.endsAt) < new Date(s.startsAt)) ctx.addIssue({ code: 'custom', path: ['schedule', 'endsAt'], message: 'The end must be after the start.' });
    if (s.type === 'MULTI_DAY' && !s.endsAt) ctx.addIssue({ code: 'custom', path: ['schedule', 'endsAt'], message: 'Add the last day.' });
    if (s.type === 'RECURRING') {
      if (!s.repeatEvery) ctx.addIssue({ code: 'custom', path: ['schedule', 'repeatEvery'], message: 'Choose how often it repeats.' });
      if ((s.repeatEvery === 'WEEKLY' || s.repeatEvery === 'FORTNIGHTLY') && !s.repeatDays?.length) ctx.addIssue({ code: 'custom', path: ['schedule', 'repeatDays'], message: 'Choose at least one day.' });
      if (s.repeatEvery === 'CUSTOM' && !s.customDates?.length) ctx.addIssue({ code: 'custom', path: ['schedule', 'customDates'], message: 'Add at least one date.' });
    }
    if (s.registrationDeadline && new Date(s.registrationDeadline) > new Date(s.startsAt) && s.type === 'ONE_TIME') {
      ctx.addIssue({ code: 'custom', path: ['schedule', 'registrationDeadline'], message: 'Registration must close before it starts.' });
    }
    const p = value.participation;
    if (p.minParticipants && p.capacity && p.minParticipants > p.capacity) ctx.addIssue({ code: 'custom', path: ['participation', 'minParticipants'], message: 'The minimum cannot be more than the maximum.' });
  });

export type ListingInput = z.infer<typeof listingSchema>;

const STATUS_MESSAGE = {
  PUBLISHED: 'Published. It is live on its page and in Explore.',
  PRIVATE: 'Published privately. Only people you share the link with can see it.',
  PENDING_REVIEW: 'Sent for review. The Enhakkore team checks it and you will be notified when it is live.',
} as const;

/** Resolve co-hosts by username (active members only, never the host). */
async function coHosts(usernames: string[], host: AuthUser): Promise<string[]> {
  const hostId = host.id;
  if (!usernames.length) return [];
  const clean = [...new Set(usernames.map((u) => u.replace(/^@/, '').toLowerCase()))];
  const rows = await prisma.user.findMany({ where: { username: { in: clean }, status: 'ACTIVE', id: { not: hostId, notIn: await ownersHiddenFrom(host) } }, select: { id: true, username: true, dateOfBirth: true } });
  const missing = clean.filter((u) => !rows.some((r) => r.username?.toLowerCase() === u));
  if (missing.length) throw ApiError.unprocessable(`We could not find ${missing.map((m) => `@${m}`).join(', ')}. Check the usernames of your co-hosts.`);
  // Age safety: co-hosting is a private working relationship, so only within the same age category.
  const me = await prisma.user.findUnique({ where: { id: hostId }, select: { dateOfBirth: true } });
  const refused = rows.filter((r) => !canPrivatelyInteract(ageGroup(me?.dateOfBirth ?? null), ageGroup(r.dateOfBirth)));
  if (refused.length) throw ApiError.unprocessable(`We could not add ${refused.map((r) => `@${r.username}`).join(', ')} as a co-host.`);
  return rows.map((r) => r.id);
}

hostBuilderRouter.post(
  '/publish',
  requireConfirmedEmail,
  publishLimiter,
  route(async (req, res) => {
    const input = listingSchema.parse(req.body);
    const userId = req.auth!.id;

    // What is being hosted, and where it is published.
    const all = await allBuilderOptions();
    const chosen: BuilderOption | null = input.optionKey === 'other' ? null : all.find((o) => o.key === input.optionKey) ?? null;
    const base: HostOption | null = input.optionKey === 'other' ? (input.destination ? otherOption(input.destination as HostDestination) : null) : chosen;
    if (!base) throw ApiError.badRequest('Choose what you want to host.');
    if (chosen && !chosen.enabled) throw ApiError.unprocessable('That kind of listing is not open for hosting right now.');
    const rows = await builderCategories([base]);
    const category = categoryFor(base, rows);
    if (chosen?.custom && base.destination !== 'TRAVEL' && !category) throw ApiError.unprocessable('That kind of listing is not open for hosting right now.');
    if (category && (!category.hostable || category.status !== 'PUBLISHED')) throw ApiError.unprocessable('That kind of listing is not open for hosting right now.');

    // The draft must be the member's own and not already published (no double publishing).
    const draft = input.draftId ? await prisma.hostDraft.findFirst({ where: { id: input.draftId, userId } }) : null;
    if (input.draftId && !draft) throw ApiError.notFound('That draft was not found.');
    if (draft?.publishedId) throw ApiError.conflict('This draft has already been published.', 'already_published');

    const ctx = await hostContext(req);
    const paid = input.participation.price > 0;
    const capacity = input.participation.capacity ?? null;
    const decision = hostDecision(base, ctx, { paid, capacity });
    if (!decision.allowed) throw ApiError.forbidden(decision.reason);

    // Extra fields: only the chosen kind's, cleaned; required ones must be there.
    const fields = fieldsFor(base, chosen?.fieldsOverride ?? configuredFields(category));
    const details = cleanDetails(fields, input.details);
    const missing = missingDetails(fields, details);
    if (missing.length) throw ApiError.unprocessable(`Fill in: ${missing.map((f) => f.label).join(', ')}.`);

    // Location must be a real country (and a city of that country).
    const country = await prisma.country.findUnique({ where: { id: input.location.countryId }, select: { id: true } });
    if (!country) throw ApiError.badRequest('Choose a country from the list.');
    if (input.location.cityId) {
      const city = await prisma.city.findFirst({ where: { id: input.location.cityId, countryId: country.id }, select: { id: true } });
      if (!city) throw ApiError.badRequest('Choose a city in the selected country.');
    }
    if (input.host.communityId) {
      const role = await prisma.communityMember.findFirst({ where: { communityId: input.host.communityId, userId, status: 'ACTIVE', role: { in: ['ADMIN', 'OWNER', 'MODERATOR'] } } });
      const owns = await prisma.community.findFirst({ where: { id: input.host.communityId, createdById: userId } });
      if (!role && !owns) throw ApiError.forbidden('You can only host for a community or group you manage.');
    }
    const coHostIds = await coHosts(input.host.coHostUsernames, req.auth!);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, phone: true } });
    if (!input.host.organiserPhone) input.host.organiserPhone = user.phone ?? '';

    const review = decision.review || !!category?.requiresReview;
    if (base.visibility === 'PUBLIC' && input.participation.joinMode === 'INVITE') throw ApiError.unprocessable(`${base.label} listings must be public. Choose "Anyone can join" or "You approve each person".`);
    if (base.visibility === 'PRIVATE' && base.destination !== 'TRAVEL' && input.participation.joinMode !== 'INVITE') throw ApiError.unprocessable(`${base.label} listings are private. Choose "Invite only".`);
    const privateListing = input.participation.joinMode === 'INVITE';
    const visibility = privateListing ? 'PRIVATE' : 'PUBLIC';
    const ageRestriction = base.adultsOnly ? '18+' : base.minAge ? input.participation.ageRestriction || `${base.minAge}+` : input.participation.ageRestriction || null;
    const why = decision.review ? decision.why : category?.requiresReview ? 'Listings in this category are checked by the team before they go live.' : undefined;

    let result: { type: HostDestination; id: string; slug: string; status: string; url: string };
    if (base.destination === 'ACTIVITY') result = await createActivity(input, { base, categoryId: category?.id ?? null, details, review, visibility, ageRestriction, coHostIds, userId, userName: user.name, why });
    else if (base.destination === 'EVENT') result = await createEvent(input, { base, category, details, review, visibility, ageRestriction, coHostIds, userId, userName: user.name, why });
    else {
      if (!ctx.organizerId) throw ApiError.forbidden('Trips are published by verified travel organisers.');
      result = await createTrip(input, { base, details, organizerId: ctx.organizerId, userId });
    }

    if (draft) await prisma.hostDraft.update({ where: { id: draft.id }, data: { publishedType: result.type, publishedId: result.id, title: input.title } });

    const status = result.status === 'PENDING_REVIEW' ? 'PENDING_REVIEW' : visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLISHED';
    res.status(201).json({ ...result, visibility, review: result.status === 'PENDING_REVIEW', why: result.status === 'PENDING_REVIEW' ? why ?? null : null, message: STATUS_MESSAGE[status] });
  }),
);

interface CreateCommon {
  base: HostOption;
  details: Record<string, unknown>;
  review: boolean;
  visibility: string;
  ageRestriction: string | null;
  coHostIds: string[];
  userId: string;
  userName: string;
  why?: string;
}

async function freeSlug(title: string, exists: (slug: string) => Promise<boolean>, prefix: string) {
  let slug = slugify(title) || `${prefix}-${shortCode(4).toLowerCase()}`;
  if (await exists(slug)) slug = `${slug}-${shortCode(4).toLowerCase()}`;
  return slug;
}

async function createActivity(input: ListingInput, c: CreateCommon & { categoryId: string | null }) {
  const s = input.schedule;
  const p = input.participation;
  const loc = input.location;
  const slug = await freeSlug(input.title, async (slug) => !!(await prisma.activity.findUnique({ where: { slug }, select: { id: true } })), 'activity');
  const dates = s.type === 'RECURRING' ? sessionDates({ startsAt: s.startsAt, repeatEvery: s.repeatEvery, repeatDays: s.repeatDays, repeatUntil: s.repeatUntil || undefined, customDates: s.customDates }) : [];
  if (s.type === 'RECURRING' && !dates.length) throw ApiError.unprocessable('No dates match that schedule. Check the days and the end date.');
  const startsAt = dates[0] ?? new Date(s.startsAt);
  const endsAt = s.type === 'ONE_TIME' ? (s.endsAt ? new Date(s.endsAt) : new Date(startsAt.getTime() + s.durationMinutes * 60_000)) : s.endsAt ? new Date(s.endsAt) : null;
  const status = c.review ? 'PENDING_REVIEW' : 'PUBLISHED';
  const meetingPoint = loc.meetingPoint || loc.venue || null;
  const organiserName = input.host.displayName || (await defaultHostName(c.userId, c.userName));
  const activity = await prisma.$transaction(async (tx) => {
    const created = await tx.activity.create({
      data: {
        slug,
        title: input.title,
        summary: input.summary || null,
        description: input.description,
        categoryId: c.categoryId,
        communityId: input.host.communityId || null,
        mode: loc.mode,
        countryId: loc.countryId,
        cityId: loc.cityId || null,
        region: loc.region || null,
        venue: loc.venue || null,
        meetingPoint: loc.mode === 'IN_PERSON' ? meetingPoint : null,
        privateLocation: loc.privateLocation || null,
        onlineDetails: loc.onlineDetails || null,
        scheduleType: s.type === 'MULTI_DAY' ? 'ONE_TIME' : s.type,
        repeatEvery: s.type === 'RECURRING' ? s.repeatEvery ?? null : null,
        repeatDays: JSON.stringify(s.type === 'RECURRING' ? s.repeatDays ?? [] : []),
        repeatUntil: s.repeatUntil ? new Date(s.repeatUntil) : null,
        recurrence: s.type === 'RECURRING' ? describeRepeat(s.repeatEvery, s.repeatDays) : s.type === 'ONGOING' ? 'Ongoing' : null,
        startsAt,
        endsAt,
        timezone: s.timezone,
        registrationDeadline: s.registrationDeadline ? new Date(s.registrationDeadline) : null,
        capacity: p.capacity ?? null,
        minParticipants: p.minParticipants ?? null,
        level: levelFrom(c.details),
        equipment: listText(c.details.equipment),
        requirements: p.requirements || null,
        eligibility: [c.ageRestriction ? `Age: ${c.ageRestriction}` : null, p.eligibility || null].filter(Boolean).join(' · ') || null,
        rules: loc.directions ? `Directions: ${loc.directions}` : null,
        cancellationTerms: p.cancellationTerms || null,
        price: p.price > 0 ? p.price : null,
        currency: p.currency,
        organiserName,
        organiserPhone: input.host.organiserPhone || null,
        organiserUserId: c.userId,
        source: 'COMMUNITY',
        status,
        publishedAt: status === 'PUBLISHED' ? new Date() : null,
        reviewLevel: c.review ? 'ENHANCED' : 'STANDARD',
        reviewNotes: c.review ? `Hosting builder: ${c.why ?? 'needs a check'}${p.price > 0 ? ' Paid — verify the organiser and payment arrangements.' : ''}` : null,
        coverImage: input.coverImage || null,
        gallery: JSON.stringify(input.gallery),
        videoUrl: input.videoUrl || null,
        verification: input.settings.verification,
        chatEnabled: input.settings.chatEnabled,
        joinMode: p.joinMode === 'OPEN' ? 'INSTANT' : 'APPROVAL',
        visibility: c.visibility,
        attendeesVisible: input.settings.attendeesVisible,
        hostType: input.host.hostType,
        coHostIds: JSON.stringify(c.coHostIds),
        builderKey: c.base.key,
        details: JSON.stringify(c.details),
        createdById: c.userId,
      },
    });
    if (dates.length) {
      await tx.activitySession.createMany({
        data: dates.map((date) => ({ activityId: created.id, startsAt: date, endsAt: new Date(date.getTime() + s.durationMinutes * 60_000), meetingPoint, capacity: p.capacity ?? null })),
      });
    }
    return created;
  });
  await announceNew(activity, status);
  return { type: 'ACTIVITY' as const, id: activity.id, slug: activity.slug, status, url: `/activities/${activity.slug}` };
}

async function createEvent(input: ListingInput, c: CreateCommon & { category: CategoryRow | null }) {
  const s = input.schedule;
  const p = input.participation;
  const loc = input.location;
  if (s.type === 'RECURRING' || s.type === 'ONGOING') throw ApiError.unprocessable('Events have a start and an end. For a repeating programme, host it as an activity.');
  if (p.price > 0 && !p.paymentInstructions) throw ApiError.unprocessable('Explain how people pay for tickets (they are confirmed after the payment is checked).');
  const slug = await freeSlug(input.title, async (slug) => !!(await prisma.event.findUnique({ where: { slug }, select: { id: true } })), 'event');
  // A subcategory slug ("parent--child") files it under its parent with the subcategory set.
  const parentId = c.category?.parentId ?? null;
  const categoryId = parentId ?? c.category?.id ?? null;
  const subcategoryId = parentId ? c.category!.id : null;
  const status = c.review ? 'PENDING_REVIEW' : 'PUBLISHED';
  const startsAt = new Date(s.startsAt);
  const event = await prisma.event.create({
    data: {
      slug,
      title: input.title,
      summary: input.summary || null,
      description: input.description,
      categoryId,
      subcategoryId,
      tags: JSON.stringify(input.tags.map((t) => slugify(t)).filter(Boolean)),
      host: 'THIRD_PARTY',
      hostName: input.host.displayName || (await defaultHostName(c.userId, c.userName)),
      countryId: loc.countryId,
      cityId: loc.cityId || null,
      region: loc.region || null,
      venue: loc.mode === 'ONLINE' ? 'Online' : loc.venue || loc.meetingPoint || null,
      address: loc.mode === 'IN_PERSON' ? [loc.meetingPoint && loc.venue ? loc.meetingPoint : null, loc.directions || null].filter(Boolean).join(' · ') || null : null,
      privateLocation: loc.mode === 'ONLINE' ? loc.onlineDetails || null : loc.privateLocation || null,
      startsAt,
      endsAt: s.endsAt ? new Date(s.endsAt) : new Date(startsAt.getTime() + s.durationMinutes * 60_000),
      timezone: s.timezone,
      registrationDeadline: s.registrationDeadline ? new Date(s.registrationDeadline) : null,
      registrationMode: 'ENHAKKORE',
      capacity: p.capacity ?? null,
      paymentInstructions: p.price > 0 ? p.paymentInstructions || null : null,
      ageRestriction: c.ageRestriction,
      dressCode: typeof c.details.dressCode === 'string' ? c.details.dressCode : null,
      poster: input.coverImage || null,
      gallery: JSON.stringify(input.gallery),
      videoUrl: input.videoUrl || null,
      verification: input.settings.verification,
      chatEnabled: input.settings.chatEnabled,
      status,
      publishedAt: status === 'PUBLISHED' ? new Date() : null,
      builderKey: c.base.key,
      details: JSON.stringify(c.details),
      visibility: c.visibility,
      // Repair 5 (J-7, owner decision 4 option A): event registration has no approval step, so
      // events are always stored as instant. Older app versions may still send "You approve each
      // person" (APPROVAL); it is not stored, so the event never promises an approval it does not do.
      joinMode: 'INSTANT',
      attendeesVisible: input.settings.attendeesVisible,
      coHostIds: JSON.stringify(c.coHostIds),
      createdById: c.userId,
      reviewNotes: c.review ? `Hosting builder: ${c.why ?? 'needs a check'}` : null,
      tickets: { create: [{ name: p.price > 0 ? 'Ticket' : 'Free registration', price: p.price, currency: p.currency, capacity: p.capacity ?? null }] },
    },
  });
  await notifyStaff('events.view', {
    type: 'HOSTED_ACTIVITY',
    title: status === 'PUBLISHED' ? `New event published: ${event.title}` : `Event waiting for review: ${event.title}`,
    body: status === 'PUBLISHED' ? 'Published by a member through the hosting builder.' : c.why ?? 'Check it before it goes live.',
    link: `/admin/r/events/${event.id}`,
  });
  if (status === 'PUBLISHED') await recordActivity({ userId: c.userId, action: 'CREATED_EVENT', title: `Hosted ${event.title}`, link: `/events/${event.slug}`, subjectType: 'EVENT', subjectId: event.id });
  return { type: 'EVENT' as const, id: event.id, slug: event.slug, status, url: `/events/${event.slug}` };
}

async function createTrip(input: ListingInput, c: { base: HostOption; details: Record<string, unknown>; organizerId: string; userId: string }) {
  const t = input.trip;
  if (!t) throw ApiError.unprocessable('Add the trip details: destination, duration and departure dates.');
  if (!input.coverImage) throw ApiError.unprocessable('Add a cover image for the trip.');
  if (input.description.length < 80) throw ApiError.unprocessable('Describe the trip in a bit more detail (at least 80 characters).');
  if (input.participation.price <= 0) throw ApiError.unprocessable('Enter the trip price per person.');
  const destination = await prisma.destination.findUnique({ where: { id: t.destinationId }, select: { id: true } });
  if (!destination) throw ApiError.badRequest('Choose a destination from the list.');
  for (const d of t.departures) if (new Date(d.endDate) < new Date(d.startDate)) throw ApiError.unprocessable('Each departure must end after it starts.');
  const trip = await prisma.trip.create({
    data: {
      organizerId: c.organizerId,
      destinationId: destination.id,
      countryId: input.location.countryId,
      cityId: input.location.cityId || null,
      title: input.title,
      slug: uniqueSlug(input.title),
      summary: shortenText(input.summary || input.description, 300),
      description: input.description,
      type: c.base.tripType ?? 'GROUP',
      style: t.style,
      status: 'PENDING_REVIEW',
      submittedAt: new Date(),
      durationDays: t.durationDays,
      durationNights: t.durationNights,
      basePrice: input.participation.price,
      currency: input.participation.currency,
      heroImage: input.coverImage,
      gallery: JSON.stringify(input.gallery),
      tags: JSON.stringify(input.tags),
      includes: JSON.stringify(Array.isArray(c.details.includes) ? c.details.includes : []),
      excludes: JSON.stringify(Array.isArray(c.details.excludes) ? c.details.excludes : []),
      requirements: JSON.stringify(input.participation.requirements ? [input.participation.requirements] : []),
      difficulty: typeof c.details.difficulty === 'string' ? c.details.difficulty : null,
      minAge: minAgeFrom(input.participation.ageRestriction),
      minParticipants: input.participation.minParticipants ?? undefined,
      departures: { create: t.departures.map((d) => ({ startDate: new Date(d.startDate), endDate: new Date(d.endDate), capacity: d.capacity, price: d.price ?? null })) },
    },
  });
  await notifyStaff('trips.view', { type: 'TRIP_UPDATE', title: `Trip waiting for review: ${trip.title}`, body: 'Submitted through the hosting builder by a verified organiser.', link: `/admin/r/trips/${trip.id}` });
  return { type: 'TRAVEL' as const, id: trip.id, slug: trip.slug, status: 'PENDING_REVIEW', url: `/trips/${trip.slug}` };
}

function levelFrom(details: Record<string, unknown>): string {
  const skill = String(details.skill ?? '');
  return skill === 'Beginner' ? 'BEGINNER' : skill === 'Intermediate' ? 'INTERMEDIATE' : skill === 'Advanced' ? 'ADVANCED' : 'ALL';
}

function listText(value: unknown): string | null {
  if (Array.isArray(value)) return shortenText(value.join(', '), 1000) || null;
  return typeof value === 'string' && value ? shortenText(value, 1000) : null;
}

function minAgeFrom(text?: string): number | undefined {
  const m = /(\d{1,2})/.exec(text ?? '');
  return m ? Number(m[1]) : undefined;
}

/* ----------------------------- Hosted listings ----------------------------- */

/** Everything the member has hosted through any route, newest first, with its status. */
hostBuilderRouter.get(
  '/mine',
  route(async (req, res) => {
    const userId = req.auth!.id;
    const [activities, events] = await Promise.all([
      prisma.activity.findMany({ where: { OR: [{ organiserUserId: userId }, { createdById: userId }] }, orderBy: { updatedAt: 'desc' }, take: 50, select: { id: true, slug: true, title: true, status: true, visibility: true, startsAt: true, coverImage: true, builderKey: true } }),
      prisma.event.findMany({ where: { createdById: userId }, orderBy: { updatedAt: 'desc' }, take: 50, select: { id: true, slug: true, title: true, status: true, visibility: true, startsAt: true, poster: true, builderKey: true } }),
    ]);
    res.json({
      items: [
        ...activities.map((a) => ({ type: 'ACTIVITY', id: a.id, slug: a.slug, title: a.title, status: a.status, visibility: a.visibility, startsAt: a.startsAt, image: a.coverImage, kind: a.builderKey, url: `/activities/${a.slug}` })),
        ...events.map((e) => ({ type: 'EVENT', id: e.id, slug: e.slug, title: e.title, status: e.status, visibility: e.visibility, startsAt: e.startsAt, image: e.poster, kind: e.builderKey, url: `/events/${e.slug}` })),
      ],
    });
  }),
);

