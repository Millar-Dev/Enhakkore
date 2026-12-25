import { Router, type Request } from 'express';
import {
  ACTIVITY_PUBLIC_STATUSES,
  ACTIVITY_RESOURCE,
  CATERING_RESOURCE,
  CHALLENGE_RESOURCE,
  DEAL_RESOURCE,
  EVENT_PUBLIC_STATUSES,
  EVENT_RESOURCE,
  EXPERIENCE_RESOURCE,
  IMPACT_RESOURCE,
  PLACE_RESOURCE,
  POLL_RESOURCE,
  STORY_RESOURCE,
  isValidTimeZone,
  weekendWindow,
} from '@enhakkore/shared';
import { can } from '../middleware/auth';
import { actionLimiter } from '../middleware/rateLimits';
import { isPartner } from '../services/partnerScope';
import { ApiError, pageParams, paginated, route } from '../lib/http';
import { parseList, parseObjects } from '../lib/json';
import { holderTickets } from '../services/holderTickets';
import { prisma } from '../lib/prisma';
import { eatDayEnd, eatDayStart, plainDayEndEat } from '../lib/eatDay';
import { eventPaymentMethods, holdExpiresAt, releaseExpiredHolds } from '../services/eventHolds';
import { niaSettings } from '../services/nia';
import { textContains } from '../lib/search';
import { toPublic, type Row } from '../services/resources/engine';
import { ENHAKKORE_ORGANIZER_SLUG } from '../services/resources/hooks';
import { getSettings } from '../services/settings';
import { themeState } from '../services/themes';
import { popularityScores, rankByPopularity } from '../services/popularity';
import { env } from '../env';
import { googleEnabled, googlePhotos, photoCredits as creditsOf } from '../services/googlePlaces';
import { googlePhotoUri } from '../services/googlePlaces';
import { appearsTo, viewerGroup } from '../services/ageSafety';
import { listedHostName, listedHostNameWhere, ownerHiddenFrom, warmOwnerPresence } from '../services/ownerPresence';
import { DELETED_ORGANISER, activitiesForPublic, organiserNameSearchWhere } from '../services/deletedAccounts';
import { ANONYMOUS_TRAVELLER, TRAVELLER_SELECT, type TravellerUser, travellerBadgeFor } from '../services/travellerPrivacy';

/** Explore lists only places with at least one photo: their own, or Google's. */
const placeHasImage = () => ({ OR: [{ AND: [{ coverImage: { not: null } }, { NOT: { coverImage: '' } }] }, ...(googleEnabled() ? [{ googlePhotoCount: { gt: 0 } }] : [])] });

/** Cover picture for a card: the place's own, or the first Google photo through our server. */
function withPlaceImages(out: Row, row: { slug: string; coverImage: string | null; googlePlaceId: string | null; googlePhotoCount: number; gallery: string }) {
  const own = [row.coverImage, ...parseList(row.gallery)].filter(Boolean).length;
  if (!row.coverImage && row.googlePlaceId && row.googlePhotoCount > 0 && googleEnabled()) {
    out.coverImage = `${env.apiUrl}/api/public/places/${row.slug}/photo/0?w=800`;
    out.photoSource = 'GOOGLE';
    out.photoCount = row.googlePhotoCount;
  } else {
    out.photoSource = own ? 'OWN' : null;
    out.photoCount = own;
  }
  return out;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Everything the public website reads. No session needed, nothing private
 * returned: private fields are dropped by the resource definitions, drafts and
 * demonstration records are never included, and only genuine published
 * content appears — the site would rather show an honest empty state than
 * pad a city with invented listings.
 */
export const publicRouter = Router();
// Organisers' names below depend on whether the website owner is invisible (listedHostName).
publicRouter.use(warmOwnerPresence);

const TOURNAMENT_SEARCH_STATUSES = ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'IN_PROGRESS', 'COMPLETED'];
const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const GEO = { country: true, city: true, category: true };

/** Location filters shared by every listing: ?country=TZ or a slug, ?city=dar-es-salaam. */
function geoWhere(req: Request): Row {
  const where: Row = {};
  const country = str(req.query.country);
  if (country) where.country = { OR: [{ code: country.toUpperCase() }, { slug: country.toLowerCase() }] };
  const city = str(req.query.city);
  if (city) where.city = { slug: city.toLowerCase() };
  const category = str(req.query.category);
  if (category) where.category = { slug: category.toLowerCase() };
  const group = str(req.query.group);
  if (group) where.category = { ...(where.category ?? {}), group };
  const section = str(req.query.section);
  if (section) where.category = { ...(where.category ?? {}), section: section.toUpperCase() };
  return where;
}

function searchWhere(req: Request, fields: string[]): Row | undefined {
  const q = str(req.query.q);
  return q ? { OR: fields.map((field) => ({ [field]: textContains(q) })) } : undefined;
}

/* ------------------------------ Site settings ----------------------------- */

publicRouter.get(
  '/site',
  route(async (_req, res) => {
    const now = new Date();
    const [settings, banners, methods, nia, themes] = await Promise.all([
      getSettings(),
      prisma.banner.findMany({
        where: {
          status: 'PUBLISHED',
          AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gte: new Date(now.getTime() - 86400000) } }] }],
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.paymentMethod.findMany({ where: { status: 'ENABLED' }, orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }] }),
      niaSettings(),
      themeState(),
    ]);
    res.json({
      settings,
      themes,
      banners,
      nia: { enabled: nia.enabled && nia.text, voice: nia.voice },
      paymentMethods: methods.map((method) => ({
        id: method.id,
        name: method.name,
        kind: method.kind,
        provider: method.provider,
        accountName: method.accountName,
        accountNumber: method.accountNumber,
        extraDetails: method.extraDetails,
        instructions: method.instructions,
        referenceFormat: method.referenceFormat,
        currencies: parseList(method.currencies),
        scopes: parseList(method.scopes),
        isDefault: method.isDefault,
      })),
    });
  }),
);

/** The colour themes people can choose now. Always checked again, so a switch in the control centre shows at once. */
publicRouter.get(
  '/themes',
  route(async (_req, res) => {
    res.set('Cache-Control', 'no-cache').json(await themeState());
  }),
);

/* -------------------------------- Catalogue -------------------------------- */

export const LIVE = {
  activity: { status: { in: ACTIVITY_PUBLIC_STATUSES } },
  place: { status: 'PUBLISHED' },
  experience: { status: 'PUBLISHED' },
  event: { status: { in: EVENT_PUBLIC_STATUSES } },
  trip: { status: 'PUBLISHED', organizer: { slug: ENHAKKORE_ORGANIZER_SLUG } },
};

/** Countries and cities that have something to show, with counts per division. */
publicRouter.get(
  '/catalogue',
  route(async (req, res) => {
    const [countries, categories] = await Promise.all([
      prisma.country.findMany({
        where: { status: 'PUBLISHED' },
        select: {
          id: true,
          code: true,
          name: true,
          slug: true,
          region: true,
          latitude: true,
          longitude: true,
          heroImage: true,
          featured: true,
          timezone: true,
          _count: {
            select: {
              activities: { where: LIVE.activity },
              places: { where: LIVE.place },
              experiences: { where: LIVE.experience },
              events: { where: LIVE.event },
              trips: { where: LIVE.trip },
            },
          },
          cities: {
            where: { status: 'PUBLISHED' },
            select: {
              id: true,
              name: true,
              slug: true,
              featured: true,
              timezone: true,
              latitude: true,
              longitude: true,
              heroImage: true,
              _count: {
                select: {
                  activities: { where: LIVE.activity },
                  places: { where: LIVE.place },
                  experiences: { where: LIVE.experience },
                  events: { where: LIVE.event },
                  trips: { where: LIVE.trip },
                },
              },
            },
            orderBy: { name: 'asc' },
          },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.category.findMany({
        where: { status: 'PUBLISHED' },
        orderBy: [{ featured: 'desc' }, { sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, kind: true, name: true, slug: true, group: true, icon: true, featured: true, description: true, section: true },
      }),
    ]);
    const total = (counts: Record<string, number>) => Object.values(counts).reduce((sum, value) => sum + value, 0);
    const withContent = countries
      .map((country) => ({
        ...country,
        counts: country._count,
        total: total(country._count),
        cities: country.cities.map((city) => ({ ...city, counts: city._count, total: total(city._count) })).filter((city) => city.total > 0 || city.featured),
      }))
      .filter((country) => req.query.all === '1' || country.total > 0 || country.featured);
    res.json({
      countries: withContent.map(({ _count, ...country }) => ({ ...country, cities: country.cities.map(({ _count: _c, ...city }) => city) })),
      categories,
    });
  }),
);

publicRouter.get(
  '/countries',
  route(async (_req, res) => {
    // Every country, for pickers (profile, member search). Names only.
    res.json(await prisma.country.findMany({ where: { status: 'PUBLISHED' }, select: { id: true, code: true, name: true, slug: true, timezone: true }, orderBy: { name: 'asc' } }));
  }),
);

publicRouter.get(
  '/countries/:slug',
  route(async (req, res) => {
    const slug = req.params.slug.toLowerCase();
    const country = await prisma.country.findFirst({
      where: { status: 'PUBLISHED', OR: [{ slug }, { code: slug.toUpperCase() }] },
      include: { cities: { where: { status: 'PUBLISHED' }, orderBy: { name: 'asc' } } },
    });
    if (!country) throw ApiError.notFound('We do not have that country.');
    res.json(country);
  }),
);

/* ------------------------------- Activities ------------------------------- */

function activityWhen(req: Request): Row {
  const now = new Date();
  const when = str(req.query.when) ?? 'upcoming';
  if (when === 'past') return { OR: [{ status: 'COMPLETED' }, { AND: [{ startsAt: { lt: now } }, { OR: [{ endsAt: null }, { endsAt: { lt: now } }] }, { recurrence: null }] }] };
  if (when === 'all') return {};
  return {
    status: { in: ['PUBLISHED', 'FULL', 'CANCELLED'] },
    OR: [{ startsAt: null }, { startsAt: { gte: now } }, { endsAt: { gte: now } }, { recurrence: { not: null } }],
  };
}

/**
 * From and to are picked days: a value that starts with a date (YYYY-MM-DD) is that
 * day, from 00:00 to 23:59:59.999 East Africa Time. Read as a UTC day it ran from
 * 03:00 to 02:59 the next night, so whatever starts between midnight and 3am was
 * listed a day early.
 */
function dateRange(req: Request, field: string): Row | undefined {
  const from = str(req.query.from);
  const to = str(req.query.to);
  if (!from && !to) return undefined;
  return {
    [field]: {
      ...(from && /^\d{4}-\d{2}-\d{2}/.test(from) ? { gte: eatDayStart(from.slice(0, 10)) } : {}),
      ...(to && /^\d{4}-\d{2}-\d{2}/.test(to) ? { lte: eatDayEnd(to.slice(0, 10)) } : {}),
    },
  };
}

/** Builder fields that are safe on public pages. Private locations never are. */
function builderPublic(out: Row, row: Row): void {
  if (row.builderKey !== undefined) out.builderKey = row.builderKey ?? null;
  if (row.details !== undefined) {
    try { out.details = row.details ? JSON.parse(row.details) : {}; } catch { out.details = {}; }
  }
  if (row.visibility !== undefined) out.visibility = row.visibility;
  if (row.region !== undefined) out.region = row.region ?? null;
  if (row.venue !== undefined && out.venue === undefined) out.venue = row.venue ?? null;
  if (row.minParticipants !== undefined) out.minParticipants = row.minParticipants ?? null;
  if (row.registrationDeadline !== undefined) out.registrationDeadline = row.registrationDeadline ?? null;
  if (row.attendeesVisible !== undefined) out.attendeesVisible = row.attendeesVisible;
  out.hasPrivateLocation = !!row.privateLocation;
  delete out.privateLocation;
  delete out.coHostIds;
  delete out.createdById;
  delete out.reviewNotes;
}

export function toActivity(row: Row): Row {
  const out = toPublic(ACTIVITY_RESOURCE, row);
  out.spacesLeft = row.capacity === null ? null : Math.max(0, row.capacity - row.spotsTaken);
  // INSTANT: "Join" lets people in at once. APPROVAL: "Request to join".
  out.joinMode = row.joinMode ?? 'INSTANT';
  out.chatEnabled = !!row.chatEnabled;
  // An invisible website owner's account name is never the organiser's (services/ownerPresence.ts).
  out.organiserName = listedHostName(row.organiserUserId, row.organiserName);
  delete out.organiserUserId;
  builderPublic(out, row);
  return out;
}

publicRouter.get(
  '/activities',
  route(async (req, res) => {
    const page = pageParams(req.query as Record<string, unknown>, 24, 60);
    const and: Row[] = [{ visibility: 'PUBLIC' }, { status: { in: ACTIVITY_PUBLIC_STATUSES } }, geoWhere(req), activityWhen(req)];
    const mode = str(req.query.mode);
    if (mode) and.push({ mode });
    const level = str(req.query.level);
    if (level) and.push({ level: { in: [level, 'ALL'] } });
    const source = str(req.query.source);
    if (source) and.push({ source });
    if (req.query.available === 'true') and.push({ status: 'PUBLISHED' });
    const range = dateRange(req, 'startsAt');
    if (range) and.push(range);
    const search = searchWhere(req, ['title', 'summary']);
    // A search by organiser does not answer to an invisible website owner's account name.
    if (search) search.OR.push({ AND: [await organiserNameSearchWhere(str(req.query.q)!), await listedHostNameWhere()] });
    if (search) and.push(search);
    const where = { AND: and };
    const [rows, total] = await Promise.all([
      prisma.activity.findMany({
        where,
        include: GEO,
        orderBy: str(req.query.when) === 'past' ? { startsAt: 'desc' } : [{ featured: 'desc' }, { startsAt: 'asc' }],
        skip: page.skip,
        take: page.take,
      }),
      prisma.activity.count({ where }),
    ]);
    res.json(paginated((await activitiesForPublic(rows)).map(toActivity), total, page));
  }),
);

publicRouter.get(
  '/activities/:slug',
  route(async (req, res) => {
    const row = await prisma.activity.findFirst({
      where: { slug: req.params.slug, status: { in: ACTIVITY_PUBLIC_STATUSES } },
      include: GEO,
    });
    if (!row) throw ApiError.notFound('That activity is not available.');
    // An organiser who deleted their account is not named ("Enhakkore organiser"); stored values stay.
    const activity = toActivity((await activitiesForPublic([row]))[0]);
    let viewer: Row | null = null;
    if (req.auth) {
      const request = await prisma.activityParticipant.findUnique({ where: { activityId_userId: { activityId: row.id, userId: req.auth.id } } });
      const going = request?.status === 'APPROVED' || row.organiserUserId === req.auth.id || can(req, 'activities.view');
      viewer = {
        requestStatus: request?.status ?? null,
        isOrganiser: row.organiserUserId === req.auth.id,
        // Joining details and private meeting points only reach the people who are going.
        onlineDetails: going ? row.onlineDetails : null,
        privateLocation: going ? row.privateLocation ?? null : null,
      };
    }
    const approved = await prisma.activityParticipant.count({ where: { activityId: row.id, status: 'APPROVED' } });
    // Who runs it: the hosting group (and its community) and the organiser's public name.
    const [group, organiser] = await Promise.all([
      row.communityId ? prisma.community.findUnique({ where: { id: row.communityId }, select: { name: true, slug: true, coverImage: true, parent: { select: { name: true, slug: true } } } }) : null,
      row.organiserUserId ? prisma.user.findUnique({ where: { id: row.organiserUserId }, select: { id: true, name: true, username: true, avatarUrl: true, profileVisibility: true, dateOfBirth: true, status: true } }) : null,
    ]);
    // Age safety: an organiser is named only to viewers they may appear to by age (an under-16
    // organiser never to adults or signed-out visitors).
    // An invisible website owner is not named here, like an organiser with a hidden profile.
    const organiserGone = organiser?.status === 'DELETED';
    const organiserHidden = !!organiser && (organiserGone || organiser.profileVisibility === 'HIDDEN' || (await ownerHiddenFrom(req.auth, organiser.id)));
    const organiserAgeOk = !!organiser && (organiser.id === req.auth?.id || appearsTo(await viewerGroup(req.auth?.id), organiser.dateOfBirth));
    const host = {
      group: group ? { name: group.name, slug: group.slug, parent: group.parent } : null,
      // An organiser who deleted their account: the neutral label only (no name, profile or picture).
      organiser: organiserGone
        ? { name: DELETED_ORGANISER, username: null, avatarUrl: null }
        : organiser && organiserAgeOk && !organiserHidden ? { name: organiser.name.split(' ')[0], username: organiser.username, avatarUrl: organiser.avatarUrl } : null,
    };
    res.json({ activity, viewer, approvedCount: approved, host });
  }),
);

/* --------------------------------- Places --------------------------------- */

publicRouter.get(
  '/places',
  route(async (req, res) => {
    const page = pageParams(req.query as Record<string, unknown>, 24, 60);
    const and: Row[] = [{ status: 'PUBLISHED' }, geoWhere(req), placeHasImage()];
    if (req.query.hiddenGem === 'true') and.push({ hiddenGem: true });
    if (req.query.verified === 'true') and.push({ infoSource: 'VERIFIED' });
    const search = searchWhere(req, ['name', 'summary', 'area', 'address']);
    if (search) and.push(search);
    // Filters read only what a listing states: its facilities, amenities, menu and price range.
    const facility = str(req.query.facility);
    if (facility) and.push({ OR: [{ facilities: textContains(facility) }, { amenities: textContains(facility) }] });
    const cuisine = str(req.query.cuisine);
    if (cuisine) and.push({ OR: [{ category: { name: textContains(cuisine) } }, { summary: textContains(cuisine) }, { menu: textContains(cuisine) }] });
    const price = str(req.query.price);
    if (price) and.push({ priceRange: price });
    // Trending: only places with real engagement (views, saves, shares, enquiries) in recent weeks.
    let trendingOrder: string[] | null = null;
    if (str(req.query.sort) === 'trending') {
      const scores = await popularityScores('PLACE');
      trendingOrder = [...scores.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 300).map(([id]) => id);
      and.push({ id: { in: trendingOrder } });
    }
    const where = { AND: and };
    const [rows, total] = await Promise.all([
      prisma.place.findMany({
        where,
        include: GEO,
        orderBy:
          str(req.query.sort) === 'recent'
            ? [{ publishedAt: 'desc' }]
            : [{ featured: 'desc' }, { name: 'asc' }],
        // Rating order is worked out over every match, then paged.
        skip: str(req.query.sort) === 'rating' || trendingOrder ? 0 : page.skip,
        take: str(req.query.sort) === 'rating' || trendingOrder ? 500 : page.take,
      }),
      prisma.place.count({ where }),
    ]);
    // Sponsored listings are labelled and never ranked by popularity; organic order comes from real engagement.
    let ordered = str(req.query.sort) === 'popular' ? await rankByPopularity('PLACE', rows) : rows;
    if (trendingOrder) {
      const rank = new Map(trendingOrder.map((id, i) => [id, i]));
      ordered = [...rows].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9)).slice(page.skip, page.skip + page.take);
    }
    // Rating: the average of published member reviews only. Places without reviews come last, unrated.
    const ratings = await prisma.placeReview.groupBy({ by: ['placeId'], where: { placeId: { in: rows.map((row) => row.id) }, status: 'PUBLISHED' }, _avg: { rating: true }, _count: { _all: true } });
    const rated = new Map(ratings.map((row) => [row.placeId, { rating: Math.round((row._avg.rating ?? 0) * 10) / 10, count: row._count._all }]));
    if (str(req.query.sort) === 'rating') ordered = [...rows].sort((a, b) => (rated.get(b.id)?.rating ?? -1) - (rated.get(a.id)?.rating ?? -1)).slice(page.skip, page.skip + page.take);
    res.json(paginated(ordered.map((row) => { const out = withPlaceImages(toPublic(PLACE_RESOURCE, row), row); delete out.managerId; out.memberRating = rated.get(row.id) ?? null; return out; }), total, page));
  }),
);

publicRouter.get(
  '/places/:slug',
  route(async (req, res) => {
    const row = await prisma.place.findFirst({ where: { slug: req.params.slug, status: 'PUBLISHED' }, include: GEO });
    if (!row) throw ApiError.notFound('That place is not listed.');
    const today = new Date();
    // Reviewers: first name and picture; never an under-16 by name to a signed-out visitor or 16+
    // member, hidden profiles anonymised, and the country only when their location setting allows it.
    const reviewViewer = { id: req.auth?.id ?? null, group: await viewerGroup(req.auth?.id) };
    const placeAuthor = (user: TravellerUser) => {
      const badge = travellerBadgeFor(user, reviewViewer) ?? ANONYMOUS_TRAVELLER;
      return { name: badge.id ? badge.name.split(' ')[0] : badge.name, avatarUrl: badge.avatarUrl, country: badge.country };
    };
    const [reviews, deals, aggregate] = await Promise.all([
      prisma.placeReview.findMany({
        where: { placeId: row.id, status: 'PUBLISHED' },
        include: { user: { select: TRAVELLER_SELECT } },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      prisma.deal.findMany({ where: { placeId: row.id, status: 'PUBLISHED', verified: true, OR: [{ validUntil: null }, { validUntil: { gte: today } }] } }),
      prisma.placeReview.aggregate({ where: { placeId: row.id, status: 'PUBLISHED' }, _avg: { rating: true }, _count: { _all: true } }),
    ]);
    const place = withPlaceImages(toPublic(PLACE_RESOURCE, row), row);
    delete place.managerId;
    // Every photo: the place's own (cover + gallery), else Google's, fetched live with their credits.
    let photos: string[] = [row.coverImage, ...parseList(row.gallery)].filter((u): u is string => !!u);
    let photoCredits: { name: string; uri: string | null }[] = [];
    let photoSource: 'OWN' | 'GOOGLE' | null = photos.length ? 'OWN' : null;
    if (!photos.length && row.googlePlaceId && googleEnabled()) {
      try {
        const g = await googlePhotos(row.googlePlaceId);
        photos = g.map((_, i) => `${env.apiUrl}/api/public/places/${row.slug}/photo/${i}`);
        photoCredits = creditsOf(g);
        photoSource = photos.length ? 'GOOGLE' : null;
      } catch (error) {
        console.warn('[google] photos', row.slug, error instanceof Error ? error.message : error);
      }
    }
    res.json({
      place,
      photos,
      photoSource,
      photoCredits,
      // Ratings only from real, moderated member reviews; none means none.
      rating: aggregate._count._all > 0 ? { average: Math.round((aggregate._avg.rating ?? 0) * 10) / 10, count: aggregate._count._all } : null,
      reviews: reviews.map((review) => ({ id: review.id, rating: review.rating, body: review.body, createdAt: review.createdAt, author: placeAuthor(review.user) })),
      deals: deals.map((deal) => toPublic(DEAL_RESOURCE, deal)),
    });
  }),
);

/**
 * One Google photo of a listing: the server asks Google for a temporary
 * address and sends the browser there. The API key never leaves the server,
 * and nothing is stored.
 */
/** Each photo address costs a billed Google call: kept for 10 minutes per photo and size. */
const photoUris = new Map<string, { at: number; uri: string }>();
const PHOTO_WIDTHS = [400, 800, 1200, 1600];

publicRouter.get(
  '/places/:slug/photo/:index',
  actionLimiter(60_000, 120, 'Too many photo requests from this connection. Please wait a minute.'),
  route(async (req, res) => {
    const index = Math.max(0, Math.min(9, Number(req.params.index) || 0));
    // A few fixed sizes (the next one up), so odd widths cannot each cost a new lookup.
    const asked = Number(req.query.w) || 1200;
    const width = PHOTO_WIDTHS.find((w) => w >= asked) ?? 1600;
    const row = await prisma.place.findFirst({ where: { slug: req.params.slug, status: 'PUBLISHED' }, select: { googlePlaceId: true } });
    if (!row?.googlePlaceId || !googleEnabled()) throw ApiError.notFound('No photo.');
    const photos = await googlePhotos(row.googlePlaceId);
    const photo = photos[index];
    if (!photo) throw ApiError.notFound('No photo.');
    const cacheKey = `${photo.name}|${width}`;
    const hit = photoUris.get(cacheKey);
    const uri = hit && Date.now() - hit.at < 10 * 60_000 ? hit.uri : await googlePhotoUri(photo.name, width);
    if (!hit || hit.uri !== uri) {
      photoUris.set(cacheKey, { at: Date.now(), uri });
      if (photoUris.size > 5000) photoUris.delete(photoUris.keys().next().value!);
    }
    res.setHeader('Cache-Control', 'public, max-age=600');
    res.redirect(302, uri);
  }),
);

/* ------------------------------- Experiences ------------------------------ */

publicRouter.get(
  '/experiences',
  route(async (req, res) => {
    const page = pageParams(req.query as Record<string, unknown>, 24, 60);
    const and: Row[] = [{ status: 'PUBLISHED' }, geoWhere(req)];
    const search = searchWhere(req, ['title', 'summary', 'provider']);
    if (search) and.push(search);
    const where = { AND: and };
    const [rows, total] = await Promise.all([
      prisma.experience.findMany({ where, include: GEO, orderBy: [{ featured: 'desc' }, { updatedAt: 'desc' }], skip: page.skip, take: page.take }),
      prisma.experience.count({ where }),
    ]);
    res.json(paginated(rows.map((row) => { const out = toPublic(EXPERIENCE_RESOURCE, row); delete out.managerId; return out; }), total, page));
  }),
);

publicRouter.get(
  '/experiences/:slug',
  route(async (req, res) => {
    const row = await prisma.experience.findFirst({ where: { slug: req.params.slug, status: 'PUBLISHED' }, include: GEO });
    if (!row) throw ApiError.notFound('That experience is not available.');
    const out = toPublic(EXPERIENCE_RESOURCE, row);
    delete out.managerId;
    res.json(out);
  }),
);

/* --------------------------------- Events --------------------------------- */

export function toEvent(row: Row): Row {
  const out = toPublic(EVENT_RESOURCE, row);
  out.hostName = listedHostName(row.createdById, row.hostName) ?? null;
  delete out.managerId;
  builderPublic(out, row);
  if (row.subcategory !== undefined) out.subcategory = row.subcategory ? { name: row.subcategory.name, slug: row.subcategory.slug } : null;
  if (row.tickets) {
    out.tickets = row.tickets
      .filter((ticket: Row) => ticket.active)
      .map((ticket: Row) => ({
        id: ticket.id,
        name: ticket.name,
        description: ticket.description,
        price: ticket.price,
        currency: ticket.currency,
        remaining: ticket.capacity === null ? null : Math.max(0, ticket.capacity - ticket.sold),
      }));
    const sold = row.tickets.reduce((sum: number, ticket: Row) => sum + ticket.sold, 0);
    out.remaining = row.capacity === null ? null : Math.max(0, row.capacity - sold);
  }
  return out;
}

/** Active, visible event categories with their subcategories, and the event tags — for the event composer and Explore. */
publicRouter.get(
  '/event-categories',
  route(async (_req, res) => {
    const rows = await prisma.category.findMany({
      where: { kind: { in: ['EVENT', 'EVENT_TAG'] }, status: 'PUBLISHED' },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, kind: true, name: true, slug: true, description: true, icon: true, coverImage: true, parentId: true, visible: true },
    });
    const visibleMain = rows.filter((r) => r.kind === 'EVENT' && !r.parentId && r.visible);
    res.set('Cache-Control', 'public, max-age=60');
    res.json({
      categories: visibleMain.map(({ parentId: _p, visible: _v, kind: _k, ...main }) => ({
        ...main,
        subcategories: rows.filter((r) => r.parentId === main.id && r.visible).map((r) => ({ id: r.id, name: r.name, slug: r.slug, icon: r.icon })),
      })),
      tags: rows.filter((r) => r.kind === 'EVENT_TAG' && r.visible).map((r) => r.name),
    });
  }),
);

publicRouter.get(
  '/events',
  route(async (req, res) => {
    const page = pageParams(req.query as Record<string, unknown>, 24, 60);
    const now = new Date();
    const when = str(req.query.when) ?? 'upcoming';
    const and: Row[] = [{ visibility: 'PUBLIC' }, { status: { in: EVENT_PUBLIC_STATUSES } }, geoWhere(req)];
    if (when === 'upcoming') and.push({ OR: [{ startsAt: { gte: now } }, { endsAt: { gte: now } }] });
    if (when === 'past') and.push({ OR: [{ status: 'COMPLETED' }, { AND: [{ startsAt: { lt: now } }, { OR: [{ endsAt: null }, { endsAt: { lt: now } }] }] }] });
    const host = str(req.query.host);
    if (host) and.push({ host });
    const range = dateRange(req, 'startsAt');
    if (range) and.push(range);
    const search = searchWhere(req, ['title', 'summary', 'venue']);
    if (search) and.push(search);
    const where = { AND: and };
    const [rows, total] = await Promise.all([
      prisma.event.findMany({
        where,
        include: { ...GEO, tickets: true },
        orderBy: { startsAt: when === 'past' ? 'desc' : 'asc' },
        skip: page.skip,
        take: page.take,
      }),
      prisma.event.count({ where }),
    ]);
    res.json(paginated(rows.map(toEvent), total, page));
  }),
);

publicRouter.get(
  '/events/:slug',
  route(async (req, res) => {
    const query = () =>
      prisma.event.findFirst({
        where: { slug: req.params.slug, status: { in: EVENT_PUBLIC_STATUSES } },
        include: { ...GEO, subcategory: true, tickets: { orderBy: { sortOrder: 'asc' } } },
      });
    let row = await query();
    if (!row) throw ApiError.notFound('That event is not listed.');
    // Expired unpaid holds give their tickets back before "remaining" is shown.
    if (await releaseExpiredHolds(row.id).catch(() => 0)) row = (await query()) ?? row;
    const event = toEvent(row);
    if (row.privateLocation && req.auth) {
      const allowed =
        row.createdById === req.auth.id ||
        can(req, 'events.view') ||
        // The partner it is assigned to; every other partner sees what a visitor sees.
        (row.managerId === req.auth.id && isPartner(req.auth)) ||
        !!(await prisma.eventRegistration.findFirst({ where: { eventId: row.id, userId: req.auth.id, status: 'CONFIRMED' }, select: { id: true } }));
      if (allowed) event.privateLocation = row.privateLocation;
    }
    if (req.auth) {
      // The signed-in viewer's own registration, so the page can say "You're registered"
      // instead of offering to register again. A confirmed one wins over older pending ones.
      const mine = await prisma.eventRegistration.findMany({
        where: { eventId: row.id, userId: req.auth.id, status: { not: 'CANCELLED' } },
        select: { id: true, status: true, reference: true, amountDue: true, amountPaid: true, currency: true, createdAt: true, adjustments: { where: { kind: 'REOPEN' }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } } },
        orderBy: { createdAt: 'desc' },
      });
      const own = mine.find((r) => r.status === 'CONFIRMED') ?? mine[0] ?? null;
      const tickets = await holderTickets(req.auth.id, row.id);
      // Installed apps read amountDue as "still to pay": once tickets were cancelled or reduced, that is the balance.
      const toPay = own ? tickets.get(own.id)?.toPay ?? own.amountDue : 0;
      // Repair 5 (P-5): while the member still owes for a held ticket, the page shows when the hold
      // ends and how to pay, so the details are not lost after the registration reply.
      const owes = !!own && own.status === 'PENDING_PAYMENT' && toPay > 0;
      const registration = own && {
        status: own.status,
        reference: own.reference,
        amountDue: toPay,
        currency: own.currency,
        holdExpiresAt: holdExpiresAt(own, own.adjustments[0]?.createdAt ?? null),
        ...(owes ? { paymentInstructions: row.paymentInstructions ?? null, paymentMethods: await eventPaymentMethods() } : {}),
      };
      // Every purchase of this viewer that needs a word: cancelled, reopened, changed or with money coming back.
      event.viewerTickets = [...tickets.values()].map(({ eventId: _e, createdAt: _c, ...ticket }) => ticket);
      const organiser = [row.managerId, row.createdById, ...parseList(row.coHostIds)].includes(req.auth.id);
      event.viewer = { registration, isOrganiser: organiser };
    }
    res.json(event);
  }),
);

/* ------------------------------ Enhakkore trips ---------------------------- */

export const TRIP_PUBLIC_INCLUDE = {
  country: true,
  city: true,
  departures: { orderBy: { startDate: 'asc' as const } },
  itinerary: { orderBy: { dayNumber: 'asc' as const } },
};

export function toTrip(row: Row, full = false): Row {
  const now = Date.now();
  const departures = (row.departures ?? []).map((departure: Row) => {
    const deadline = departure.bookingDeadline ? plainDayEndEat(departure.bookingDeadline).getTime() : null;
    const started = new Date(departure.startDate).getTime() < now;
    const seatsLeft = Math.max(0, departure.capacity - departure.seatsBooked);
    return {
      id: departure.id,
      startDate: departure.startDate,
      endDate: departure.endDate,
      capacity: departure.capacity,
      seatsLeft,
      price: departure.price ?? row.basePrice,
      bookingDeadline: departure.bookingDeadline,
      past: new Date(departure.endDate).getTime() < now,
      // Applications are taken only for a future, open departure with seats, before its deadline.
      bookable: !started && departure.status !== 'CLOSED' && seatsLeft > 0 && (deadline === null || deadline > now),
      status: departure.status,
    };
  });
  const upcoming = departures.filter((departure: Row) => !departure.past);
  const out: Row = {
    id: row.id,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    // Per person, part of the price (deducted from it), or null.
    depositAmount: row.depositAmount ?? null,
    type: row.type,
    summary: row.summary,
    destinationLabel: row.destinationLabel ?? row.city?.name ?? row.country?.name ?? null,
    departureCity: row.departureCity,
    country: row.country ? { name: row.country.name, slug: row.country.slug, code: row.country.code } : null,
    city: row.city ? { name: row.city.name, slug: row.city.slug } : null,
    durationDays: row.durationDays,
    durationNights: row.durationNights,
    basePrice: row.basePrice,
    currency: row.currency,
    priceTiers: parseObjects(row.priceTiers),
    heroImage: row.heroImage,
    featured: row.featured,
    stage: row.stage ?? 'REGISTRATION_OPEN',
    departures,
    nextDeparture: upcoming[0] ?? null,
    isPast: departures.length > 0 && upcoming.length === 0,
  };
  if (full) {
    Object.assign(out, {
      description: row.description,
      meetingPoint: row.meetingPoint,
      accommodation: row.accommodation,
      transport: row.transport,
      minParticipants: row.minParticipants,
      maxParticipants: row.maxParticipants,
      includes: parseList(row.includes),
      excludes: parseList(row.excludes),
      toConfirm: parseList(row.toConfirm),
      requirements: parseList(row.requirements),
      paymentInstructions: row.paymentInstructions,
      paymentOptions: parseObjects(row.paymentOptions),
      cancellationPolicy: row.cancellationPolicy,
      galleryItems: parseObjects(row.galleryItems),
      videoUrl: row.videoUrl,
      itinerary: (row.itinerary ?? []).map((day: Row) => ({
        dayNumber: day.dayNumber,
        title: day.title,
        label: day.label,
        summary: day.summary,
        accommodation: day.accommodation,
        stops: parseObjects(day.stops),
      })),
    });
  }
  return out;
}

publicRouter.get(
  '/trips',
  route(async (req, res) => {
    const rows = await prisma.trip.findMany({
      where: { ...LIVE.trip, ...geoWhere(req) },
      // The list cards never show the day-by-day itinerary; only the trip page loads it.
      include: { country: true, city: true, departures: TRIP_PUBLIC_INCLUDE.departures },
      orderBy: [{ featured: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });
    const trips = rows.map((row) => toTrip(row));
    const when = str(req.query.when) ?? 'upcoming';
    const pick = when === 'past' ? trips.filter((trip) => trip.isPast) : when === 'all' ? trips : trips.filter((trip) => !trip.isPast);
    pick.sort((a, b) => {
      const da = new Date((a.nextDeparture ?? a.departures[a.departures.length - 1])?.startDate ?? 0).getTime();
      const db = new Date((b.nextDeparture ?? b.departures[b.departures.length - 1])?.startDate ?? 0).getTime();
      return when === 'past' ? db - da : da - db;
    });
    res.json({ items: pick });
  }),
);

publicRouter.get(
  '/trips/:slug',
  route(async (req, res) => {
    const row = await prisma.trip.findFirst({ where: { slug: req.params.slug, ...LIVE.trip }, include: TRIP_PUBLIC_INCLUDE });
    if (!row) throw ApiError.notFound('That trip is not available.');
    res.json(toTrip(row, true));
  }),
);

/* ----------------------- Catering, stories and more ----------------------- */

publicRouter.get(
  '/catering',
  route(async (_req, res) => {
    const rows = await prisma.cateringPackage.findMany({ where: { status: 'PUBLISHED' }, orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }] });
    res.json(rows.map((row) => toPublic(CATERING_RESOURCE, row)));
  }),
);

publicRouter.get(
  '/stories',
  route(async (req, res) => {
    const page = pageParams(req.query as Record<string, unknown>, 12, 48);
    const where = { status: 'PUBLISHED', ...geoWhere(req) };
    delete (where as Row).category;
    const [rows, total] = await Promise.all([
      prisma.story.findMany({ where, include: { country: true, city: true }, orderBy: { publishedAt: 'desc' }, skip: page.skip, take: page.take }),
      prisma.story.count({ where }),
    ]);
    res.json(paginated(rows.map((row) => toPublic(STORY_RESOURCE, row)), total, page));
  }),
);

publicRouter.get(
  '/stories/:slug',
  route(async (req, res) => {
    const row = await prisma.story.findFirst({ where: { slug: req.params.slug, status: 'PUBLISHED' }, include: { country: true, city: true } });
    if (!row) throw ApiError.notFound('That story is not published.');
    res.json(toPublic(STORY_RESOURCE, row));
  }),
);

publicRouter.get(
  '/deals',
  route(async (req, res) => {
    const today = new Date();
    const where: Row = {
      status: 'PUBLISHED',
      verified: true,
      AND: [{ OR: [{ validUntil: null }, { validUntil: { gte: new Date(today.getTime() - 86400000) } }] }],
      ...geoWhere(req),
    };
    delete where.category;
    const rows = await prisma.deal.findMany({ where, include: { country: true, city: true, place: { select: { slug: true, name: true } } }, orderBy: { createdAt: 'desc' }, take: 60 });
    res.json(rows.map((row) => ({ ...toPublic(DEAL_RESOURCE, row), place: row.place })));
  }),
);

publicRouter.get(
  '/polls',
  route(async (req, res) => {
    const rows = await prisma.poll.findMany({
      where: { status: { in: ['OPEN', 'CLOSED'] } },
      include: { country: true, city: true, votes: { select: { optionIndex: true, userId: true } } },
      orderBy: [{ status: 'desc' }, { createdAt: 'desc' }],
      take: 20,
    });
    res.json(
      rows.map((row) => {
        const options = parseList(row.options);
        const tally = options.map((_, index) => row.votes.filter((vote) => vote.optionIndex === index).length);
        const mine = req.auth ? row.votes.find((vote) => vote.userId === req.auth!.id)?.optionIndex ?? null : null;
        const closed = row.status === 'CLOSED' || (row.closesAt !== null && row.closesAt.getTime() < Date.now());
        const { votes: _votes, ...rest } = row;
        return { ...toPublic(POLL_RESOURCE, rest), tally, totalVotes: row.votes.length, myVote: mine, closed };
      }),
    );
  }),
);

publicRouter.get(
  '/challenges',
  route(async (_req, res) => {
    const rows = await prisma.challenge.findMany({ where: { status: 'PUBLISHED' }, include: { country: true, city: true }, orderBy: { createdAt: 'desc' }, take: 20 });
    res.json(rows.map((row) => toPublic(CHALLENGE_RESOURCE, row)));
  }),
);

/* --------------------------------- Impact --------------------------------- */

function toProject(row: Row): Row {
  const out = toPublic(IMPACT_RESOURCE, row);
  // Totals appear only once the owner has switched verified funding on for the project.
  if (row.showFunding) {
    out.funding = { goal: row.goal || null, raised: row.raised, currency: row.currency, contributors: row.contributorCount };
  }
  delete out.goal;
  return out;
}

publicRouter.get(
  '/impact',
  route(async (_req, res) => {
    const rows = await prisma.impactProject.findMany({
      where: { isDemo: false, status: { in: ['ACTIVE', 'PAUSED', 'COMPLETED', 'FUNDED'] } },
      orderBy: [{ featured: 'desc' }, { updatedAt: 'desc' }],
    });
    res.json(rows.map(toProject));
  }),
);

publicRouter.get(
  '/impact/:slug',
  route(async (req, res) => {
    const row = await prisma.impactProject.findFirst({
      where: { slug: req.params.slug, isDemo: false, status: { in: ['ACTIVE', 'PAUSED', 'COMPLETED', 'FUNDED'] } },
      include: { updates: { where: { published: true }, orderBy: { publishedAt: 'desc' } } },
    });
    if (!row) throw ApiError.notFound('That project is not published.');
    res.json({
      ...toProject(row),
      updates: row.updates.map((update) => ({ id: update.id, title: update.title, body: update.body, images: parseList(update.images), milestone: update.milestone, publishedAt: update.publishedAt })),
    });
  }),
);

/* ------------------------------ Home and search ---------------------------- */

/**
 * The homepage in one request. Weekend Radar is worked out in the launch
 * city's time zone (or the city asked for), so "this weekend" means the same
 * Friday-to-Sunday for everyone looking at that city.
 */
publicRouter.get(
  '/home',
  route(async (req, res) => {
    const settings = await getSettings();
    const citySlug = str(req.query.city);
    const city = citySlug ? await prisma.city.findFirst({ where: { slug: citySlug }, include: { country: true } }) : null;
    const zone = city?.timezone && isValidTimeZone(city.timezone) ? city.timezone : city?.country.timezone && isValidTimeZone(city.country.timezone) ? city.country.timezone : 'Africa/Dar_es_Salaam';
    const { start, end } = weekendWindow(zone);
    const now = new Date();
    const cityWhere = city ? { cityId: city.id } : {};

    const [weekendActivities, weekendEvents, weekendExperiences, activities, events, experiences, places, trips, stories, projects, catering, newest] = await Promise.all([
      prisma.activity.findMany({ where: { visibility: 'PUBLIC', status: { in: ['PUBLISHED', 'FULL'] }, startsAt: { gte: start, lte: end }, ...cityWhere }, include: GEO, orderBy: { startsAt: 'asc' }, take: 8 }),
      prisma.event.findMany({ where: { visibility: 'PUBLIC', status: { in: ['PUBLISHED', 'SOLD_OUT'] }, startsAt: { lte: end }, OR: [{ startsAt: { gte: start } }, { endsAt: { gte: start } }], ...cityWhere }, include: { ...GEO, tickets: true }, orderBy: { startsAt: 'asc' }, take: 8 }),
      prisma.experience.findMany({ where: { status: 'PUBLISHED', startsAt: { gte: start, lte: end }, ...cityWhere }, include: GEO, take: 6 }),
      prisma.activity.findMany({
        where: { visibility: 'PUBLIC', status: { in: ['PUBLISHED', 'FULL'] }, OR: [{ startsAt: null }, { startsAt: { gte: now } }, { recurrence: { not: null } }] },
        include: GEO,
        orderBy: [{ featured: 'desc' }, { startsAt: 'asc' }],
        take: 8,
      }),
      prisma.event.findMany({ where: { visibility: 'PUBLIC', status: { in: ['PUBLISHED', 'SOLD_OUT'] }, OR: [{ startsAt: { gte: now } }, { endsAt: { gte: now } }] }, include: { ...GEO, tickets: true }, orderBy: { startsAt: 'asc' }, take: 6 }),
      prisma.experience.findMany({ where: { status: 'PUBLISHED' }, include: GEO, orderBy: [{ featured: 'desc' }, { updatedAt: 'desc' }], take: 6 }),
      prisma.place.findMany({ where: { status: 'PUBLISHED' }, include: GEO, orderBy: [{ sponsored: 'desc' }, { featured: 'desc' }, { updatedAt: 'desc' }], take: 8 }),
      prisma.trip.findMany({ where: LIVE.trip, include: TRIP_PUBLIC_INCLUDE, take: 40 }),
      prisma.story.findMany({ where: { status: 'PUBLISHED' }, include: { country: true, city: true }, orderBy: { publishedAt: 'desc' }, take: 3 }),
      prisma.impactProject.findMany({ where: { isDemo: false, status: { in: ['ACTIVE', 'COMPLETED', 'FUNDED'] } }, orderBy: [{ featured: 'desc' }, { updatedAt: 'desc' }], take: 3 }),
      prisma.cateringPackage.findMany({ where: { status: 'PUBLISHED' }, orderBy: { sortOrder: 'asc' }, take: 3 }),
      Promise.all([
        prisma.activity.findMany({ where: { visibility: 'PUBLIC', status: { in: ['PUBLISHED', 'FULL'] }, publishedAt: { not: null } }, orderBy: { publishedAt: 'desc' }, take: 4, select: { title: true, slug: true, publishedAt: true, coverImage: true } }),
        prisma.place.findMany({ where: { status: 'PUBLISHED', publishedAt: { not: null } }, orderBy: { publishedAt: 'desc' }, take: 4, select: { name: true, slug: true, publishedAt: true, coverImage: true } }),
        prisma.event.findMany({ where: { visibility: 'PUBLIC', status: { in: ['PUBLISHED', 'SOLD_OUT'] }, publishedAt: { not: null } }, orderBy: { publishedAt: 'desc' }, take: 4, select: { title: true, slug: true, publishedAt: true, poster: true } }),
        prisma.experience.findMany({ where: { status: 'PUBLISHED', publishedAt: { not: null } }, orderBy: { publishedAt: 'desc' }, take: 4, select: { title: true, slug: true, publishedAt: true, coverImage: true } }),
      ]),
    ]);

    const allTrips = trips.map((row) => toTrip(row));
    const [newActivities, newPlaces, newEvents, newExperiences] = newest;
    const whatsNew = [
      ...newActivities.map((row) => ({ kind: 'Activity', title: row.title, href: `/activities/${row.slug}`, at: row.publishedAt, image: row.coverImage })),
      ...newPlaces.map((row) => ({ kind: 'Place', title: row.name, href: `/experiences/places/${row.slug}`, at: row.publishedAt, image: row.coverImage })),
      ...newEvents.map((row) => ({ kind: 'Event', title: row.title, href: `/events/${row.slug}`, at: row.publishedAt, image: row.poster })),
      ...newExperiences.map((row) => ({ kind: 'Experience', title: row.title, href: `/experiences/${row.slug}`, at: row.publishedAt, image: row.coverImage })),
    ]
      .sort((a, b) => new Date(b.at ?? 0).getTime() - new Date(a.at ?? 0).getTime())
      .slice(0, 6);

    res.json({
      launch: settings.launch,
      weekend: {
        zone,
        start,
        end,
        city: city ? { name: city.name, slug: city.slug } : null,
        activities: (await activitiesForPublic(weekendActivities)).map(toActivity),
        events: weekendEvents.map(toEvent),
        experiences: weekendExperiences.map((row) => toPublic(EXPERIENCE_RESOURCE, row)),
      },
      activities: (await activitiesForPublic(activities)).map(toActivity),
      events: events.map(toEvent),
      experiences: experiences.map((row) => toPublic(EXPERIENCE_RESOURCE, row)),
      places: places.map((row) => toPublic(PLACE_RESOURCE, row)),
      trips: allTrips.filter((trip) => !trip.isPast).sort((a, b) => new Date(a.nextDeparture?.startDate ?? 0).getTime() - new Date(b.nextDeparture?.startDate ?? 0).getTime()),
      pastTrips: allTrips.filter((trip) => trip.isPast).slice(0, 4),
      stories: stories.map((row) => toPublic(STORY_RESOURCE, row)),
      impact: projects.map(toProject),
      catering: catering.map((row) => toPublic(CATERING_RESOURCE, row)),
      whatsNew,
    });
  }),
);

/* --------------------------------- Search --------------------------------- */

/** Words people type, mapped to the category names they mean. */
const CATEGORY_WORDS: Record<string, string[]> = {
  hotel: ['Hotels', 'Resorts', 'Lodges', 'Guesthouses', 'Villas', 'Apartments', 'Holiday homes'],
  stay: ['Hotels', 'Resorts', 'Lodges', 'Guesthouses', 'Villas', 'Apartments', 'Holiday homes'],
  accommodation: ['Hotels', 'Resorts', 'Lodges', 'Guesthouses', 'Villas', 'Apartments', 'Holiday homes'],
  restaurant: ['Restaurants', 'Cafés', 'Food outlets'],
  food: ['Restaurants', 'Cafés', 'Food outlets', 'Catering'],
  cafe: ['Cafés'],
  beach: ['Beaches', 'Beach clubs'],
  venue: ['Wedding venues', 'Conference halls', 'Party venues', 'Gardens', 'Rooftops', 'Private event spaces', 'Entertainment venues'],
  attraction: ['Attractions', 'Cultural sites', 'Nature destinations', 'Places worth visiting', 'Recreation centres'],
  museum: ['Cultural sites', 'Attractions'],
  safari: ['Safaris'],
};

const stem = (word: string) => word.toLowerCase().replace(/(ies)$/, 'y').replace(/(es|s)$/, '');

/** "restaurants in Arusha" → keyword "restaurants", place "Arusha". */
async function parseQuery(raw: string) {
  let keyword = raw.trim();
  let city: { id: string; name: string } | null = null;
  let country: { id: string; name: string } | null = null;
  const match = /^(.*?)\s+(?:in|near|at)\s+(.+)$/i.exec(keyword);
  const tryPlace = async (text: string) => {
    const c = await prisma.city.findFirst({ where: { status: 'PUBLISHED', name: textContains(text) }, orderBy: { featured: 'desc' } });
    if (c) return { city: { id: c.id, name: c.name }, country: null };
    const k = await prisma.country.findFirst({ where: { status: 'PUBLISHED', name: textContains(text) } });
    return k ? { city: null, country: { id: k.id, name: k.name } } : null;
  };
  if (match) {
    const place = await tryPlace(match[2]!.trim());
    if (place) {
      keyword = match[1]!.trim();
      city = place.city;
      country = place.country;
    }
  }
  const words = keyword.split(/\s+/).filter(Boolean).map(stem);
  const categoryNames = [...new Set(words.flatMap((word) => CATEGORY_WORDS[word] ?? []))];
  // When the keyword was only a category word, search by category rather than by text.
  const textual = words.some((word) => !CATEGORY_WORDS[word]) ? keyword : '';
  return { keyword, textual, categoryNames, city, country };
}

publicRouter.get(
  '/search',
  route(async (req, res) => {
    const q = str(req.query.q) ?? '';
    const type = str(req.query.type);
    const parsed = q.length >= 2 ? await parseQuery(q) : { keyword: '', textual: '', categoryNames: [] as string[], city: null, country: null };
    const countryParam = str(req.query.country);
    const cityParam = str(req.query.city);
    const fromParam = str(req.query.from);
    const toParam = str(req.query.to);
    if (!q && !countryParam && !cityParam && !type) return res.json({ q, results: [], interpreted: null });

    const loc: Row = {};
    if (parsed.city) loc.cityId = parsed.city.id;
    else if (parsed.country) loc.countryId = parsed.country.id;
    if (countryParam) loc.country = { OR: [{ code: countryParam.toUpperCase() }, { slug: countryParam.toLowerCase() }] };
    if (cityParam) loc.city = { slug: cityParam.toLowerCase() };
    // Picked days are East Africa days, as in dateRange above.
    const dateRangeWhere = (field: string): Row => {
      const r: Row = {};
      if (fromParam && /^\d{4}-\d{2}-\d{2}/.test(fromParam)) r.gte = eatDayStart(fromParam.slice(0, 10));
      if (toParam && /^\d{4}-\d{2}-\d{2}/.test(toParam)) r.lte = eatDayEnd(toParam.slice(0, 10));
      return Object.keys(r).length ? { [field]: r } : {};
    };
    const text = (fields: string[], categoryField = true): Row => {
      const or: Row[] = [];
      if (parsed.textual) or.push(...fields.map((field) => ({ [field]: textContains(parsed.textual) })), ...(categoryField ? [{ category: { name: textContains(parsed.textual) } }] : []));
      if (parsed.categoryNames.length && categoryField) or.push({ category: { name: { in: parsed.categoryNames } } });
      return or.length ? { OR: or } : {};
    };
    const want = (kind: string) => !type || type === kind;
    const take = 12;
    const now = new Date();
    const [activities, places, experiences, events, trips, tournaments, communities, cities, countries] = await Promise.all([
      want('activity') ? prisma.activity.findMany({ where: { AND: [{ visibility: 'PUBLIC' }, { status: { in: ACTIVITY_PUBLIC_STATUSES } }, loc, text(['title', 'summary', 'platformName']), dateRangeWhere('startsAt')] }, include: GEO, take }) : [],
      want('place') ? prisma.place.findMany({ where: { AND: [{ status: 'PUBLISHED' }, loc, text(['name', 'summary', 'area'])] }, include: GEO, take }) : [],
      want('experience') ? prisma.experience.findMany({ where: { AND: [{ status: 'PUBLISHED' }, loc, text(['title', 'summary'])] }, include: GEO, take }) : [],
      want('event') ? prisma.event.findMany({ where: { AND: [{ visibility: 'PUBLIC' }, { status: { in: EVENT_PUBLIC_STATUSES } }, loc, text(['title', 'summary', 'venue']), dateRangeWhere('startsAt')] }, include: GEO, take }) : [],
      want('trip')
        ? prisma.trip.findMany({
            where: {
              AND: [
                LIVE.trip,
                loc,
                parsed.textual || parsed.categoryNames.includes('Safaris')
                  ? { OR: [...(parsed.textual ? [{ title: textContains(parsed.textual) }, { summary: textContains(parsed.textual) }, { destinationLabel: textContains(parsed.textual) }] : []), ...(parsed.categoryNames.includes('Safaris') ? [{ type: 'SAFARI' }, { title: textContains('safari') }, { summary: textContains('safari') }] : [])] }
                  : {},
              ],
            },
            include: { country: true, city: true, departures: true },
            take,
          })
        : [],
      want('tournament') ? prisma.tournament.findMany({ where: { AND: [{ status: { in: ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'IN_PROGRESS', 'COMPLETED'] } }, loc, parsed.textual ? { OR: [{ title: textContains(parsed.textual) }, { game: { name: textContains(parsed.textual) } }] } : {}, dateRangeWhere('startsAt')] }, include: { game: true, country: true, city: true }, take }) : [],
      want('community') ? prisma.community.findMany({ where: { AND: [{ status: 'PUBLISHED' }, loc, parsed.textual ? { OR: [{ name: textContains(parsed.textual) }, { summary: textContains(parsed.textual) }] } : {}] }, include: { country: true, city: true }, take }) : [],
      !type && parsed.textual ? prisma.city.findMany({ where: { status: 'PUBLISHED', name: textContains(parsed.textual) }, include: { country: true }, take: 6 }) : [],
      !type && parsed.textual ? prisma.country.findMany({ where: { status: 'PUBLISHED', name: textContains(parsed.textual) }, take: 4 }) : [],
    ]);
    const place = (row: Row) => [row.city?.name, row.country?.name].filter(Boolean).join(', ');
    const upcomingTrip = (row: Row) => (row.departures ?? []).some((d: Row) => new Date(d.endDate).getTime() >= now.getTime());
    res.json({
      q,
      interpreted: q ? { keyword: parsed.keyword, categories: parsed.categoryNames, city: parsed.city?.name ?? null, country: parsed.country?.name ?? null } : null,
      results: [
        ...trips.map((row) => ({ kind: 'Trip', type: 'trip', title: row.title, href: `/travel/${row.slug}`, where: row.destinationLabel ?? place(row), image: row.heroImage, past: !upcomingTrip(row) })),
        ...activities.map((row) => ({ kind: 'Activity', type: 'activity', title: row.title, href: `/activities/${row.slug}`, where: place(row), image: row.coverImage, startsAt: row.startsAt, isDemo: row.isDemo })),
        ...tournaments.map((row) => ({ kind: 'Gaming', type: 'tournament', title: row.title, href: `/experiences/gaming/${row.slug}`, where: row.game?.name ?? '', image: row.coverImage, startsAt: row.startsAt, isDemo: row.isDemo })),
        ...events.map((row) => ({ kind: 'Event', type: 'event', title: row.title, href: `/events/${row.slug}`, where: place(row), image: row.poster, startsAt: row.startsAt, isDemo: row.isDemo })),
        ...experiences.map((row) => ({ kind: 'Experience', type: 'experience', title: row.title, href: `/experiences/${row.slug}`, where: place(row), image: row.coverImage, isDemo: row.isDemo })),
        ...places.map((row) => ({ kind: row.category?.name ?? 'Place', type: 'place', title: row.name, href: `/experiences/places/${row.slug}`, where: place(row), image: row.coverImage, isDemo: row.isDemo })),
        ...communities.map((row) => ({ kind: 'Community', type: 'community', title: row.name, href: `/experiences/communities/${row.slug}`, where: place(row), image: row.coverImage, isDemo: row.isDemo })),
        ...cities.map((row) => ({ kind: 'City', type: 'city', title: row.name, href: `/destinations/${row.country.slug}/${row.slug}`, where: row.country.name, image: row.heroImage })),
        ...countries.map((row) => ({ kind: 'Country', type: 'country', title: row.name, href: `/destinations/${row.slug}`, where: row.region ?? '', image: row.heroImage })),
      ],
    });
  }),
);

/** Quick suggestions as someone types: titles, places and categories. */
publicRouter.get(
  '/suggest',
  route(async (req, res) => {
    const q = str(req.query.q);
    if (!q || q.length < 2) return res.json({ items: [] });
    const take = 4;
    const [trips, activities, places, tournaments, cities, categories, games] = await Promise.all([
      prisma.trip.findMany({ where: { ...LIVE.trip, title: textContains(q) }, select: { title: true, slug: true }, take }),
      prisma.activity.findMany({ where: { visibility: 'PUBLIC', status: { in: ['PUBLISHED', 'FULL'] }, title: textContains(q) }, select: { title: true, slug: true }, take }),
      prisma.place.findMany({ where: { status: 'PUBLISHED', name: textContains(q) }, select: { name: true, slug: true }, take }),
      prisma.tournament.findMany({ where: { status: { in: TOURNAMENT_SEARCH_STATUSES }, OR: [{ title: textContains(q) }, { game: { name: textContains(q) } }] }, select: { title: true, slug: true }, take }),
      prisma.city.findMany({ where: { status: 'PUBLISHED', name: textContains(q) }, include: { country: true }, take }),
      prisma.category.findMany({ where: { status: 'PUBLISHED', kind: { in: ['PLACE', 'ACTIVITY'] }, name: textContains(q) }, select: { name: true }, take }),
      prisma.category.findMany({ where: { status: 'PUBLISHED', kind: 'GAME', name: textContains(q) }, select: { name: true, slug: true }, take: 3 }),
    ]);
    res.json({
      items: [
        ...trips.map((row) => ({ label: row.title, kind: 'Trip', href: `/travel/${row.slug}` })),
        ...games.map((row) => ({ label: `${row.name} tournaments`, kind: 'Gaming', href: `/experiences/gaming?game=${row.slug}` })),
        ...tournaments.map((row) => ({ label: row.title, kind: 'Gaming', href: `/experiences/gaming/${row.slug}` })),
        ...activities.map((row) => ({ label: row.title, kind: 'Activity', href: `/activities/${row.slug}` })),
        ...places.map((row) => ({ label: row.name, kind: 'Place', href: `/experiences/places/${row.slug}` })),
        ...categories.map((row) => ({ label: row.name, kind: 'Search', href: `/search?q=${encodeURIComponent(row.name)}` })),
        ...cities.map((row) => ({ label: `${row.name}, ${row.country.name}`, kind: 'City', href: `/destinations/${row.country.slug}/${row.slug}` })),
      ].slice(0, 10),
    });
  }),
);
