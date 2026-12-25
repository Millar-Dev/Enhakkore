import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { CATEGORY_TOPICS, EXPERIENCE_CATEGORIES, EXPERIENCE_CATEGORY_KEYS, ONBOARDING_INTERESTS, TZ_COURSE_SECTORS, TZ_INSTITUTIONS, ageFrom, isEntertainmentKey, slugify, shortenText } from '@enhakkore/shared';
import { env } from '../env';
import { ApiError, route } from '../lib/http';
import { shortCode } from '../lib/ids';
import { prisma } from '../lib/prisma';
import { retryOnConflict } from '../lib/txConflict';
import { alertNewReport, fileReport, ALREADY_REPORTED } from '../services/reports';
import { textContains } from '../lib/search';
import { requireAuth, type AuthUser } from '../middleware/auth';
import { recordActivity } from '../services/activity';
import { audit } from '../services/audit';
import { notify, notifyMany, notifyStaff } from '../services/notifications';
import { recordEngagement } from '../services/popularity';
import { addToChat } from './groups';
import { cannotPublish, holdPost, registerHeldPublisher, screenPost, sendHeld } from '../services/contentScreening';
import { locationShown } from '../services/social';
import { TEAM_SPORTS, paidSportsDbKey, runWorldClubsOnce, setWorldClubSports, worldClubsState } from '../services/worldClubs';
import { ownerAccount } from '../services/owner';
import { imageCheckAvailable } from '../services/safety';
import { defaultsState, runDefaultCommunitiesOnce, DEFAULTS_KEY } from '../services/defaultCommunities';
import { runGlobalCommunitiesOnce } from '../services/globalCommunities';
import { writeJsonSetting } from '../lib/json';
import { participantFilter, participantWhere } from '../services/participantPrivacy';
import { OWNER_ALIAS, ensureOwnerEverywhere, hiddenOwnerIds, listedHostName, ownerHiddenFrom, ownerVisible, ownersHiddenFrom, setOwnerVisible } from '../services/ownerPresence';
import { activitiesForPublic } from '../services/deletedAccounts';
import { ANONYMOUS_AUTHOR, communityAuthorShown } from './groupChats';
import { PREDICTIONS_COMMUNITY_KEY, predictionsChatSettings, predictionsCommunity } from '../services/predictions';
import { COUNTRIES, DEFAULT_COMMUNITIES } from '@enhakkore/shared';
import { ageGroup, appearsTo, appearsToWhere, assertSpaceAdmits, communityIsMixedAge, communitySpaceHost, discoverableWhere, discoveryGroupOf, mayPrivatelyInteract, rosterFilter, rosterWhere, spaceAdmits, viewerGroup } from '../services/ageSafety';
import { settleCommunityViewer, spaceRecord, gapHiddenWhere } from '../services/spaceAge';
import { activeRoleIn, canJoin, ensureParentAccess, isBarred, isRemoved, leaveCommunity, removeMember, saveJoin } from '../services/communityMembership';

/**
 * Experiences, restructured: six categories, one shared discovery engine,
 * communities with groups inside them, Teams & Clubs, and member-published
 * Social & Nightlife experiences with RSVP.
 *
 * Every list reads the same records (activities, events, gatherings,
 * communities); Featured / Recommended / Upcoming / Popular are only
 * different orderings and filters of them. Counts are real (approved
 * participants, confirmed registrations, Going answers, active members).
 */
export const xpPublic = Router();
export const xpMember = Router();
export const xpAdmin = Router();
xpMember.use(requireAuth);
xpAdmin.use(requireAuth);

const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: env.isProduction ? 40 : 5000, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Too many requests from here. Please try again a little later.' } } });
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const isStaff = (auth: AuthUser | undefined, scope = 'communities') => !!auth && (auth.permissions.includes('*') || auth.permissions.includes(`${scope}.*`) || auth.permissions.includes(`${scope}.edit`));

/** Staff for this community: community staff, or the predictions team inside the Predictions Community and its groups. */
async function staffIn(auth: AuthUser | undefined, c: { id: string; parentId?: string | null }) {
  if (isStaff(auth)) return true;
  if (!isStaff(auth, 'predictions') || auth?.scope === 'OWN') return false;
  const p = await predictionsCommunity(false);
  return !!p && (c.id === p.id || c.parentId === p.id);
}
const SECTION = z.enum(EXPERIENCE_CATEGORY_KEYS as [string, ...string[]]);
const ACTIVE_ACTIVITY = ['PUBLISHED', 'FULL', 'PAUSED'];
const PHOTO_URL = z.string().trim().max(600).refine((v) => /^(https?:\/\/|\/)/.test(v), 'Use an uploaded photo.');

/* ------------------------------------------------------------------ */
/* Shared cards                                                        */
/* ------------------------------------------------------------------ */

export interface Card {
  type: 'ACTIVITY' | 'EVENT' | 'GATHERING' | 'COMMUNITY';
  id: string;
  slug: string;
  title: string;
  href: string;
  image: string | null;
  startsAt: string | null;
  where: string | null;
  category: string | null;
  categorySlug: string | null;
  section: string | null;
  /** Real counts only: approved participants, confirmed registrations, Going answers or active members. */
  count: number;
  countLabel: string;
  capacity: number | null;
  featured: boolean;
  host?: string | null;
  country?: string | null;
}

type Cat = { name: string; slug: string; experienceSection: string | null } | null;
const placeOf = (r: { city?: { name: string } | null; country?: { name: string } | null; area?: string | null }) => [r.area, r.city?.name, r.country?.name].filter(Boolean).slice(0, 2).join(', ') || null;
const photos = (raw: string) => { try { const v = JSON.parse(raw); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 3) : []; } catch { return []; } };

function countryWhere(code?: string) {
  return code ? { country: { code: code.toUpperCase() } } : {};
}

interface DiscoverOptions { section?: string; categorySlug?: string; country?: string; q?: string; viewer?: AuthUser; limit?: number }

/** Upcoming public activities, events and Social & Nightlife experiences, as cards. */
async function upcomingRecords(o: DiscoverOptions) {
  const now = new Date();
  const cat = { ...(o.section ? { experienceSection: o.section } : {}), ...(o.categorySlug ? { slug: o.categorySlug } : {}) };
  const hasCat = Object.keys(cat).length > 0;
  const q = o.q;
  const [activities, events, gatherings] = await Promise.all([
    o.section === 'EVENTS' || o.section === 'NIGHTLIFE'
      ? []
      : prisma.activity.findMany({
          where: { visibility: 'PUBLIC', status: { in: ACTIVE_ACTIVITY }, isDemo: false, OR: [{ startsAt: { gte: now } }, { scheduleType: { in: ['RECURRING', 'ONGOING'] } }], ...(hasCat ? { category: cat } : {}), ...countryWhere(o.country), ...(q ? { title: textContains(q) } : {}) },
          include: { category: true, city: true, country: true, community: { select: { name: true } }, _count: { select: { participants: { where: { status: 'APPROVED' } } } } },
          orderBy: { startsAt: 'asc' },
          take: 60,
        }),
    o.section && o.section !== 'EVENTS' && o.section !== 'ENTERTAINMENT' && o.section !== 'ARTS'
      ? []
      : prisma.event.findMany({
          where: { visibility: 'PUBLIC', status: { in: ['PUBLISHED', 'SOLD_OUT'] }, isDemo: false, startsAt: { gte: now }, ...(hasCat ? { category: cat } : {}), ...countryWhere(o.country), ...(q ? { title: textContains(q) } : {}) },
          include: { category: true, city: true, country: true, _count: { select: { registrations: { where: { status: 'CONFIRMED' } } } } },
          orderBy: { startsAt: 'asc' },
          take: 60,
        }),
    o.section && o.section !== 'NIGHTLIFE'
      ? []
      : prisma.gathering.findMany({
          where: { status: 'PUBLISHED', visibility: 'PUBLIC', startsAt: { gte: new Date(now.getTime() - 6 * 3600_000) }, ...countryWhere(o.country), ...(o.categorySlug ? { categoryId: (await prisma.category.findFirst({ where: { slug: o.categorySlug }, select: { id: true } }))?.id ?? '-' } : {}), ...(q ? { title: textContains(q) } : {}) },
          include: { city: true, country: true, host: { select: { name: true, username: true, dateOfBirth: true } }, _count: { select: { rsvps: { where: { status: 'GOING' } } } } },
          orderBy: { startsAt: 'asc' },
          take: 60,
        }),
  ]);
  // Age safety: an experience hosted by an under-16 is listed only to under-16s, and a host of the
  // other age category is never named on a card (signed-out visitors count as not under 16).
  const viewer = await viewerGroup(o.viewer?.id);
  const hostVisible = (g: { hostId: string; host: { dateOfBirth: Date | null } }) => g.hostId === o.viewer?.id || appearsTo(viewer, g.host.dateOfBirth);
  // An invisible website owner hosts as "Enhakkore".
  await hiddenOwnerIds();
  const hiddenOwners = await ownersHiddenFrom(o.viewer);
  const listedGatherings = gatherings.filter((g) => hostVisible(g) || ageGroup(g.host.dateOfBirth) !== 'UNDER16');
  const cats = new Map((await prisma.category.findMany({ where: { id: { in: listedGatherings.map((g) => g.categoryId).filter((x): x is string => !!x) } }, select: { id: true, name: true, slug: true, experienceSection: true } })).map((c) => [c.id, c]));
  const cards: Card[] = [
    ...(await activitiesForPublic(activities)).map((a) => ({ type: 'ACTIVITY' as const, id: a.id, slug: a.slug, title: a.title, href: `/activities/${a.slug}`, image: a.coverImage, startsAt: a.startsAt?.toISOString() ?? null, where: a.meetingPoint ? `${a.meetingPoint}${a.city ? `, ${a.city.name}` : ''}` : placeOf(a), category: (a.category as Cat)?.name ?? null, categorySlug: (a.category as Cat)?.slug ?? null, section: (a.category as Cat)?.experienceSection ?? null, count: a._count.participants, countLabel: 'joined', capacity: a.capacity, featured: a.featured, host: a.community?.name ?? listedHostName(a.organiserUserId, a.organiserName), city: a.city?.name ?? null, country: a.country?.name ?? null })),
    ...events.map((e) => ({ type: 'EVENT' as const, id: e.id, slug: e.slug, title: e.title, href: `/events/${e.slug}`, image: e.poster, startsAt: e.startsAt.toISOString(), where: e.venue ? `${e.venue}${e.city ? `, ${e.city.name}` : ''}` : placeOf(e), category: (e.category as Cat)?.name ?? null, categorySlug: (e.category as Cat)?.slug ?? null, section: (e.category as Cat)?.experienceSection ?? 'EVENTS', count: e._count.registrations, countLabel: 'registered', capacity: e.capacity, featured: e.featured, host: listedHostName(e.createdById, e.hostName), city: e.city?.name ?? null, country: e.country?.name ?? null })),
    ...listedGatherings.map((g) => {
      const c = g.categoryId ? cats.get(g.categoryId) : null;
      const list = photos(g.photos);
      return { type: 'GATHERING' as const, id: g.id, slug: g.slug, title: g.title, href: `/experiences/nightlife/${g.slug}`, image: list[g.coverIndex] ?? list[0] ?? null, startsAt: g.startsAt.toISOString(), where: placeOf(g), category: c?.name ?? null, categorySlug: c?.slug ?? null, section: 'NIGHTLIFE', count: g._count.rsvps, countLabel: 'going', capacity: g.capacity, featured: g.featured, host: hostVisible(g) ? hiddenOwners.includes(g.hostId) ? OWNER_ALIAS.name : (g.host.username ? `@${g.host.username}` : g.host.name.split(' ')[0]) : null, city: g.city?.name ?? null, country: g.country?.name ?? null };
    }),
  ];
  cards.sort((a, b) => (a.startsAt ?? '9').localeCompare(b.startsAt ?? '9'));
  return cards;
}

/** What a member told us they like, plus where they live: used only to order, never to invent. */
async function tasteOf(viewer?: AuthUser) {
  if (!viewer) return null;
  const me = await prisma.user.findUnique({ where: { id: viewer.id }, select: { interests: true, activityPrefs: true, city: true, country: true } });
  const list = (raw: string | null | undefined) => { try { const v = JSON.parse(raw ?? '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };
  const words = [...list(me?.interests), ...list(me?.activityPrefs)].map((w) => w.toLowerCase()).filter((w) => w.length > 2);
  return { words, city: me?.city?.toLowerCase() ?? '', country: me?.country?.toLowerCase() ?? '' };
}
/**
 * How close something is to where a member said they live (the country and city
 * on their account): 3 = their city or region, 2 = their country, 1 = open to
 * everyone worldwide, 0 = elsewhere. Used across Experiences to list what is
 * near a member first. It only orders; nothing is hidden or invented.
 */
export function nearScore(item: { city?: string | null; region?: string | null; country?: string | null; where?: string | null; scope?: string | null }, place: { city: string; country: string } | null | undefined) {
  if (!place || (!place.city && !place.country)) return 0;
  const low = (v?: string | null) => (v ?? '').toLowerCase();
  if (place.city && (low(item.city) === place.city || low(item.region) === place.city || low(item.where).includes(place.city))) return 3;
  if (place.country && (low(item.country) === place.country || low(item.where).includes(place.country))) return 2;
  if (item.scope === 'GLOBAL') return 1;
  return 0;
}
/** Where to centre lists: the member's account, or for visitors the country they picked. */
export async function listPlace(viewer: AuthUser | undefined, countryCode?: string) {
  const taste = await tasteOf(viewer);
  if (taste && (taste.city || taste.country)) return { city: taste.city, country: taste.country };
  if (countryCode) {
    const c = await prisma.country.findUnique({ where: { code: countryCode.toUpperCase() }, select: { name: true } });
    if (c) return { city: '', country: c.name.toLowerCase() };
  }
  return null;
}

function matches(card: Card, taste: NonNullable<Awaited<ReturnType<typeof tasteOf>>>) {
  const text = `${card.title} ${card.category ?? ''} ${card.section ?? ''}`.toLowerCase();
  const interest = taste.words.some((w) => text.includes(w) || (card.category ?? '#').toLowerCase().includes(w));
  const near = !!taste.city && (card.where ?? '').toLowerCase().includes(taste.city);
  return (interest ? 2 : 0) + (near ? 1 : 0);
}

/** Featured, Recommended, Upcoming and Popular from the same records. */
export async function discover(o: DiscoverOptions) {
  const cards = await upcomingRecords(o);
  const limit = o.limit ?? 12;
  const taste = await tasteOf(o.viewer);
  const recommended = taste ? cards.map((c) => ({ c, s: matches(c, taste) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.c).slice(0, limit) : [];
  return {
    featured: cards.filter((c) => c.featured).slice(0, limit),
    recommended,
    // Upcoming: near the member first (their city, then their country), then what matches their interests, then the soonest.
    upcoming: taste ? [...cards].map((c, i) => ({ c, i, n: nearScore(c, taste), s: matches(c, taste) > 1 ? 1 : 0 })).sort((a, b) => b.n - a.n || b.s - a.s || a.i - b.i).map((x) => x.c).slice(0, limit) : cards.slice(0, limit),
    // Popular: real participation only (nothing with zero shows up as "popular").
    popular: cards.filter((c) => c.count > 0).sort((a, b) => b.count - a.count).slice(0, limit),
    total: cards.length,
  };
}

/* ------------------------------------------------------------------ */
/* Communities                                                         */
/* ------------------------------------------------------------------ */

const COMMUNITY_SELECT = { id: true, slug: true, name: true, summary: true, coverImage: true, logoUrl: true, kind: true, scope: true, region: true, official: true, featured: true, chatEnabled: true, accessType: true, parentId: true, defaultKey: true, clubId: true, status: true, institution: true, course: true, category: { select: { name: true, slug: true, experienceSection: true } }, country: { select: { name: true, code: true } }, city: { select: { name: true } }, _count: { select: { members: { where: { status: 'ACTIVE' } }, groups: { where: { status: 'PUBLISHED' } } } } } as const;
type CommunityRow = Awaited<ReturnType<typeof prisma.community.findFirst<{ select: typeof COMMUNITY_SELECT }>>>;
function communityCard(c: NonNullable<CommunityRow>, parentCover?: string | null) {
  return {
    id: c.id, slug: c.slug, name: c.name, summary: c.summary, image: c.coverImage ?? parentCover ?? null, logo: c.logoUrl ?? null, kind: c.kind, scope: c.scope, region: c.region, official: c.official, featured: c.featured, chatEnabled: c.chatEnabled,
    category: c.category?.name ?? null, categorySlug: c.category?.slug ?? null, section: c.category?.experienceSection ?? null,
    country: c.country?.name ?? null, countryCode: c.country?.code ?? null, city: c.city?.name ?? null,
    members: c._count.members, groups: c._count.groups, href: `/experiences/communities/${c.slug}`, accessType: c.accessType, institution: c.institution, course: c.course,
  };
}

/** Main communities of a category (country is the main filter, never the city). */
xpPublic.get(
  '/xp/communities',
  route(async (req, res) => {
    const section = str(req.query.section);
    const category = str(req.query.category);
    const q = str(req.query.q);
    const where = {
        kind: 'COMMUNITY', parentId: null, status: { in: ['PUBLISHED', 'RESTRICTED'] }, isDemo: false,
        // Entertainment lists games only when a game is chosen: the Gaming Hub has its own communities.
        ...(section || category ? { category: { ...(section ? { experienceSection: section } : {}), ...(category ? { slug: category } : section === 'ENTERTAINMENT' ? { kind: { not: 'GAME' } } : {}) } } : {}),
        // A country shows its own communities, worldwide topic communities, and the
        // worldwide fan communities of that country's clubs (not every club in the world).
        ...(str(req.query.country) && str(req.query.club) !== 'all' ? { OR: [{ country: { code: str(req.query.country)!.toUpperCase() } }, { scope: 'GLOBAL', clubId: null }, { scope: 'GLOBAL', club: { country: { code: str(req.query.country)!.toUpperCase() } } }] } : {}),
        ...(q ? { name: textContains(q) } : {}),
        // club=all: the one worldwide community of every club (no country communities).
        ...(str(req.query.club) === 'all' ? { clubId: { not: null }, scope: 'GLOBAL' } : str(req.query.club) ? { club: { OR: [{ id: str(req.query.club) }, { slug: str(req.query.club) }] } } : {}),
      } satisfies Prisma.CommunityWhereInput;
    const orderBy: Prisma.CommunityOrderByWithRelationInput[] = str(req.query.club) === 'all' ? [{ club: { topRank: { sort: 'asc', nulls: 'last' } } }, { name: 'asc' }] : [{ featured: 'desc' }, { clubId: { sort: 'asc', nulls: 'first' } }, { official: 'desc' }, { name: 'asc' }];
    const skip = str(req.query.page) ? (Math.max(1, Number(req.query.page)) - 1) * Math.min(60, Number(req.query.pageSize) || 24) : 0;
    // Paged for the continuous directory (?page=); the older callers get the first 120.
    const take = str(req.query.page) ? Math.min(60, Number(req.query.pageSize) || 24) + 1 : 120;
    // Near the member first: their city or region, then their country, then worldwide communities.
    const place = str(req.query.club) === 'all' ? null : await listPlace(req.auth, str(req.query.country));
    let rows;
    if (place) {
      const light = await prisma.community.findMany({ where, orderBy, select: { id: true, scope: true, region: true, country: { select: { name: true } }, city: { select: { name: true } } }, take: 3000 });
      const ids = light.map((r, i) => ({ id: r.id, i, n: nearScore({ scope: r.scope, region: r.region, country: r.country?.name, city: r.city?.name }, place) })).sort((a, b) => b.n - a.n || a.i - b.i).slice(skip, skip + take).map((r) => r.id);
      const full = await prisma.community.findMany({ where: { id: { in: ids } }, select: COMMUNITY_SELECT });
      rows = ids.map((id) => full.find((r) => r.id === id)!).filter(Boolean);
    } else {
      rows = await prisma.community.findMany({ where, select: COMMUNITY_SELECT, orderBy, skip, take });
    }
    const paged = !!str(req.query.page);
    const pageSize = Math.min(60, Number(req.query.pageSize) || 24);
    const hasMore = paged && rows.length > pageSize;
    if (hasMore) rows.pop();
    const items = rows.map((r) => communityCard(r));
    const taste = await tasteOf(req.auth);
    const recommended = taste ? items.filter((c) => taste.words.some((w) => `${c.name} ${c.category ?? ''}`.toLowerCase().includes(w)) || (!!taste.country && (c.country ?? '').toLowerCase() === taste.country)).slice(0, 12) : [];
    res.json({
      items,
      hasMore,
      featured: items.filter((c) => c.featured).slice(0, 12),
      recommended,
      popular: [...items].filter((c) => c.members > 0).sort((a, b) => b.members - a.members).slice(0, 12),
    });
  }),
);

/**
 * One category's own page (Movies & Cinema, Anime & Manga…): its subcategories
 * as chips, and only its own communities and groups, near the member first.
 * A chip lists the groups and communities whose name or description matches it.
 */
xpPublic.get(
  '/xp/categories/:slug/browse',
  route(async (req, res) => {
    const cat = await prisma.category.findFirst({ where: { slug: req.params.slug, experienceSection: { not: null }, status: 'PUBLISHED' }, select: { id: true, name: true, slug: true, kind: true, experienceSection: true } });
    if (!cat) throw ApiError.notFound('That category does not exist.');
    // Esports and games live in the Gaming Hub.
    if (cat.kind === 'GAME' || /esport/i.test(cat.name)) return void res.json({ redirect: '/experiences/gaming' });
    const topics = CATEGORY_TOPICS[cat.name] ?? [];
    const topic = topics.find((t) => slugify(t.label) === str(req.query.topic));
    const q = str(req.query.q)?.toLowerCase();
    const live = { status: { in: ['PUBLISHED', 'RESTRICTED'] }, isDemo: false };
    const select = { ...COMMUNITY_SELECT, parent: { select: { name: true, coverImage: true, country: { select: { name: true } } } } } as const;
    const top = await prisma.community.findMany({ where: { ...live, kind: 'COMMUNITY', parentId: null, categoryId: cat.id }, select, orderBy: [{ featured: 'desc' }, { official: 'desc' }, { name: 'asc' }], take: 2000 });
    const groups = top.length ? await prisma.community.findMany({ where: { ...live, kind: 'GROUP', parentId: { in: top.map((t) => t.id) } }, select, take: 4000 }) : [];
    const text = (c: (typeof top)[number]) => `${c.name} ${c.summary ?? ''}`.toLowerCase();
    const hits = (c: (typeof top)[number], words: string[]) => words.some((w) => text(c).includes(w));
    const all = [...top, ...groups];
    let chosen = topic ? all.filter((c) => hits(c, topic.match)) : q ? all : top;
    if (q) chosen = chosen.filter((c) => `${text(c)} ${c.region ?? ''} ${c.parent?.name ?? ''}`.toLowerCase().includes(q));
    const place = await listPlace(req.auth, str(req.query.country));
    const card = (c: (typeof top)[number]) => ({ ...communityCard(c, c.parent?.coverImage), parent: c.parent?.name ?? null, country: c.country?.name ?? c.parent?.country?.name ?? null });
    const sorted = chosen.map((c, i) => ({ c: card(c), i })).map((x) => ({ ...x, n: nearScore(x.c, place) })).sort((a, b) => b.n - a.n || b.c.members - a.c.members || a.i - b.i).map((x) => x.c);
    const pageSize = Math.min(60, Number(req.query.pageSize) || 24);
    const page = Math.max(1, Number(req.query.page) || 1);
    const items = sorted.slice((page - 1) * pageSize, page * pageSize);
    // Upcoming activities and events of this category, near the member first.
    const rows = page === 1 ? await discover({ categorySlug: cat.slug, q: str(req.query.q), viewer: req.auth, limit: 60 }) : null;
    const activities = rows ? rows.upcoming.filter((a) => !topic || topic.match.some((w) => a.title.toLowerCase().includes(w))).slice(0, 12) : [];
    res.json({
      category: { name: cat.name, slug: cat.slug, section: cat.experienceSection },
      topics: topics.map((t) => ({ label: t.label, slug: slugify(t.label), count: all.filter((c) => hits(c, t.match)).length })),
      topic: topic ? slugify(topic.label) : null,
      near: place ? { city: place.city || null, country: place.country || null } : null,
      items,
      hasMore: sorted.length > page * pageSize,
      total: sorted.length,
      activities,
    });
  }),
);

/**
 * Tanzanian course communities for college students, by sector, with the
 * list of colleges students choose from when they create their group.
 */
xpPublic.get(
  '/xp/courses',
  route(async (req, res) => {
    const q = str(req.query.q);
    const rows = await prisma.community.findMany({
      where: { kind: 'COMMUNITY', parentId: null, defaultKey: { startsWith: 'COURSE:' }, status: { in: ['PUBLISHED', 'RESTRICTED'] }, ...(q ? { OR: [{ name: textContains(q) }, { course: textContains(q) }, { subject: textContains(q) }] } : {}) },
      select: { ...COMMUNITY_SELECT, subject: true },
      orderBy: [{ name: 'asc' }],
      take: 300,
    });
    const bySector = new Map<string, ReturnType<typeof communityCard>[]>();
    for (const r of rows) bySector.set(r.subject ?? 'Other', [...(bySector.get(r.subject ?? 'Other') ?? []), communityCard(r)]);
    const order = TZ_COURSE_SECTORS.map((s) => s.label);
    res.json({
      sectors: [...bySector.entries()].sort((a, b) => (order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99)).map(([label, items]) => ({ label, icon: TZ_COURSE_SECTORS.find((s) => s.label === label)?.icon ?? '🎓', items })),
      institutions: TZ_INSTITUTIONS,
    });
  }),
);

/**
 * A real photo for each onboarding interest: the cover of a community about
 * it (freely licensed, credited on the community). Interests without one
 * show their colour and emoji.
 */
let interestCovers: { at: number; covers: Record<string, string> } | null = null;
xpPublic.get(
  '/xp/interest-covers',
  route(async (_req, res) => {
    if (!interestCovers || Date.now() - interestCovers.at > 10 * 60_000) {
      const rows = await prisma.community.findMany({ where: { kind: 'COMMUNITY', parentId: null, status: 'PUBLISHED', coverImage: { not: null }, isDemo: false }, select: { name: true, coverImage: true, official: true, category: { select: { name: true } } }, orderBy: [{ official: 'desc' }, { name: 'asc' }], take: 800 });
      const covers: Record<string, string> = {};
      for (const item of ONBOARDING_INTERESTS.flatMap((g) => g.items)) {
        const hit = rows.find((r) => item.match.some((m) => `${r.name} ${r.category?.name ?? ''}`.toLowerCase().includes(m)));
        if (hit?.coverImage) covers[item.name] = hit.coverImage;
      }
      interestCovers = { at: Date.now(), covers };
    }
    res.set('Cache-Control', 'public, max-age=300').json({ covers: interestCovers.covers });
  }),
);

/** A community (or a group inside one) with its groups, parent and the viewer's role. */
xpPublic.get(
  '/xp/communities/:slug',
  route(async (req, res) => {
    const row = await prisma.community.findFirst({ where: { slug: req.params.slug, status: { in: ['PUBLISHED', 'RESTRICTED'] } }, select: { ...COMMUNITY_SELECT, description: true, rules: true, createdById: true } });
    if (!row) throw ApiError.notFound('That community is not listed.');
    // A member of the other category from an under-16 group loses their place before the page is built (B2).
    if (req.auth) await settleCommunityViewer(row.id, await communitySpaceHost(row), req.auth.id);
    const parent = row.parentId ? await prisma.community.findUnique({ where: { id: row.parentId }, select: COMMUNITY_SELECT }) : null;
    const groups = row.kind === 'COMMUNITY' ? await prisma.community.findMany({ where: { parentId: row.id, status: { in: ['PUBLISHED', 'RESTRICTED'] } }, select: COMMUNITY_SELECT, orderBy: [{ featured: 'desc' }, { name: 'asc' }], take: 400 }) : [];
    const [announcements, admins, me, activities, club] = await Promise.all([
      prisma.communityAnnouncement.findMany({ where: { communityId: row.parentId && row.kind === 'GROUP' ? { in: [row.id] } : row.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
      prisma.communityMember.findMany({ where: { communityId: row.id, status: 'ACTIVE', role: { in: ['OWNER', 'ADMIN', 'MODERATOR'] } }, include: { user: { select: { id: true, name: true, username: true, avatarUrl: true, dateOfBirth: true, status: true } } }, take: 30 }),
      req.auth ? prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: row.id, userId: req.auth.id } } }) : null,
      prisma.activity.findMany({ where: { visibility: 'PUBLIC', communityId: row.kind === 'COMMUNITY' ? { in: [row.id, ...groups.map((g) => g.id)] } : row.id, status: { in: ACTIVE_ACTIVITY }, isDemo: false, OR: [{ startsAt: { gte: new Date() } }, { scheduleType: { in: ['RECURRING', 'ONGOING'] } }] }, include: { city: true, country: true, community: { select: { name: true } }, _count: { select: { participants: { where: { status: 'APPROVED' } } } } }, orderBy: { startsAt: 'asc' }, take: 20 }),
      row.clubId ? prisma.club.findUnique({ where: { id: row.clubId }, select: { name: true, slug: true, logoUrl: true, verified: true } }) : null,
    ]);
    const parentMembership = req.auth && parent ? await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: parent.id, userId: req.auth.id } } }) : null;
    const myGroups = req.auth && row.kind === 'COMMUNITY' ? new Set((await prisma.communityMember.findMany({ where: { userId: req.auth.id, status: 'ACTIVE', communityId: { in: groups.map((g) => g.id) } }, select: { communityId: true } })).map((m) => m.communityId)) : new Set<string>();
    const staff = (await staffIn(req.auth, row));
    const hiddenOwners = await hiddenOwnerIds();
    const teamViewer = await viewerGroup(req.auth?.id);
    const named = await participantFilter(req.auth?.id);
    res.json({
      community: { ...communityCard(row, parent?.coverImage), description: row.description, rules: row.rules, noGroups: isEntertainmentKey(row.defaultKey) },
      parent: parent ? communityCard(parent) : null,
      club,
      groups: groups.map((g) => ({ ...communityCard(g, row.coverImage), mine: myGroups.has(g.id) })),
      announcements: announcements.map((a) => ({ id: a.id, title: a.title, body: a.body, createdAt: a.createdAt })),
      // Age safety: the team is named only where its members may appear to the viewer by age. Nobody the
      // viewer blocked, or who blocked them, and no suspended account (Enhakkore's team sees everyone).
      team: admins.filter((m) => !hiddenOwners.has(m.user.id) && (m.user.id === req.auth?.id || staff || (appearsTo(teamViewer, m.user.dateOfBirth) && named(m.user)))).map((m) => ({ id: m.user.id, name: m.user.name, username: m.user.username, avatarUrl: m.user.avatarUrl, role: m.role })),
      activities: activities.map((a) => ({ id: a.id, slug: a.slug, title: a.title, href: `/activities/${a.slug}`, image: a.coverImage, startsAt: a.startsAt, where: a.meetingPoint ?? placeOf(a), host: a.community?.name ?? null, joined: a._count.participants, capacity: a.capacity })),
      viewer: req.auth
        ? {
            isMember: me?.status === 'ACTIVE',
            status: me?.status ?? null,
            role: me?.role ?? null,
            inParent: parentMembership?.status === 'ACTIVE',
            canManage: staff || (me?.status === 'ACTIVE' && ['OWNER', 'ADMIN'].includes(me.role)),
            canModerate: staff || (me?.status === 'ACTIVE' && ['OWNER', 'ADMIN', 'MODERATOR'].includes(me.role)),
            isStaff: staff,
          }
        : null,
    });
  }),
);

/** Joining a main community or one of its groups (groups ask for the community first). */
xpMember.post(
  '/xp/communities/:slug/join',
  route(async (req, res) => {
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug, status: 'PUBLISHED' } });
    if (!c) throw ApiError.notFound('That community is not listed.');
    if (c.isDemo) throw ApiError.conflict('This community cannot be joined.');
    const uid = req.auth!.id;
    const existing = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: uid } } });
    if (existing?.status === 'ACTIVE') return res.json({ joined: true, status: 'ACTIVE', chatId: await addToChat(c, uid) });
    // One rule for every join path: removed/declined people stay out; private needs an invitation (see /community/groups/:slug/join).
    const { status } = await canJoin(c, uid, {}, existing);
    // A group inside a community that is not FREE is only for that community's ACTIVE members.
    // In a FREE community, joining one of its groups also joins the community (never the other way round).
    if (c.parentId) await ensureParentAccess(c.parentId, uid);
    await saveJoin(c.id, uid, status);
    if (status === 'PENDING') {
      const admins = await prisma.communityMember.findMany({ where: { communityId: c.id, status: 'ACTIVE', role: { in: ['OWNER', 'ADMIN', 'MODERATOR'] } }, select: { userId: true } });
      await notifyMany(admins.map((a) => a.userId), { type: 'INVITATION', title: `Request to join ${c.name}`, body: `${req.auth!.name} asked to join.`, link: `/experiences/communities/${c.slug}` });
      return res.json({ joined: false, status, message: 'Request sent. An admin will review it.' });
    }
    await recordEngagement(req, 'COMMUNITY', c.id, 'REGISTER');
    await recordActivity({ userId: uid, action: 'JOINED_COMMUNITY', title: `Joined ${c.name}`, link: `/experiences/communities/${c.slug}`, subjectType: 'COMMUNITY', subjectId: c.id });
    // In Chats from now on: the community's conversation (announcements show even when chat is closed).
    const chatId = await addToChat({ ...c, chatEnabled: true }, uid);
    res.json({ joined: true, status, chatId });
  }),
);

xpMember.post(
  '/xp/communities/:slug/leave',
  route(async (req, res) => {
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug } });
    if (!c) throw ApiError.notFound();
    const me = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: req.auth!.id } } });
    if (me?.role === 'OWNER') throw ApiError.conflict('The owner account cannot leave its own community.');
    // Leaving a community also leaves its groups. A removal or a running mute is never erased by leaving.
    await leaveCommunity(c, req.auth!.id);
    res.json({ joined: false });
  }),
);

const groupSchema = z.object({
  name: z.string().trim().min(3, 'Give the group a name.').max(80),
  summary: z.string().trim().min(10, 'Say in a sentence what the group is for.').max(300),
  description: z.string().trim().max(3000).optional(),
  region: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
  /** Every new group has a cover photo and a logo, so it never shows as a blank card. */
  coverImage: z.string({ required_error: 'Add a cover photo for the group.' }).trim().min(1, 'Add a cover photo for the group.').pipe(PHOTO_URL),
  logoUrl: z.string({ required_error: 'Add a logo for the group.' }).trim().min(1, 'Add a logo for the group.').pipe(PHOTO_URL),
  joinMode: z.enum(['INSTANT', 'APPROVAL']).default('INSTANT'),
  /** Course communities: the student's college (from the list, or typed). */
  institution: z.string().trim().max(120).optional(),
});

/**
 * Any member with an Enhakkore account creates a group inside an existing
 * community (never a new main community). They become its Group Admin.
 * The group inherits the community's category and country.
 */
xpMember.post(
  '/xp/communities/:slug/groups',
  limiter,
  route(async (req, res) => {
    const input = groupSchema.parse(req.body);
    const parent = await prisma.community.findFirst({ where: { slug: req.params.slug, kind: 'COMMUNITY', parentId: null, status: 'PUBLISHED' } });
    if (!parent) throw ApiError.notFound('Groups are created inside an existing community.');
    if (isEntertainmentKey(parent.defaultKey)) throw ApiError.conflict(`${parent.name} has no groups. Talk with everyone in the community chat.`);
    if (parent.defaultKey === PREDICTIONS_COMMUNITY_KEY && !(await predictionsChatSettings()).groupsAllowed) throw ApiError.conflict('Groups are off in the predictions chat. Talk with everyone in the chat.');
    const uid = req.auth!.id;
    const user = await prisma.user.findUnique({ where: { id: uid }, select: { status: true } });
    if (user?.status !== 'ACTIVE') throw ApiError.forbidden('Your account cannot create groups right now.');
    // Only members can start a group inside a community that is not FREE (and nobody removed or declined).
    // Checked before anything is created; a FREE community is joined as if directly.
    const parentRow = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: parent.id, userId: uid } } });
    if (parentRow?.status !== 'ACTIVE') {
      if (isBarred(parentRow)) await canJoin(parent, uid, {}, parentRow);
      if (parent.accessType !== 'FREE') throw new ApiError(403, `Join ${parent.name} first. Its groups are started by its members.`, 'join_parent_first');
      if (parentRow?.status === 'PENDING') throw new ApiError(403, `Your request to join ${parent.name} is still waiting for an admin.`, 'join_parent_first');
    }
    if ((await prisma.community.count({ where: { kind: 'GROUP', createdById: uid, createdAt: { gt: new Date(Date.now() - 86_400_000) } } })) >= 5) throw ApiError.conflict('You have created several groups today. Try again tomorrow.');
    if (await prisma.community.findFirst({ where: { parentId: parent.id, name: textContains(input.name), status: { not: 'ARCHIVED' } } })) throw ApiError.conflict('A group with that name already exists in this community. Join it instead.');
    let slug = slugify(`${input.name}`) || `group-${shortCode(4).toLowerCase()}`;
    if (await prisma.community.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
    const city = input.city && parent.countryId ? await prisma.city.findFirst({ where: { countryId: parent.countryId, name: textContains(input.city) } }) : null;
    const group = await prisma.community.create({
      data: {
        slug, name: input.name, summary: input.summary, description: input.description ?? null, kind: 'GROUP', parentId: parent.id,
        categoryId: parent.categoryId, countryId: parent.countryId, cityId: city?.id ?? null, region: input.region || input.city || null,
        coverImage: input.coverImage, logoUrl: input.logoUrl, status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: true, scope: parent.scope,
        institution: input.institution || null, course: parent.course, subject: parent.subject,
        accessType: input.joinMode === 'APPROVAL' ? 'APPROVAL' : 'FREE', createdById: uid,
        members: { create: { userId: uid, role: 'ADMIN', status: 'ACTIVE' } },
      },
    });
    // The creator is also in the community (FREE communities only; checked above), and in the group's chat.
    await ensureParentAccess(parent.id, uid);
    await addToChat(group, uid);
    await notifyStaff('communities.view', { type: 'ANNOUNCEMENT', title: `New group in ${parent.name}: ${group.name}`, body: 'Created by a member. It is live; moderate it if needed.', link: `/experiences/communities/${group.slug}` });
    res.status(201).json({ slug: group.slug, href: `/experiences/communities/${group.slug}` });
  }),
);

/** A group's admins (and staff) change its cover photo and logo. Empty keeps the current one. */
xpMember.post(
  '/xp/communities/:slug/look',
  route(async (req, res) => {
    const input = z.object({ coverImage: PHOTO_URL.optional(), logoUrl: PHOTO_URL.optional() }).parse(req.body);
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug } });
    if (!c) throw ApiError.notFound();
    const mine = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: req.auth!.id } } });
    const allowed = (await staffIn(req.auth, c)) || (c.kind === 'GROUP' && mine?.status === 'ACTIVE' && (mine.role === 'ADMIN' || mine.role === 'OWNER'));
    if (!allowed) throw ApiError.forbidden('Only the group’s admins can change its pictures.');
    if (!input.coverImage && !input.logoUrl) throw ApiError.badRequest('Choose a cover photo or a logo.');
    await prisma.community.update({ where: { id: c.id }, data: { ...(input.coverImage ? { coverImage: input.coverImage } : {}), ...(input.logoUrl ? { logoUrl: input.logoUrl } : {}) } });
    res.json({ ok: true });
  }),
);

const ROLE = z.object({ userId: z.string().min(5), role: z.enum(['ADMIN', 'MODERATOR', 'MEMBER', 'REMOVE']) });

/**
 * Roles. Main communities: only Enhakkore staff (Super Admin and permitted
 * roles) appoint, promote, demote or remove admins. Groups: the group's
 * admin appoints moderators and removes members; staff and the parent
 * community's admins can do anything, including removing a group admin.
 * The owner account cannot be changed here.
 */
xpMember.post(
  '/xp/communities/:slug/roles',
  route(async (req, res) => {
    const input = ROLE.parse(req.body);
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug } });
    if (!c) throw ApiError.notFound();
    const staff = (await staffIn(req.auth, c));
    const mine = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: req.auth!.id } } });
    const parentRole = c.parentId ? await activeRoleIn(c.parentId, req.auth!.id) : null; // a declined, removed or departed parent admin manages nothing
    const target = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: input.userId } } });
    if (!target) throw ApiError.notFound('That person is not a member.');
    if (target.role === 'OWNER') throw ApiError.forbidden('The owner account cannot be changed.');
    const myRole = mine?.status === 'ACTIVE' ? mine.role : null;
    const overGroup = c.kind === 'GROUP' && (parentRole === 'OWNER' || parentRole === 'ADMIN');
    // The owner of a community or group manages everyone in it, like a WhatsApp group creator.
    let allowed = staff || overGroup || myRole === 'OWNER';
    if (!allowed && c.kind === 'GROUP' && myRole === 'ADMIN') allowed = input.role !== 'ADMIN' && target.role !== 'ADMIN';
    // Community admins appoint moderators and remove members; only Enhakkore (or the owner) makes admins.
    if (!allowed && c.kind === 'COMMUNITY' && myRole === 'ADMIN') allowed = input.role !== 'ADMIN' && target.role !== 'ADMIN';
    if (!allowed && myRole === 'MODERATOR') allowed = input.role === 'REMOVE' && target.role === 'MEMBER';
    if (!allowed) throw ApiError.forbidden(c.kind === 'GROUP' ? 'Only the group admin, the community admins or Enhakkore can do that.' : 'Only Enhakkore can appoint or remove community admins.');
    // Someone removed or no longer in it only gets a role back through being let in again.
    if (input.role !== 'REMOVE' && target.status !== 'ACTIVE') throw ApiError.conflict('That person is not an active member.');
    if (input.role === 'REMOVE') {
      // Kept as REMOVED so no join path lets them back in; off the chat at once (history stays).
      await removeMember(c, input.userId);
      await notify({ userId: input.userId, type: 'ANNOUNCEMENT', title: `You were removed from ${c.name}`, body: '', link: `/experiences/communities/${c.slug}` });
    }
    else await prisma.communityMember.update({ where: { id: target.id }, data: { role: input.role } });
    await audit(req, { action: 'COMMUNITY_ROLE', entityType: 'Community', entityId: c.id, summary: `${input.role === 'REMOVE' ? 'Removed' : `Set ${input.role} for`} member ${input.userId} in ${c.name}`, before: { role: target.role }, after: { role: input.role } });
    if (input.role !== 'REMOVE') await notify({ userId: input.userId, type: 'ANNOUNCEMENT', title: `You are now ${input.role === 'MEMBER' ? 'a member' : `a ${input.role.toLowerCase()}`} of ${c.name}`, body: '', link: `/experiences/communities/${c.slug}` });
    res.json({ ok: true });
  }),
);

/**
 * Add someone by username (like "Add participant" on WhatsApp): owners,
 * admins and moderators of the community or group, and Enhakkore staff. The
 * person is told and can leave at any time.
 */
xpMember.post(
  '/xp/communities/:slug/add',
  route(async (req, res) => {
    const { username } = z.object({ username: z.string().trim().min(2).max(60) }).parse(req.body);
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug, status: { in: ['PUBLISHED', 'RESTRICTED'] } } });
    if (!c) throw ApiError.notFound();
    const me = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: req.auth!.id } } });
    const actorStaff = await staffIn(req.auth, c);
    if (!actorStaff && !(me?.status === 'ACTIVE' && ['OWNER', 'ADMIN', 'MODERATOR'].includes(me.role))) throw ApiError.forbidden('Only the admins can add people.');
    const person = await prisma.user.findFirst({ where: { username: username.replace(/^@/, '').toLowerCase(), status: 'ACTIVE' }, select: { id: true, name: true } });
    if (!person || (!actorStaff && (await ownerHiddenFrom(req.auth, person.id)))) throw ApiError.notFound('No member has that username.');
    const blocked = await prisma.block.findFirst({ where: { OR: [{ blockerId: person.id, blockedId: req.auth!.id }, { blockerId: req.auth!.id, blockedId: person.id }] } }).catch(() => null);
    if (blocked) throw ApiError.forbidden('You cannot add this member.');
    // Age safety: adding someone without their consent puts both in one chat, which in a small group is
    // private contact. Only within the same age category; anyone else can join through the group's page.
    // Answered exactly like a username that does not exist, so it never reveals someone's age category.
    if (!actorStaff && !(await mayPrivatelyInteract(req.auth!.id, person.id))) throw ApiError.notFound('No member has that username.');
    // A member-created group or community is single-category (its creator's): nobody from the other category is added, even by the team.
    if (!(await spaceAdmits(await communitySpaceHost(c), person.id, { type: 'COMMUNITY', id: c.id }))) throw ApiError.notFound('No member has that username.');
    // Only the owner, an admin or the team can take back someone who was removed or declined (not a moderator).
    const canOverride = actorStaff || (me?.status === 'ACTIVE' && ['OWNER', 'ADMIN'].includes(me.role));
    const theirs = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: person.id } } });
    if (isBarred(theirs) && !canOverride) throw ApiError.forbidden(isRemoved(theirs) ? 'This member was removed. Only an admin can add them back.' : 'This member’s request was declined. Only an admin can add them.');
    // In a group: adding to the group never opens its community by itself. They must already be in it,
    // the community must be FREE (as if they joined it), or the person adding must run the community too.
    let parentGrant = false;
    let parentOverride = false;
    if (c.parentId) {
      const parent = await prisma.community.findUniqueOrThrow({ where: { id: c.parentId } });
      const theirParent = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: parent.id, userId: person.id } } });
      if (theirParent?.status !== 'ACTIVE') {
        const myParent = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: parent.id, userId: req.auth!.id } } });
        const runsParent = (await staffIn(req.auth, parent)) || (myParent?.status === 'ACTIVE' && ['OWNER', 'ADMIN'].includes(myParent.role));
        const freeOpen = parent.accessType === 'FREE' && !parent.isDemo && parent.status === 'PUBLISHED' && !isBarred(theirParent) && theirParent?.status !== 'PENDING';
        if (!runsParent && !freeOpen) throw new ApiError(403, `They need to join ${parent.name} first. Share its page with them.`, 'join_parent_first');
        parentGrant = true;
        parentOverride = !!runsParent;
      }
    }
    await saveJoin(c.id, person.id, 'ACTIVE', null, { allowBarred: canOverride });
    if (parentGrant && c.parentId) await saveJoin(c.parentId, person.id, 'ACTIVE', null, { allowBarred: parentOverride });
    if (c.chatEnabled || c.kind === 'GROUP') await addToChat(c, person.id);
    await notify({ userId: person.id, type: 'ANNOUNCEMENT', title: `You were added to ${c.name}`, body: 'You can leave at any time.', link: `/experiences/communities/${c.slug}` });
    await audit(req, { action: 'COMMUNITY_ADD', entityType: 'Community', entityId: c.id, summary: `Added ${person.name} to ${c.name}` });
    res.status(201).json({ userId: person.id, name: person.name });
  }),
);

/** Members of a community or group, for its managers. */
xpMember.get(
  '/xp/communities/:slug/members',
  route(async (req, res) => {
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug } });
    if (!c) throw ApiError.notFound();
    const me = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: req.auth!.id } } });
    const teamView = await staffIn(req.auth, c);
    if (!teamView && !(me?.status === 'ACTIVE' && ['OWNER', 'ADMIN', 'MODERATOR'].includes(me.role))) throw ApiError.forbidden();
    const rows = await prisma.communityMember.findMany({ where: { communityId: c.id }, include: { user: { select: { id: true, name: true, username: true, avatarUrl: true, dateOfBirth: true } } }, orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }], take: 500 });
    // Community admins do not see the invisible owner; Enhakkore's team does.
    const hiddenOwners = teamView ? new Set<string>() : await hiddenOwnerIds();
    // Age safety: managers of a member-created group see only their own category; managers of an
    // approved mixed-age (official) community see everyone they are responsible for.
    const sees = teamView ? () => true : await rosterFilter(req.auth!.id, await communityIsMixedAge(c));
    res.json({ items: rows.filter((r) => !hiddenOwners.has(r.user.id) && sees(r.user)).map((r) => ({ userId: r.user.id, name: r.user.name, username: r.user.username, avatarUrl: r.user.avatarUrl, role: r.role, status: r.status, joinedAt: r.joinedAt })) });
  }),
);

/** Announcements: community owners/admins (and staff) post; members read them in Chats even when chat is closed. */
xpMember.post(
  '/xp/communities/:slug/announcements',
  route(async (req, res) => {
    const input = z.object({ title: z.string().trim().min(3).max(140), body: z.string().trim().min(3).max(4000) }).parse(req.body);
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug } });
    if (!c) throw ApiError.notFound();
    const me = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: req.auth!.id } } });
    const staff = await staffIn(req.auth, c);
    if (!staff && !(me?.status === 'ACTIVE' && ['OWNER', 'ADMIN'].includes(me.role))) throw ApiError.forbidden('Only the community admins post announcements.');
    // Abusive-word moderation: staff announcements are exempt; community admins who are members are checked.
    if (!staff) {
      const matches = await screenPost({ title: input.title, body: input.body });
      if (matches) return sendHeld(res, await holdPost({ surface: 'ANNOUNCEMENT', contextId: c.id, authorId: req.auth!.id, payload: { variant: 'COMMUNITY', title: input.title, body: input.body }, matches }));
    }
    const a = await createCommunityAnnouncement(prisma, c, req.auth!.id, input);
    res.status(201).json({ id: a.id });
  }),
);

/**
 * Creates an announcement and copies it into the community's conversation, so
 * it appears in every member's Chats. Used for new announcements and for held
 * ones when a moderator approves them.
 */
async function createCommunityAnnouncement(db: Prisma.TransactionClient, c: { id: string; name: string }, authorId: string, input: { title: string; body: string }) {
  const a = await db.communityAnnouncement.create({ data: { communityId: c.id, authorId, title: input.title, body: input.body } });
  const subject = { subjectType: 'COMMUNITY', subjectId: c.id };
  const conv = (await db.conversation.findUnique({ where: { subjectType_subjectId: subject } })) ?? (await db.conversation.create({ data: { ...subject, title: c.name, kind: 'GROUP' } }));
  await db.message.create({ data: { conversationId: conv.id, userId: authorId, kind: 'ANNOUNCEMENT', body: `📣 ${input.title}\n${input.body}` } });
  await db.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: new Date() } });
  const members = await db.communityMember.findMany({ where: { communityId: c.id, status: 'ACTIVE', userId: { not: authorId } }, select: { userId: true } });
  for (const m of members) await db.conversationMember.upsert({ where: { conversationId_userId: { conversationId: conv.id, userId: m.userId } }, create: { conversationId: conv.id, userId: m.userId }, update: {} });
  return a;
}

registerHeldPublisher(
  'ANNOUNCEMENT',
  {
    async check(hold) {
      const c = await prisma.community.findUnique({ where: { id: hold.contextId } });
      if (!c) throw cannotPublish('This community no longer exists.');
      const me = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: hold.authorId } } });
      if (!(me?.status === 'ACTIVE' && ['OWNER', 'ADMIN'].includes(me.role))) throw cannotPublish('The author is no longer an admin of this community.');
    },
    async create(tx, hold, payload) {
      const c = await tx.community.findUniqueOrThrow({ where: { id: hold.contextId } });
      const a = await createCommunityAnnouncement(tx, c, hold.authorId, { title: String(payload.title), body: String(payload.body) });
      return { id: a.id };
    },
    async link(hold) {
      const c = await prisma.community.findUnique({ where: { id: hold.contextId }, select: { slug: true } });
      return c ? `/experiences/communities/${c.slug}` : null;
    },
  },
  'COMMUNITY',
);

/** Chat on or off (community owners/admins and staff). Announcements still reach members when it is off. */
xpMember.post(
  '/xp/communities/:slug/chat',
  route(async (req, res) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug } });
    if (!c) throw ApiError.notFound();
    const me = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: req.auth!.id } } });
    if (!(await staffIn(req.auth, c)) && !(me?.status === 'ACTIVE' && ['OWNER', 'ADMIN'].includes(me.role))) throw ApiError.forbidden();
    await prisma.community.update({ where: { id: c.id }, data: { chatEnabled: enabled } });
    await audit(req, { action: 'COMMUNITY_CHAT', entityType: 'Community', entityId: c.id, summary: `Chat ${enabled ? 'opened' : 'closed'} in ${c.name}` });
    res.json({ chatEnabled: enabled });
  }),
);

/* ------------------------------------------------------------------ */
/* Activities belong to groups                                          */
/* ------------------------------------------------------------------ */

const activitySchema = z.object({
  title: z.string().trim().min(4, 'Give the activity a name.').max(120),
  description: z.string().trim().min(10, 'Describe the activity.').max(4000),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date().optional(),
  meetingPoint: z.string().trim().min(3, 'Where do people meet?').max(200),
  route: z.string().trim().max(300).optional(),
  capacity: z.coerce.number().int().min(2).max(10_000).optional(),
  requirements: z.string().trim().max(1000).optional(),
  photos: z.array(PHOTO_URL).max(3).default([]),
});

/**
 * Create Activity — only from inside a group the member belongs to. The sport,
 * community, group, country, city and organiser are taken from the group.
 * No separate activity chat: the group's conversation is used.
 */
xpMember.post(
  '/xp/groups/:slug/activities',
  limiter,
  route(async (req, res) => {
    const input = activitySchema.parse(req.body);
    const group = await prisma.community.findFirst({ where: { slug: req.params.slug, kind: 'GROUP', status: 'PUBLISHED' }, include: { parent: true } });
    if (!group || !group.parent) throw new ApiError(422, 'Activities are created from inside a group. Join a community, then a group, and create it there.', 'group_required');
    const me = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: group.id, userId: req.auth!.id } } });
    if (me?.status !== 'ACTIVE') throw new ApiError(403, 'Join this group first, then create the activity.', 'join_group_first');
    if (input.startsAt.getTime() < Date.now() - 60_000) throw ApiError.badRequest('Choose a date and time in the future.');
    let slug = slugify(input.title) || `activity-${shortCode(4).toLowerCase()}`;
    if (await prisma.activity.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
    const user = await prisma.user.findUnique({ where: { id: req.auth!.id }, select: { name: true } });
    const activity = await prisma.activity.create({
      data: {
        slug, title: input.title, description: input.route ? `${input.description}\n\nRoute: ${input.route}` : input.description,
        categoryId: group.categoryId ?? group.parent.categoryId, countryId: group.countryId ?? group.parent.countryId, cityId: group.cityId,
        communityId: group.id, meetingPoint: input.meetingPoint, startsAt: input.startsAt, endsAt: input.endsAt ?? null,
        capacity: input.capacity ?? null, requirements: input.requirements ?? null, coverImage: input.photos[0] ?? group.coverImage ?? group.parent.coverImage ?? null, gallery: JSON.stringify(input.photos.slice(1)),
        source: 'COMMUNITY', organiserName: group.name, organiserUserId: req.auth!.id, createdById: req.auth!.id,
        chatEnabled: false, joinMode: 'INSTANT', status: 'PUBLISHED', publishedAt: new Date(),
      },
    });
    const members = await prisma.communityMember.findMany({ where: { communityId: group.id, status: 'ACTIVE', userId: { not: req.auth!.id } }, select: { userId: true } });
    await notifyMany(members.map((m) => m.userId), { type: 'ANNOUNCEMENT', title: `New activity in ${group.name}: ${activity.title}`, body: `${user?.name ?? 'A member'} organised it.`, link: `/activities/${activity.slug}` });
    res.status(201).json({ slug: activity.slug, href: `/activities/${activity.slug}` });
  }),
);

/** Groups the member can create an activity from (Create Activity shortcut). */
xpMember.get(
  '/xp/my-groups',
  route(async (req, res) => {
    const rows = await prisma.communityMember.findMany({ where: { userId: req.auth!.id, status: 'ACTIVE', community: { kind: 'GROUP', status: 'PUBLISHED', ...(str(req.query.section) ? { category: { experienceSection: str(req.query.section) } } : {}) } }, include: { community: { select: COMMUNITY_SELECT } }, take: 100 });
    res.json({ items: rows.map((r) => ({ ...communityCard(r.community), role: r.role })) });
  }),
);

/* ------------------------------------------------------------------ */
/* Suggest a community                                                 */
/* ------------------------------------------------------------------ */

const suggestionSchema = z.object({
  /** An Experiences category, or GAMING for a game's community. */
  section: SECTION.or(z.literal('GAMING')),
  interest: z.string().trim().min(2, 'Which sport or interest?').max(80),
  name: z.string().trim().min(3, 'Suggest a name.').max(100),
  /** Two-letter country, or WORLD for a worldwide community. */
  countryCode: z.string().regex(/^(?:[A-Za-z]{2}|WORLD)$/, 'Choose a country or Worldwide.'),
  reason: z.string().trim().min(10, 'Tell us why in a sentence or two.').max(1000),
  details: z.string().trim().max(2000).optional(),
});
const dedupe = (name: string, country: string) => `${slugify(name)}:${country.toUpperCase()}`;

/** A suggestion goes to the team; it never creates a community by itself. Duplicates are caught. */
xpMember.post(
  '/xp/suggestions',
  limiter,
  route(async (req, res) => {
    const input = suggestionSchema.parse(req.body);
    const world = input.countryCode.toUpperCase() === 'WORLD';
    const country = world ? null : await prisma.country.findFirst({ where: { code: input.countryCode.toUpperCase() } });
    if (!world && !country) throw ApiError.badRequest('Choose a country or Worldwide.');
    const key = dedupe(input.name, country?.code ?? 'WORLD');
    const exists = await prisma.community.findFirst({ where: { kind: 'COMMUNITY', parentId: null, status: { in: ['PUBLISHED', 'RESTRICTED'] }, ...(country ? { countryId: country.id } : { scope: 'GLOBAL' }), name: textContains(input.name) }, select: { slug: true, name: true } });
    if (exists) throw new ApiError(409, `“${exists.name}” already exists. Join it instead.`, 'community_exists', { slug: exists.slug });
    const pending = await prisma.communitySuggestion.findFirst({ where: { dedupeKey: key, status: 'PENDING' } });
    if (pending) throw new ApiError(409, pending.userId === req.auth!.id ? 'You already suggested this. The team is reviewing it.' : 'Someone already suggested this. The team is reviewing it.', 'suggestion_exists');
    const s = await prisma.communitySuggestion.create({ data: { userId: req.auth!.id, section: input.section, interest: input.interest, name: input.name, countryId: country?.id ?? null, reason: input.reason, details: input.details ?? null, dedupeKey: key } });
    await notifyStaff('communities.view', { type: 'ANNOUNCEMENT', title: `Community request: ${input.name}`, body: `${input.interest} · ${country?.name ?? 'Worldwide'}`, link: '/admin/experiences?tab=suggestions' });
    res.status(201).json({ id: s.id, message: 'Thank you. The Enhakkore team will review your suggestion.' });
  }),
);

/* ------------------------------------------------------------------ */
/* Teams & Clubs                                                        */
/* ------------------------------------------------------------------ */

xpPublic.get(
  '/xp/leagues',
  route(async (_req, res) => {
    const rows = await prisma.league.findMany({ where: { status: 'PUBLISHED' }, include: { country: { select: { name: true, code: true } }, _count: { select: { clubs: true } } }, orderBy: [{ sortOrder: 'asc' }] });
    res.json({ items: rows.map((l) => ({ slug: l.slug, name: l.name, shortName: l.shortName, level: l.level, country: l.country?.name ?? null, countryCode: l.country?.code ?? null, clubs: l._count.clubs })) });
  }),
);

/** Listed clubs (verified, imported or among the world's big clubs), filtered by country, sport and league. */
xpPublic.get(
  '/xp/clubs',
  route(async (req, res) => {
    const league = str(req.query.league);
    const sport = str(req.query.sport);
    const q = str(req.query.q);
    const rows = await prisma.club.findMany({
      where: { status: 'PUBLISHED', OR: [{ verified: true }, { externalId: { not: null } }, { topRank: { not: null } }], ...countryWhere(str(req.query.country)), ...(league ? { leagues: { some: { league: { slug: league } } } } : {}), ...(sport ? { sportId: sport } : {}), ...(q ? { name: textContains(q) } : {}) },
      include: { country: { select: { name: true, code: true } }, leagues: { include: { league: { select: { slug: true, name: true, shortName: true } } } }, _count: { select: { communities: true } } },
      // The world's big clubs first, then the rest by name.
      orderBy: [{ topRank: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }],
      take: 200,
    });
    res.json({ items: rows.map((c) => ({ slug: c.slug, name: c.name, logoUrl: c.logoUrl, country: c.country?.name ?? null, countryCode: c.country?.code ?? null, leagues: c.leagues.map((l) => l.league), supporterCommunities: c._count.communities, href: `/experiences/clubs/${c.slug}` })) });
  }),
);

xpPublic.get(
  '/xp/clubs/:slug',
  route(async (req, res) => {
    const c = await prisma.club.findFirst({ where: { slug: req.params.slug, status: 'PUBLISHED', OR: [{ verified: true }, { externalId: { not: null } }, { topRank: { not: null } }] }, include: { country: { select: { name: true, code: true } }, leagues: { include: { league: true } } } });
    if (!c) throw ApiError.notFound('That club is not listed.');
    const sport = c.sportId ? await prisma.category.findUnique({ where: { id: c.sportId }, select: { name: true } }) : null;
    const supporters = await prisma.community.findMany({ where: { clubId: c.id, status: 'PUBLISHED', parentId: null }, select: COMMUNITY_SELECT });
    res.json({ club: { slug: c.slug, name: c.name, logoUrl: c.logoUrl, description: c.description, website: c.website, founded: c.founded, stadium: c.stadium, verified: c.verified, sport: sport?.name ?? null, country: c.country?.name ?? null, leagues: c.leagues.map((l) => ({ slug: l.league.slug, name: l.league.name, shortName: l.league.shortName })) }, supporters: supporters.map((s) => communityCard(s)) });
  }),
);

/* ------------------------------------------------------------------ */
/* Discovery                                                            */
/* ------------------------------------------------------------------ */

/** Experiences home: the six categories with real counts, then the shared rows. */
xpPublic.get(
  '/xp/home',
  route(async (req, res) => {
    const country = str(req.query.country);
    const rows = await discover({ country, q: str(req.query.q), viewer: req.auth });
    res.json(rows);
  }),
);

/**
 * Around you: upcoming activities, events and get-togethers in the member's own
 * country (from sign-up or their profile), their city first. Signed-out
 * visitors and members without a country get nothing (the home page hides the row).
 */
xpPublic.get(
  '/xp/around-me',
  route(async (req, res) => {
    const none = { place: null, items: [], inCity: 0 };
    if (!req.auth) return void res.json(none);
    const me = await prisma.user.findUnique({ where: { id: req.auth.id }, select: { country: true, city: true } });
    const name = me?.country?.trim();
    if (!name) return void res.json(none);
    const country = await prisma.country.findFirst({ where: name.length === 2 ? { code: name.toUpperCase() } : { name: textContains(name) }, select: { code: true, name: true } });
    if (!country) return void res.json({ ...none, place: { city: me?.city ?? null, country: name, code: null } });
    const cards = await upcomingRecords({ country: country.code, viewer: req.auth });
    const city = me?.city?.trim().toLowerCase() ?? '';
    const here = (c: { city?: string | null; where?: string | null }) => !!city && ((c.city ?? '').toLowerCase() === city || (c.where ?? '').toLowerCase().includes(city));
    const inCity = cards.filter(here);
    const items = [...inCity, ...cards.filter((c) => !here(c))].slice(0, 12);
    res.json({ place: { city: me?.city ?? null, country: country.name, code: country.code }, items, inCity: inCity.length });
  }),
);

/** One category's page: subcategories, the shared rows, and its communities. */
xpPublic.get(
  '/xp/sections/:section',
  route(async (req, res) => {
    const section = SECTION.parse(req.params.section.toUpperCase());
    const category = str(req.query.category);
    const country = str(req.query.country);
    const kind = section === 'EVENTS' ? 'EVENT' : 'ACTIVITY';
    // The tiles show the category's own subcategories, in order. Older categories filed under it still
    // appear in the listings, but not as tiles.
    const canonical = (EXPERIENCE_CATEGORIES.find((c) => c.key === section)?.subcategories ?? []) as readonly string[];
    // Plus any the team added as a main category (Admin → categories → "Show as a main category"), in the team's order.
    const rowsCat = await prisma.category.findMany({ where: { kind, experienceSection: section, status: 'PUBLISHED' }, select: { id: true, name: true, slug: true, icon: true, featured: true, sortOrder: true } });
    const listed = canonical.map((name) => rowsCat.find((c) => c.name === name) ?? rowsCat.find((c) => c.slug === slugify(name) || c.slug === slugify(`event ${name}`))).filter((c): c is (typeof rowsCat)[number] => !!c);
    const extra = rowsCat.filter((c) => c.featured && !listed.includes(c));
    // Canonical sports keep the brief's order and names (an older "Gym and Fitness" shows as "Gym & Fitness"); team-added ones follow.
    const named = listed.map((c) => ({ ...c, name: canonical.find((n) => n === c.name || slugify(n) === c.slug) ?? c.name }));
    const subcategories = [...named, ...extra.sort((a, b) => a.sortOrder - b.sortOrder)].map(({ featured: _f, sortOrder: _s, ...c }) => c);
    const rows = await discover({ section, categorySlug: category, country, q: str(req.query.q), viewer: req.auth });
    res.json({ section, subcategories, ...rows });
  }),
);

/* ------------------------------------------------------------------ */
/* Social & Nightlife                                                   */
/* ------------------------------------------------------------------ */

const gatheringSchema = z.object({
  title: z.string().trim().min(3, 'Give it a name.').max(100),
  description: z.string().trim().min(10, 'Describe it in a few words.').max(4000),
  categoryId: z.string().min(5, 'Choose a category.'),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date().optional(),
  countryCode: z.string().regex(/^[A-Za-z]{2}$/, 'Choose a country.'),
  city: z.string().trim().min(2, 'Which city?').max(80),
  area: z.string().trim().min(2, 'Which area or venue?').max(160),
  address: z.string().trim().max(300).optional(),
  capacity: z.coerce.number().int().min(2).max(100_000).optional(),
  entryRequirements: z.string().trim().max(500).optional(),
  ageRestriction: z.enum(['', '16+', '18+', '21+']).default(''),
  visibility: z.enum(['PUBLIC', 'PRIVATE', 'UNLISTED']).default('PUBLIC'),
  photos: z.array(PHOTO_URL).min(1, 'Add at least one photo.').max(3, 'Up to three photos.'),
  coverIndex: z.coerce.number().int().min(0).max(2).default(0),
  chatEnabled: z.boolean().default(false),
});

async function nightlifeCategory(id: string) {
  const c = await prisma.category.findFirst({ where: { id, experienceSection: 'NIGHTLIFE' } });
  if (!c) throw ApiError.badRequest('Choose a Social & Nightlife category.');
  return c;
}

/** Published at once, no prior approval. Moderated after publication (reports, hide, remove). */
xpMember.post(
  '/xp/gatherings',
  limiter,
  route(async (req, res) => {
    const input = gatheringSchema.parse(req.body);
    await nightlifeCategory(input.categoryId);
    if (input.startsAt.getTime() < Date.now() - 60_000) throw ApiError.badRequest('Choose a date and time in the future.');
    if (input.endsAt && input.endsAt <= input.startsAt) throw ApiError.badRequest('The end must be after the start.');
    const user = await prisma.user.findUnique({ where: { id: req.auth!.id }, select: { status: true } });
    if (user?.status !== 'ACTIVE') throw ApiError.forbidden('Your account cannot publish right now.');
    if ((await prisma.gathering.count({ where: { hostId: req.auth!.id, createdAt: { gt: new Date(Date.now() - 86_400_000) } } })) >= 5) throw ApiError.conflict('You have published several experiences today. Try again tomorrow.');
    const country = await prisma.country.findFirst({ where: { code: input.countryCode.toUpperCase() } });
    if (!country) throw ApiError.badRequest('Choose a country.');
    const city = await prisma.city.findFirst({ where: { countryId: country.id, name: textContains(input.city) } });
    let slug = slugify(input.title) || `experience-${shortCode(4).toLowerCase()}`;
    if (await prisma.gathering.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
    const g = await prisma.gathering.create({
      data: {
        slug, title: input.title, description: input.description, categoryId: input.categoryId, hostId: req.auth!.id,
        countryId: country.id, cityId: city?.id ?? null, area: city ? input.area : `${input.area}, ${input.city}`, address: input.address || null,
        startsAt: input.startsAt, endsAt: input.endsAt ?? null, capacity: input.capacity ?? null,
        entryRequirements: input.entryRequirements || null, ageRestriction: input.ageRestriction || null,
        visibility: input.visibility, shareCode: shortCode(10), photos: JSON.stringify(input.photos), coverIndex: Math.min(input.coverIndex, input.photos.length - 1), chatEnabled: input.chatEnabled,
      },
    });
    // The host is Going to their own experience.
    await prisma.gatheringRsvp.create({ data: { gatheringId: g.id, userId: req.auth!.id, status: 'GOING' } });
    res.status(201).json({ slug: g.slug, href: `/experiences/nightlife/${g.slug}${g.visibility === 'PUBLIC' ? '' : `?code=${g.shareCode}`}`, shareCode: g.shareCode });
  }),
);

const RSVP_COUNTED = ['GOING'];

async function loadGathering(slug: string, code: string | undefined, viewer: AuthUser | undefined, allowHidden = false) {
  const g = await prisma.gathering.findUnique({ where: { slug }, include: { host: { select: { id: true, name: true, username: true, avatarUrl: true, dateOfBirth: true } }, city: true, country: true } });
  if (!g) throw ApiError.notFound('That experience is not listed.');
  const staff = isStaff(viewer, 'experiences') || isStaff(viewer);
  const isHost = viewer?.id === g.hostId;
  if ((g.status === 'HIDDEN' || g.status === 'REMOVED') && !isHost && !staff && !allowHidden) throw ApiError.notFound('That experience is not available.');
  const rsvp = viewer ? await prisma.gatheringRsvp.findUnique({ where: { gatheringId_userId: { gatheringId: g.id, userId: viewer.id } } }) : null;
  // Private and unlisted experiences open with their link (or for guests already on the list).
  if (g.visibility !== 'PUBLIC' && !isHost && !staff && code !== g.shareCode && !rsvp) throw ApiError.notFound('That experience is not listed. Ask the host for the link.');
  // Age safety: the viewer's category decides which guests (and host) they may see. An experience
  // hosted by an under-16 is not shown at all to anyone who is not under 16 (signed-out included).
  const group = await viewerGroup(viewer?.id);
  const hostShown = isHost || staff || appearsTo(group, g.host.dateOfBirth);
  if (!hostShown && ageGroup(g.host.dateOfBirth) === 'UNDER16' && !rsvp) throw ApiError.notFound('That experience is not available.');
  return { g, staff, isHost, rsvp, group, hostShown };
}

/** Minimum age for a gathering's age restriction ("16+", "18+", "21+"), or null. */
function minimumAge(restriction: string | null | undefined) {
  const m = /^(\d{2})\+$/.exec(restriction ?? '');
  return m ? Number(m[1]) : null;
}

/** Refuses a place at an age-restricted gathering to members under the age, or without a valid date of birth. */
async function assertMeetsAgeRestriction(restriction: string | null | undefined, userId: string) {
  const min = minimumAge(restriction);
  if (min === null) return;
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { dateOfBirth: true } });
  const age = ageGroup(me?.dateOfBirth ?? null) === 'UNKNOWN' ? null : ageFrom(me!.dateOfBirth!);
  if (age === null) throw new ApiError(403, `This experience is for ages ${restriction} only. Add your date of birth in your profile first.`, 'dob_required');
  if (age < min) throw new ApiError(403, `This experience is for ages ${restriction} only.`, 'age_restricted');
}

xpPublic.get(
  '/xp/gatherings/:slug',
  route(async (req, res) => {
    const { g, staff, isHost, rsvp, group, hostShown } = await loadGathering(req.params.slug, str(req.query.code), req.auth);
    const viewerId = req.auth?.id;
    // Guests are filtered by the viewer's age category; a gathering is a single-category space, so
    // the host too sees only their own category (the team sees everyone). Suspended accounts, and
    // anyone blocked either way, are left out too, and an invisible website owner is neither a named
    // guest nor a named host.
    const hiddenOwners = staff ? [] : await ownersHiddenFrom(req.auth);
    const guestWhere: Prisma.UserWhereInput = staff ? {} : { AND: [appearsToWhere(group), await participantWhere(viewerId), { id: { notIn: hiddenOwners } }] };
    const [counts, updates, category, guests] = await Promise.all([
      prisma.gatheringRsvp.groupBy({ by: ['status'], where: { gatheringId: g.id }, _count: true }),
      prisma.gatheringUpdate.findMany({ where: { gatheringId: g.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
      g.categoryId ? prisma.category.findUnique({ where: { id: g.categoryId }, select: { name: true, slug: true } }) : null,
      // Guests are named to signed-in members only; a signed-out visitor gets the counts and no names or pictures.
      viewerId
        ? prisma.gatheringRsvp.findMany({ where: { gatheringId: g.id, status: 'GOING', OR: [{ user: { AND: [guestWhere], profileVisibility: { not: 'HIDDEN' } } }, { userId: viewerId }] }, include: { user: { select: { id: true, name: true, username: true, avatarUrl: true } } }, take: 60, orderBy: { createdAt: 'asc' } })
        : [],
    ]);
    const by = Object.fromEntries(counts.map((c) => [c.status, c._count]));
    const approved = rsvp?.status === 'GOING';
    // The exact address: host, staff and confirmed guests of a private experience; everyone for public/unlisted ones.
    const showAddress = isHost || staff || g.visibility !== 'PRIVATE' || approved;
    const list = photos(g.photos);
    const conv = g.chatEnabled ? await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: 'GATHERING', subjectId: g.id } } }) : null;
    if (req.auth && !isHost) void recordEngagement(req, 'EVENT', g.id, 'VIEW').catch(() => undefined);
    res.json({
      gathering: {
        id: g.id, slug: g.slug, title: g.title, description: g.description, category: category?.name ?? null, categorySlug: category?.slug ?? null,
        startsAt: g.startsAt, endsAt: g.endsAt, area: g.area, city: g.city?.name ?? null, country: g.country?.name ?? null,
        address: showAddress ? g.address : null, addressHidden: !showAddress && !!g.address,
        capacity: g.capacity, entryRequirements: g.entryRequirements, ageRestriction: g.ageRestriction, visibility: g.visibility,
        photos: list, cover: list[g.coverIndex] ?? list[0] ?? null, chatEnabled: g.chatEnabled, status: g.status,
        // A host of the other age category is not named (the page stays usable).
        host: hostShown && hiddenOwners.includes(g.hostId) ? { id: '', name: OWNER_ALIAS.name, username: null, avatarUrl: OWNER_ALIAS.avatarUrl } : hostShown ? { id: g.host.id, name: g.host.name, username: g.host.username, avatarUrl: g.host.avatarUrl } : { id: '', name: 'Host', username: null, avatarUrl: null },
        shareCode: isHost || staff ? g.shareCode : g.visibility === 'PUBLIC' ? null : str(req.query.code) ?? null,
      },
      counts: { going: by.GOING ?? 0, maybe: by.MAYBE ?? 0, notGoing: by.NOT_GOING ?? 0, requested: isHost || staff ? by.REQUESTED ?? 0 : undefined, waitlist: by.WAITLIST ?? 0 },
      guests: guests.map((r) => ({ id: r.user.id, name: r.user.name, username: r.user.username, avatarUrl: r.user.avatarUrl })),
      updates: updates.map((u) => ({ id: u.id, body: u.body, createdAt: u.createdAt })),
      viewer: req.auth ? { rsvp: rsvp?.status ?? null, notify: rsvp?.notify ?? true, isHost, isStaff: staff, chatId: conv?.id ?? null } : null,
    });
  }),
);

/** Social & Nightlife cards (public only); "mine" for a host's own and the ones they answered. */
xpMember.get(
  '/xp/my-gatherings',
  route(async (req, res) => {
    const rows = await prisma.gathering.findMany({ where: { OR: [{ hostId: req.auth!.id }, { rsvps: { some: { userId: req.auth!.id, status: { in: ['GOING', 'MAYBE', 'REQUESTED', 'WAITLIST'] } } } }] }, orderBy: { startsAt: 'desc' }, take: 60 });
    res.json({ items: rows.map((g) => ({ slug: g.slug, title: g.title, startsAt: g.startsAt, status: g.status, visibility: g.visibility, hosting: g.hostId === req.auth!.id, cover: photos(g.photos)[g.coverIndex] ?? null })) });
  }),
);

/**
 * Going / Maybe / Can't go. One answer per member, changeable. Going is
 * held to the capacity (waiting list when full); private experiences need
 * the host's approval (REQUESTED until then). Only GOING counts as going.
 */
xpMember.post(
  '/xp/gatherings/:slug/rsvp',
  route(async (req, res) => {
    const input = z.object({ status: z.enum(['GOING', 'MAYBE', 'NOT_GOING']), notify: z.boolean().optional(), code: z.string().max(20).optional() }).parse(req.body);
    const { g, isHost } = await loadGathering(req.params.slug, input.code, req.auth);
    if (g.status !== 'PUBLISHED') throw ApiError.conflict(g.status === 'CANCELLED' ? 'This experience was cancelled.' : 'This experience is not open.');
    if ((g.endsAt ?? g.startsAt).getTime() < Date.now()) throw ApiError.conflict('This experience has already happened.');
    if (isHost) throw ApiError.badRequest('You are the host.');
    // The host's age restriction is enforced first (it is shown on the page, so it reveals nothing): no Going or Maybe below the age, or without a valid date of birth.
    if (input.status !== 'NOT_GOING') await assertMeetsAgeRestriction(g.ageRestriction, req.auth!.id);
    // Age safety: a gathering belongs to its host's age category (single-category member space).
    // Nobody from the other category, and nobody inside the pause after a change of category, can
    // answer Going or Maybe; the refusal matches a gathering that is not available.
    if (input.status !== 'NOT_GOING') await assertSpaceAdmits(g.hostId, req.auth!.id, () => ApiError.notFound('That experience is not available.'), { type: 'GATHERING', id: g.id });
    // Repair 5 (D-5): lock the gathering row first, then read this member's answer,
    // count and write, so simultaneous answers cannot pass the capacity. When places
    // free up, as many people as there are free places move up from the waiting
    // list, inside the same transaction.
    let status: string = input.status;
    const { result, before, promoted } = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        status = input.status;
        await tx.gathering.updateMany({ where: { id: g.id }, data: { updatedAt: new Date() } });
        const mine = await tx.gatheringRsvp.findUnique({ where: { gatheringId_userId: { gatheringId: g.id, userId: req.auth!.id } } });
        if (input.status === 'GOING') {
          if (g.visibility === 'PRIVATE' && mine?.status !== 'GOING') status = 'REQUESTED';
          else if (g.capacity && mine?.status !== 'GOING') {
            const going = await tx.gatheringRsvp.count({ where: { gatheringId: g.id, status: 'GOING' } });
            if (going >= g.capacity) status = 'WAITLIST';
          }
        }
        const row = await tx.gatheringRsvp.upsert({ where: { gatheringId_userId: { gatheringId: g.id, userId: req.auth!.id } }, create: { gatheringId: g.id, userId: req.auth!.id, status, notify: input.notify ?? true }, update: { status, ...(input.notify !== undefined ? { notify: input.notify } : {}) } });
        const moved: string[] = [];
        if (mine?.status === 'GOING' && status !== 'GOING' && g.capacity) {
          const going = await tx.gatheringRsvp.count({ where: { gatheringId: g.id, status: 'GOING' } });
          const waiting = await tx.gatheringRsvp.findMany({ where: { gatheringId: g.id, status: 'WAITLIST' }, orderBy: { updatedAt: 'asc' }, take: Math.max(0, g.capacity - going) });
          for (const next of waiting) {
            const up = await tx.gatheringRsvp.updateMany({ where: { id: next.id, status: 'WAITLIST' }, data: { status: 'GOING' } });
            if (up.count === 1) moved.push(next.userId);
          }
        }
        return { result: row, before: mine, promoted: moved };
      }),
    );
    for (const userId of promoted) {
      await notify({ userId, type: 'ANNOUNCEMENT', title: `You're in: ${g.title}`, body: 'A place opened up.', link: `/experiences/nightlife/${g.slug}` });
    }
    if (status === 'REQUESTED') await notify({ userId: g.hostId, type: 'INVITATION', title: `${req.auth!.name} wants to come to ${g.title}`, body: 'Approve or decline in your guest list.', link: `/experiences/nightlife/${g.slug}` });
    if (status === 'GOING') void recordEngagement(req, 'EVENT', g.id, 'REGISTER').catch(() => undefined);
    // Leaving the guest list leaves the chat (history kept) and its live channel at once.
    if (status !== 'GOING' && before?.status === 'GOING') {
      const { leaveSubjectChat } = await import('../services/subjectChat');
      await leaveSubjectChat('GATHERING', g.id, req.auth!.id);
    }
    res.json({ status: result.status, notify: result.notify });
  }),
);

async function hostOrStaff(slug: string, auth: AuthUser) {
  const g = await prisma.gathering.findUnique({ where: { slug } });
  if (!g) throw ApiError.notFound();
  if (g.hostId !== auth.id && !isStaff(auth, 'experiences') && !isStaff(auth)) throw ApiError.forbidden('Only the host can do that.');
  return g;
}

/** The host's guest list: approve or decline private requests. */
xpMember.get(
  '/xp/gatherings/:slug/guests',
  route(async (req, res) => {
    const g = await hostOrStaff(req.params.slug, req.auth!);
    // The host sees only guests of their own category (the team sees everyone).
    const staffView = isStaff(req.auth, 'experiences') || isStaff(req.auth);
    const rows = await prisma.gatheringRsvp.findMany({ where: { gatheringId: g.id, ...(staffView ? {} : { user: await rosterWhere(req.auth!.id) }) }, include: { user: { select: { id: true, name: true, username: true, avatarUrl: true } } }, orderBy: { createdAt: 'asc' } });
    res.json({ items: rows.map((r) => ({ userId: r.user.id, name: r.user.name, username: r.user.username, avatarUrl: r.user.avatarUrl, status: r.status })) });
  }),
);

xpMember.post(
  '/xp/gatherings/:slug/guests/:userId',
  route(async (req, res) => {
    const { approve } = z.object({ approve: z.boolean() }).parse(req.body);
    const g = await hostOrStaff(req.params.slug, req.auth!);
    const row = await prisma.gatheringRsvp.findUnique({ where: { gatheringId_userId: { gatheringId: g.id, userId: req.params.userId } } });
    if (!row || !['REQUESTED', 'WAITLIST'].includes(row.status)) throw ApiError.notFound('No request from that member.');
    if (approve && !(await spaceAdmits(g.hostId, row.userId, { type: 'GATHERING', id: g.id }))) throw ApiError.notFound('No request from that member.');
    if (approve) await assertMeetsAgeRestriction(g.ageRestriction, row.userId).catch(() => { throw ApiError.conflict(`This member cannot be approved: the experience is for ages ${g.ageRestriction} only.`); });
    // Repair 5 (D-5): the capacity check and the change run under the gathering's lock,
    // and only a request still waiting is changed, so two approvals cannot pass the limit.
    const changed = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        await tx.gathering.updateMany({ where: { id: g.id }, data: { updatedAt: new Date() } });
        if (approve && g.capacity && (await tx.gatheringRsvp.count({ where: { gatheringId: g.id, status: 'GOING' } })) >= g.capacity) throw ApiError.conflict('The experience is full.');
        return (await tx.gatheringRsvp.updateMany({ where: { id: row.id, status: { in: ['REQUESTED', 'WAITLIST'] } }, data: { status: approve ? 'GOING' : 'DECLINED' } })).count === 1;
      }),
    );
    if (!changed) return res.json({ ok: true });
    await notify({ userId: row.userId, type: 'ANNOUNCEMENT', title: approve ? `You're on the list: ${g.title}` : `Not this time: ${g.title}`, body: approve ? 'The host approved you. The address is now on the page.' : 'The host could not take your request.', link: `/experiences/nightlife/${g.slug}` });
    res.json({ ok: true });
  }),
);

const editSchema = gatheringSchema.partial().extend({ status: z.enum(['PUBLISHED', 'CANCELLED']).optional() });

/** Host edits or cancels; history and answers are kept. Guests who opted in are told. */
xpMember.patch(
  '/xp/gatherings/:slug',
  route(async (req, res) => {
    const g = await hostOrStaff(req.params.slug, req.auth!);
    const input = editSchema.parse(req.body);
    if (input.categoryId) await nightlifeCategory(input.categoryId);
    const data: Record<string, unknown> = {};
    for (const k of ['title', 'description', 'categoryId', 'startsAt', 'endsAt', 'area', 'address', 'capacity', 'entryRequirements', 'visibility', 'chatEnabled'] as const) if (input[k] !== undefined) data[k] = input[k];
    if (input.ageRestriction !== undefined) data.ageRestriction = input.ageRestriction || null;
    if (input.photos) { data.photos = JSON.stringify(input.photos); data.coverIndex = Math.min(input.coverIndex ?? g.coverIndex, input.photos.length - 1); }
    else if (input.coverIndex !== undefined) data.coverIndex = Math.min(input.coverIndex, photos(g.photos).length - 1);
    if (input.status && g.status !== 'HIDDEN' && g.status !== 'REMOVED') data.status = input.status;
    await prisma.gathering.update({ where: { id: g.id }, data });
    if (input.status === 'CANCELLED' || input.startsAt || input.area || input.address) {
      const guests = await prisma.gatheringRsvp.findMany({ where: { gatheringId: g.id, notify: true, status: { in: ['GOING', 'MAYBE', 'REQUESTED', 'WAITLIST'] }, userId: { not: g.hostId } }, select: { userId: true } });
      await notifyMany(guests.map((x) => x.userId), { type: 'EVENT_CHANGE', title: input.status === 'CANCELLED' ? `Cancelled: ${g.title}` : `Changed: ${g.title}`, body: input.status === 'CANCELLED' ? 'The host cancelled this experience.' : 'The time or place changed. Check the details.', link: `/experiences/nightlife/${g.slug}` });
    }
    res.json({ ok: true });
  }),
);

/** Updates from the host, shown on the page and sent to guests who asked for them. */
xpMember.post(
  '/xp/gatherings/:slug/updates',
  route(async (req, res) => {
    const { body } = z.object({ body: z.string().trim().min(2).max(1000) }).parse(req.body);
    const g = await hostOrStaff(req.params.slug, req.auth!);
    const u = await prisma.gatheringUpdate.create({ data: { gatheringId: g.id, authorId: req.auth!.id, body } });
    const guests = await prisma.gatheringRsvp.findMany({ where: { gatheringId: g.id, notify: true, status: { in: ['GOING', 'MAYBE'] }, userId: { not: g.hostId } }, select: { userId: true } });
    await notifyMany(guests.map((x) => x.userId), { type: 'EVENT_CHANGE', title: `Update: ${g.title}`, body: shortenText(body, 140), link: `/experiences/nightlife/${g.slug}` });
    res.status(201).json({ id: u.id });
  }),
);

/** Report an experience or its host. Reviewed by moderators after publication. */
xpMember.post(
  '/xp/gatherings/:slug/report',
  limiter,
  route(async (req, res) => {
    const input = z.object({ about: z.enum(['LISTING', 'HOST']), reason: z.string().trim().min(3).max(120), details: z.string().trim().max(2000).optional() }).parse(req.body);
    const g = await prisma.gathering.findUnique({ where: { slug: req.params.slug } });
    if (!g) throw ApiError.notFound();
    const { report, duplicate } = await fileReport({ reporterId: req.auth!.id, targetType: input.about === 'HOST' ? 'USER' : 'GATHERING', targetId: input.about === 'HOST' ? g.hostId : g.id, reason: input.reason, details: `${input.details ?? ''}${input.about === 'HOST' ? `\n(Host of “${g.title}”, /experiences/nightlife/${g.slug})` : ''}`.trim() });
    if (duplicate) return void res.json({ ok: true, alreadyReported: true, message: ALREADY_REPORTED });
    // A-2: the same people as before hear (experiences.view), now as a safety alert that can be marked urgent;
    // a report about the host is also a report about a member, so the moderators hear too. One alert each.
    void alertNewReport(report, { subjectUserId: g.hostId, permissions: input.about === 'HOST' ? ['experiences.view', 'reviews.view'] : ['experiences.view'], link: '/admin/experiences?tab=nightlife' });
    res.status(201).json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Admin (Enhakkore Admin Dashboard)                                    */
/* ------------------------------------------------------------------ */

function needStaff(auth: AuthUser, scope = 'communities') {
  if (!isStaff(auth, scope) && !(scope !== 'communities' && isStaff(auth))) throw ApiError.forbidden('You do not have permission for that.');
}

xpAdmin.get(
  '/xp/suggestions',
  route(async (req, res) => {
    needStaff(req.auth!);
    const rows = await prisma.communitySuggestion.findMany({ where: str(req.query.status) ? { status: str(req.query.status) } : {}, include: { user: { select: { name: true, username: true } }, country: { select: { name: true, code: true } } }, orderBy: { createdAt: 'desc' }, take: 200 });
    res.json({ items: rows.map((s) => ({ id: s.id, section: s.section, interest: s.interest, name: s.name, country: s.country?.name ?? null, countryCode: s.country?.code ?? null, reason: s.reason, details: s.details, status: s.status, reviewNote: s.reviewNote, createdAt: s.createdAt, by: s.user.username ? `@${s.user.username}` : s.user.name, communityId: s.communityId })) });
  }),
);

/** Accept (creates the main community, owned by the Enhakkore account), reject or mark duplicate. */
xpAdmin.post(
  '/xp/suggestions/:id',
  route(async (req, res) => {
    needStaff(req.auth!);
    const input = z.object({ decision: z.enum(['ACCEPT', 'REJECT', 'DUPLICATE']), note: z.string().trim().max(500).optional(), categoryId: z.string().optional(), name: z.string().trim().min(3).max(100).optional() }).parse(req.body);
    const s = await prisma.communitySuggestion.findUnique({ where: { id: req.params.id }, include: { country: true } });
    if (!s || s.status !== 'PENDING') throw ApiError.notFound('That suggestion is not waiting for review.');
    let communityId: string | null = null;
    if (input.decision === 'ACCEPT') {
      const owner = await ownerAccount(req.auth!.id);
      const name = input.name ?? s.name;
      if (await prisma.community.findFirst({ where: { kind: 'COMMUNITY', parentId: null, ...(s.countryId ? { countryId: s.countryId } : { scope: 'GLOBAL' }), name: textContains(name), status: { not: 'ARCHIVED' } } })) throw ApiError.conflict('That community already exists.');
      const category = input.categoryId
        ? await prisma.category.findUnique({ where: { id: input.categoryId } })
        : s.section === 'GAMING'
          ? await prisma.category.findFirst({ where: { kind: 'GAME', name: textContains(s.interest) } })
          : await prisma.category.findFirst({ where: { experienceSection: s.section, name: textContains(s.interest) } });
      let slug = slugify(name) || `community-${shortCode(4).toLowerCase()}`;
      if (await prisma.community.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
      const c = await prisma.community.create({ data: { slug, name, summary: shortenText(s.reason, 300), kind: 'COMMUNITY', official: true, categoryId: category?.id ?? null, countryId: s.countryId, scope: s.countryId ? 'COUNTRY' : 'GLOBAL', status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: false, accessType: 'FREE', createdById: owner, members: { create: { userId: owner, role: 'OWNER', status: 'ACTIVE' } } } });
      communityId = c.id;
      await notify({ userId: s.userId, type: 'ANNOUNCEMENT', title: `Your suggestion is live: ${c.name}`, body: 'Join it and start a group.', link: `/experiences/communities/${c.slug}` });
    } else {
      await notify({ userId: s.userId, type: 'ANNOUNCEMENT', title: input.decision === 'DUPLICATE' ? `Already covered: ${s.name}` : `Suggestion reviewed: ${s.name}`, body: input.note ?? (input.decision === 'DUPLICATE' ? 'A community for this already exists or is planned.' : 'The team decided not to create it for now.'), link: '/experiences' });
    }
    await prisma.communitySuggestion.update({ where: { id: s.id }, data: { status: input.decision === 'ACCEPT' ? 'ACCEPTED' : input.decision === 'REJECT' ? 'REJECTED' : 'DUPLICATE', reviewNote: input.note ?? null, reviewedById: req.auth!.id, reviewedAt: new Date(), communityId } });
    await audit(req, { action: 'COMMUNITY_SUGGESTION', entityType: 'CommunitySuggestion', entityId: s.id, summary: `${input.decision} suggestion “${s.name}”` });
    res.json({ ok: true, communityId });
  }),
);

/** Communities for the dashboard: main communities with their groups and team. */
xpAdmin.get(
  '/xp/communities',
  route(async (req, res) => {
    needStaff(req.auth!);
    const q = str(req.query.q);
    const rows = await prisma.community.findMany({ where: { kind: { in: ['COMMUNITY', 'GROUP'] }, ...(str(req.query.parent) ? { parentId: str(req.query.parent) } : { parentId: null, kind: 'COMMUNITY' }), ...(q ? { name: textContains(q) } : {}) }, select: { ...COMMUNITY_SELECT, createdById: true, description: true }, orderBy: [{ name: 'asc' }], take: 400 });
    res.json({ items: rows.map((r) => ({ ...communityCard(r), status: r.status, createdById: r.createdById, description: r.description })) });
  }),
);

/** Suspend, restore or archive a community or group (staff only). */
xpAdmin.post(
  '/xp/communities/:slug/status',
  route(async (req, res) => {
    needStaff(req.auth!);
    const { status, reason } = z.object({ status: z.enum(['PUBLISHED', 'RESTRICTED', 'SUSPENDED', 'ARCHIVED']), reason: z.string().trim().max(500).optional() }).parse(req.body);
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug } });
    if (!c) throw ApiError.notFound();
    await prisma.community.update({ where: { id: c.id }, data: { status, moderationReason: reason ?? null } });
    await audit(req, { action: 'COMMUNITY_STATUS', entityType: 'Community', entityId: c.id, summary: `${c.name}: ${c.status} → ${status}`, before: { status: c.status }, after: { status, reason } });
    res.json({ ok: true });
  }),
);

/** Add a member to a role by username (e.g. appoint a community admin). */
xpAdmin.post(
  '/xp/communities/:slug/appoint',
  route(async (req, res) => {
    needStaff(req.auth!);
    const input = z.object({ username: z.string().trim().min(2).max(40), role: z.enum(['ADMIN', 'MODERATOR']) }).parse(req.body);
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug } });
    if (!c) throw ApiError.notFound();
    const user = await prisma.user.findFirst({ where: { username: input.username.replace(/^@/, '').toLowerCase(), status: 'ACTIVE' } });
    if (!user) throw ApiError.notFound('No active member with that username.');
    // Appointing never bypasses the space's own rules: not the owner's place, not a
    // removed or banned member, and not someone the space's age category refuses.
    const existing = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: user.id } }, select: { role: true, status: true } });
    if (existing?.role === 'OWNER') throw ApiError.conflict('This member owns this space, so their role cannot be changed here.');
    if (existing && ['REMOVED', 'BANNED', 'DECLINED'].includes(existing.status)) throw ApiError.conflict('This member was removed from this space. They must be allowed back before they can be appointed.');
    await assertSpaceAdmits(await communitySpaceHost(c), user.id, () => ApiError.conflict('This member cannot be added to this space because of its age rules.'), { type: 'COMMUNITY', id: c.id });
    await prisma.communityMember.upsert({ where: { communityId_userId: { communityId: c.id, userId: user.id } }, create: { communityId: c.id, userId: user.id, role: input.role, status: 'ACTIVE' }, update: { role: input.role, status: 'ACTIVE' } });
    await audit(req, { action: 'COMMUNITY_ROLE', entityType: 'Community', entityId: c.id, summary: `Appointed @${user.username} as ${input.role} of ${c.name}` });
    await notify({ userId: user.id, type: 'ANNOUNCEMENT', title: `You are now a ${input.role.toLowerCase()} of ${c.name}`, body: 'Appointed by Enhakkore.', link: `/experiences/communities/${c.slug}` });
    res.json({ ok: true });
  }),
);

/* Clubs and leagues */

const clubSchema = z.object({
  name: z.string().trim().min(2).max(120),
  countryCode: z.string().regex(/^[A-Za-z]{2}$/).optional().or(z.literal('')),
  sportId: z.string().optional().or(z.literal('')),
  logoUrl: PHOTO_URL.optional().or(z.literal('')),
  description: z.string().trim().max(4000).optional(),
  website: z.string().trim().url().max(300).optional().or(z.literal('')),
  founded: z.coerce.number().int().min(1800).max(2100).optional(),
  stadium: z.string().trim().max(160).optional(),
  verified: z.boolean().default(false),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).default('DRAFT'),
  leagues: z.array(z.string()).max(10).default([]),
});

xpAdmin.get(
  '/xp/clubs',
  route(async (req, res) => {
    needStaff(req.auth!);
    const rows = await prisma.club.findMany({ include: { country: { select: { name: true, code: true } }, leagues: { include: { league: { select: { slug: true, shortName: true, name: true } } } }, _count: { select: { communities: true } } }, orderBy: { name: 'asc' } });
    res.json({ items: rows.map((c) => ({ id: c.id, slug: c.slug, name: c.name, country: c.country?.name ?? null, countryCode: c.country?.code ?? null, verified: c.verified, status: c.status, logoUrl: c.logoUrl, sportId: c.sportId, description: c.description, website: c.website, founded: c.founded, stadium: c.stadium, leagues: c.leagues.map((l) => l.league.slug), supporterCommunities: c._count.communities })) });
  }),
);

/** The safety filter's removals (sexual content in communities and groups). */
xpAdmin.get(
  '/xp/safety',
  route(async (req, res) => {
    needStaff(req.auth!);
    const rows = await prisma.moderationStrike.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { user: { select: { name: true, username: true } } } });
    const convs = await prisma.conversation.findMany({ where: { id: { in: rows.map((r) => r.conversationId).filter((x): x is string => !!x) } }, select: { id: true, title: true } });
    res.json({ imageCheck: imageCheckAvailable(), items: rows.map((r) => ({ id: r.id, at: r.createdAt, reason: r.reason, member: r.user.username ? `@${r.user.username}` : r.user.name, chat: convs.find((c) => c.id === r.conversationId)?.title ?? null })) });
  }),
);

/** Worldwide club communities, imported from the sports database a few leagues at a time. */
xpAdmin.get(
  '/xp/world-clubs',
  route(async (req, res) => {
    needStaff(req.auth!);
    const s = await worldClubsState();
    const [clubs, communities] = await Promise.all([prisma.club.count({ where: { externalId: { not: null } } }), prisma.community.count({ where: { clubId: { not: null }, scope: 'GLOBAL', kind: 'COMMUNITY' } })]);
    res.json({ sports: s.sports, allSports: Object.keys(TEAM_SPORTS), leaguesDone: s.done, leaguesLeft: s.queue.length, loaded: s.loaded, clubs, communities, logos: s.logos, lastRunAt: s.lastRunAt ?? null, lastError: s.lastError ?? null, paidKey: !!paidSportsDbKey() });
  }),
);
xpAdmin.put(
  '/xp/world-clubs',
  route(async (req, res) => {
    needStaff(req.auth!, 'communities');
    const { sports } = z.object({ sports: z.array(z.string()).max(30) }).parse(req.body);
    await setWorldClubSports(sports);
    await audit(req, { action: 'WORLD_CLUBS_SPORTS', entityType: 'Setting', entityId: 'clubs.world', summary: `World club sports: ${sports.join(', ')}` });
    res.json({ ok: true });
  }),
);
xpAdmin.post(
  '/xp/world-clubs/run',
  route(async (req, res) => {
    needStaff(req.auth!, 'communities');
    const s = await runWorldClubsOnce(2);
    res.json({ leaguesDone: s.done, leaguesLeft: s.queue.length, clubs: s.clubs, communities: s.communities, lastError: s.lastError ?? null });
  }),
);

async function saveClub(id: string | null, input: z.infer<typeof clubSchema>, actor: AuthUser) {
  const country = input.countryCode ? await prisma.country.findFirst({ where: { code: input.countryCode.toUpperCase() } }) : null;
  const leagues = await prisma.league.findMany({ where: { slug: { in: input.leagues } } });
  const data = { name: input.name, countryId: country?.id ?? null, sportId: input.sportId || null, logoUrl: input.logoUrl || null, description: input.description ?? null, website: input.website || null, founded: input.founded ?? null, stadium: input.stadium ?? null, verified: input.verified, status: input.status };
  let club;
  if (id) club = await prisma.club.update({ where: { id }, data });
  else {
    let slug = slugify(input.name) || `club-${shortCode(4).toLowerCase()}`;
    if (await prisma.club.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
    club = await prisma.club.create({ data: { ...data, slug, createdById: actor.id } });
  }
  await prisma.clubLeague.deleteMany({ where: { clubId: club.id } });
  for (const l of leagues) await prisma.clubLeague.create({ data: { clubId: club.id, leagueId: l.id } });
  return club;
}

xpAdmin.post(
  '/xp/clubs',
  route(async (req, res) => {
    needStaff(req.auth!);
    const club = await saveClub(null, clubSchema.parse(req.body), req.auth!);
    await audit(req, { action: 'CLUB_CREATE', entityType: 'Club', entityId: club.id, summary: `Added club ${club.name}` });
    res.status(201).json({ id: club.id, slug: club.slug });
  }),
);

xpAdmin.patch(
  '/xp/clubs/:id',
  route(async (req, res) => {
    needStaff(req.auth!);
    const before = await prisma.club.findUnique({ where: { id: req.params.id } });
    if (!before) throw ApiError.notFound();
    const club = await saveClub(before.id, clubSchema.parse(req.body), req.auth!);
    await audit(req, { action: 'CLUB_UPDATE', entityType: 'Club', entityId: club.id, summary: `Updated club ${club.name}`, before: { verified: before.verified, status: before.status }, after: { verified: club.verified, status: club.status } });
    res.json({ ok: true });
  }),
);

/**
 * A club's worldwide supporter community ("<Club> Fans Worldwide", owned by
 * the Enhakkore account) with country groups. Not an official club page:
 * the page says so unless the club has given permission.
 */
xpAdmin.post(
  '/xp/clubs/:id/supporters',
  route(async (req, res) => {
    needStaff(req.auth!);
    const input = z.object({ name: z.string().trim().min(3).max(120).optional(), countries: z.array(z.string().regex(/^[A-Za-z]{2}$/)).max(60).default([]) }).parse(req.body);
    const club = await prisma.club.findUnique({ where: { id: req.params.id } });
    if (!club) throw ApiError.notFound();
    const owner = await ownerAccount(req.auth!.id);
    const name = input.name ?? `${club.name} Fans Worldwide`;
    let main = await prisma.community.findFirst({ where: { clubId: club.id, parentId: null } });
    if (!main) {
      let slug = slugify(name) || `fans-${shortCode(4).toLowerCase()}`;
      if (await prisma.community.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
      main = await prisma.community.create({ data: { slug, name, summary: `Supporters of ${club.name} around the world. A fan community on Enhakkore, not an official club page.`, kind: 'COMMUNITY', scope: 'GLOBAL', official: true, clubId: club.id, categoryId: club.sportId, coverImage: club.logoUrl, status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: false, accessType: 'FREE', createdById: owner, members: { create: { userId: owner, role: 'OWNER', status: 'ACTIVE' } } } });
    }
    let created = 0;
    for (const code of input.countries) {
      const country = await prisma.country.findFirst({ where: { code: code.toUpperCase() } });
      if (!country) continue;
      const gname = `${country.name} ${club.name} Fans`;
      if (await prisma.community.findFirst({ where: { parentId: main.id, countryId: country.id } })) continue;
      let slug = slugify(gname);
      if (await prisma.community.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
      await prisma.community.create({ data: { slug, name: gname, summary: `${club.name} supporters in ${country.name}.`, kind: 'GROUP', parentId: main.id, clubId: club.id, categoryId: club.sportId, countryId: country.id, region: country.name, status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: true, accessType: 'FREE', createdById: owner, members: { create: { userId: owner, role: 'OWNER', status: 'ACTIVE' } } } });
      created += 1;
    }
    await audit(req, { action: 'CLUB_SUPPORTERS', entityType: 'Club', entityId: club.id, summary: `Supporter community for ${club.name} (+${created} country groups)` });
    res.json({ slug: main.slug, created });
  }),
);

/* Social & Nightlife moderation */

xpAdmin.get(
  '/xp/gatherings',
  route(async (req, res) => {
    needStaff(req.auth!, 'experiences');
    const rows = await prisma.gathering.findMany({ where: str(req.query.status) ? { status: str(req.query.status) } : {}, include: { host: { select: { name: true, username: true } }, _count: { select: { rsvps: { where: { status: 'GOING' } } } } }, orderBy: { createdAt: 'desc' }, take: 200 });
    const reports = await prisma.report.groupBy({ by: ['targetId'], where: { targetType: 'GATHERING', targetId: { in: rows.map((r) => r.id) } }, _count: true });
    const rc = new Map(reports.map((r) => [r.targetId, r._count]));
    res.json({ items: rows.map((g) => ({ slug: g.slug, title: g.title, status: g.status, visibility: g.visibility, startsAt: g.startsAt, host: g.host.username ? `@${g.host.username}` : g.host.name, hostId: g.hostId, going: g._count.rsvps, reports: rc.get(g.id) ?? 0, moderationNote: g.moderationNote })) });
  }),
);

xpAdmin.post(
  '/xp/gatherings/:slug/moderate',
  route(async (req, res) => {
    needStaff(req.auth!, 'experiences');
    const input = z.object({ status: z.enum(['PUBLISHED', 'HIDDEN', 'REMOVED']), note: z.string().trim().max(500).optional() }).parse(req.body);
    const g = await prisma.gathering.findUnique({ where: { slug: req.params.slug } });
    if (!g) throw ApiError.notFound();
    await prisma.gathering.update({ where: { id: g.id }, data: { status: input.status, moderationNote: input.note ?? null } });
    await audit(req, { action: 'GATHERING_MODERATE', entityType: 'Gathering', entityId: g.id, summary: `${g.title}: ${g.status} → ${input.status}`, after: input });
    if (input.status !== 'PUBLISHED') await notify({ userId: g.hostId, type: 'ANNOUNCEMENT', title: `${input.status === 'HIDDEN' ? 'Hidden' : 'Removed'}: ${g.title}`, body: input.note ?? 'It broke the community guidelines.', link: '/legal/community' });
    res.json({ ok: true });
  }),
);

/* Default communities: progress, countries, run now */

xpAdmin.get(
  '/xp/defaults',
  route(async (req, res) => {
    needStaff(req.auth!);
    const state = await defaultsState();
    const [communities, groups] = await Promise.all([prisma.community.count({ where: { defaultKey: { not: null }, kind: 'COMMUNITY' } }), prisma.community.count({ where: { defaultKey: { not: null }, kind: 'GROUP' } })]);
    res.json({ countries: state.countries, done: Object.keys(state.done).length, total: state.countries.length * DEFAULT_COMMUNITIES.length, communities, groups, lastRunAt: state.lastRunAt ?? null, lastError: state.lastError ?? null });
  }),
);

xpAdmin.put(
  '/xp/defaults',
  route(async (req, res) => {
    needStaff(req.auth!);
    const { countries } = z.object({ countries: z.array(z.string().regex(/^[A-Za-z]{2}$/)).min(1).max(60) }).parse(req.body);
    const valid = [...new Set(countries.map((c) => c.toUpperCase()))].filter((c) => COUNTRIES.some((x) => x.code === c));
    const state = await defaultsState();
    await writeJsonSetting(DEFAULTS_KEY, { ...state, countries: valid });
    await audit(req, { action: 'COMMUNITY_DEFAULTS', entityType: 'Setting', entityId: DEFAULTS_KEY, summary: `Default community countries: ${valid.join(', ')}` });
    res.json({ countries: valid });
  }),
);

xpAdmin.post(
  '/xp/defaults/run',
  route(async (req, res) => {
    needStaff(req.auth!);
    res.json({ result: await runDefaultCommunitiesOnce(6), global: await runGlobalCommunitiesOnce(12) });
  }),
);

/** The team sets (or clears) a community's cover photo and its credit. */
xpAdmin.post(
  '/xp/communities/:slug/cover',
  route(async (req, res) => {
    needStaff(req.auth!);
    const input = z.object({ url: PHOTO_URL.or(z.literal('')), credit: z.string().trim().max(300).optional() }).parse(req.body);
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug } });
    if (!c) throw ApiError.notFound();
    await prisma.community.update({ where: { id: c.id }, data: { coverImage: input.url || null, coverCredit: input.url ? input.credit ?? null : null } });
    await audit(req, { action: 'COMMUNITY_COVER', entityType: 'Community', entityId: c.id, summary: `Cover photo ${input.url ? 'set' : 'cleared'} for ${c.name}` });
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Activities directory (Sports & Fitness → Activities)                 */
/* ------------------------------------------------------------------ */

/**
 * A picked day (YYYY-MM-DD) as the moment it starts in East Africa Time, the
 * product's day, as Discover and Explore read dates. Anything else is read as given.
 */
const eatDayStart = (v: string) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00+03:00` : v);

/**
 * The continuous activities list: All, Upcoming, Following (hosted by people
 * you follow or by groups you are in), country, sport and dates. Real records
 * only; counts are approved participants. A picked day runs from 00:00 to
 * 23:59:59.999 East Africa Time: read as a UTC day it ran from 03:00 to 02:59
 * the next night, so activities between midnight and 3am were listed a day early.
 */
xpPublic.get(
  '/xp/activities',
  route(async (req, res) => {
    const pageSize = Math.min(48, Number(req.query.pageSize) || 24);
    const page = Math.max(1, Number(req.query.page) || 1);
    const now = new Date();
    const filter = str(req.query.filter) ?? 'all';
    const section = str(req.query.section) ?? 'SPORTS';
    const from = str(req.query.from) ? eatDayStart(str(req.query.from)!) : null;
    const to = str(req.query.to) ? new Date(eatDayStart(str(req.query.to)!).getTime() + 86_400_000 - 1) : null;
    const and: Record<string, unknown>[] = [
      { status: { in: ['PUBLISHED', 'FULL', 'PAUSED', 'COMPLETED'] }, isDemo: false },
      { category: { experienceSection: section, ...(str(req.query.category) ? { slug: str(req.query.category) } : {}) } },
    ];
    if (str(req.query.country)) and.push({ country: { code: str(req.query.country)!.toUpperCase() } });
    if (str(req.query.q)) and.push({ OR: [{ title: textContains(str(req.query.q)!) }, { meetingPoint: textContains(str(req.query.q)!) }, { description: textContains(str(req.query.q)!) }] });
    if (filter === 'upcoming') and.push({ OR: [{ startsAt: { gte: now } }, { scheduleType: { in: ['RECURRING', 'ONGOING'] } }], status: { in: ['PUBLISHED', 'FULL', 'PAUSED'] } });
    else and.push({ OR: [{ startsAt: null }, { startsAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } }, { scheduleType: { in: ['RECURRING', 'ONGOING'] } }] });
    if (from || to) and.push({ startsAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } });
    if (filter === 'following') {
      if (!req.auth) return res.json({ items: [], hasMore: false, needsSignIn: true });
      const [follows, groups] = await Promise.all([
        prisma.follow.findMany({ where: { followerId: req.auth.id }, select: { followingId: true } }),
        prisma.communityMember.findMany({ where: { userId: req.auth.id, status: 'ACTIVE' }, select: { communityId: true } }),
      ]);
      and.push({ OR: [{ organiserUserId: { in: follows.map((f) => f.followingId) } }, { communityId: { in: groups.map((g) => g.communityId) } }] });
    }
    const rows = await prisma.activity.findMany({
      where: { visibility: 'PUBLIC', AND: and },
      include: { category: { select: { name: true, slug: true } }, city: true, country: true, community: { select: { name: true } }, _count: { select: { participants: { where: { status: 'APPROVED' } } } } },
      orderBy: [{ startsAt: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
    });
    const hasMore = rows.length > pageSize;
    await hiddenOwnerIds();
    res.json({
      hasMore,
      items: (await activitiesForPublic(rows.slice(0, pageSize))).map((a) => ({
        id: a.id, slug: a.slug, title: a.title, href: `/activities/${a.slug}`, image: a.coverImage, startsAt: a.startsAt, endsAt: a.endsAt,
        where: a.meetingPoint ? `${a.meetingPoint}${a.city ? `, ${a.city.name}` : ''}` : placeOf(a), category: a.category?.name ?? null,
        summary: shortenText((a.summary ?? a.description).replace(/\s+/g, ' '), 120), joined: a._count.participants, capacity: a.capacity,
        host: a.community?.name ?? listedHostName(a.organiserUserId, a.organiserName), status: a.status, featured: a.featured,
      })),
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Community extras: members, notifications, my communities             */
/* ------------------------------------------------------------------ */

/** Members of a community, for signed-in members (only people whose profile is not hidden; no contact details). */
xpMember.get(
  '/xp/communities/:slug/people',
  route(async (req, res) => {
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug, status: { in: ['PUBLISHED', 'RESTRICTED'] } } });
    if (!c) throw ApiError.notFound();
    await settleCommunityViewer(c.id, await communitySpaceHost(c), req.auth!.id);
    if (c.accessType === 'PRIVATE') {
      const me = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: req.auth!.id } } });
      if (me?.status !== 'ACTIVE' && !(await staffIn(req.auth, c))) throw ApiError.forbidden('Members only.');
    }
    // Age safety: the member list is a people directory — own category only, valid date of birth only.
    // A viewer without one is asked to add it (403 dob_required). Managers use /members for moderation.
    const group = await discoveryGroupOf(req.auth!.id);
    // Blocks hide two people from each other here, like everywhere people are listed.
    const rows = await prisma.communityMember.findMany({ where: { communityId: c.id, status: 'ACTIVE', user: { AND: [discoverableWhere(group), await participantWhere(req.auth!.id)], status: 'ACTIVE', profileVisibility: { not: 'HIDDEN' } } }, include: { user: { select: { id: true, name: true, username: true, avatarUrl: true, city: true, profileFields: true } } }, orderBy: { joinedAt: 'asc' }, take: 200 });
    const hiddenOwners = await hiddenOwnerIds();
    // "Location: private" is respected (M-9).
    res.json({ items: rows.filter((r) => !hiddenOwners.has(r.user.id) || r.user.id === req.auth!.id).map((r) => ({ id: r.user.id, name: r.user.name, username: r.user.username, avatarUrl: r.user.avatarUrl, city: r.user.id === req.auth!.id || locationShown(r.user) ? r.user.city : null, role: r.role })) });
  }),
);

/**
 * The community's Media: every photo and video members have posted in its
 * chat, newest first. Members only. Removed or filtered posts are left out.
 * `chatId` lets the Media tab post a new photo straight into the chat, so the
 * same safety checks apply.
 */
xpMember.get(
  '/xp/communities/:slug/media',
  route(async (req, res) => {
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug, status: { in: ['PUBLISHED', 'RESTRICTED'] } } });
    if (!c) throw ApiError.notFound();
    await settleCommunityViewer(c.id, await communitySpaceHost(c), req.auth!.id);
    const me = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: req.auth!.id } } });
    if (me?.status !== 'ACTIVE' && !(await staffIn(req.auth, c))) throw ApiError.forbidden('Join the community to see and share its photos.');
    const chatId = me?.status === 'ACTIVE' ? await addToChat({ ...c, chatEnabled: true }, req.auth!.id) : (await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: 'COMMUNITY', subjectId: c.id } } }))?.id ?? null;
    const before = typeof req.query.before === 'string' && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before) : undefined;
    // Photos follow the chat: what other-category members posted while an under-16 group had no host stays hidden (B2).
    const gapHidden = gapHiddenWhere(await spaceRecord({ type: 'COMMUNITY', id: c.id }), await staffIn(req.auth, c));
    const rows = chatId
      ? await prisma.message.findMany({
          where: { conversationId: chatId, kind: { in: ['IMAGE', 'VIDEO'] }, deletedAt: null, moderatedAt: null, ...(before ? { createdAt: { lt: before } } : {}), ...(gapHidden ? { AND: [gapHidden] } : {}) },
          select: { id: true, kind: true, body: true, attachments: true, createdAt: true, author: { select: { id: true, name: true, username: true, avatarUrl: true, dateOfBirth: true } } },
          orderBy: { createdAt: 'desc' },
          take: 60,
        })
      : [];
    // The invisible website owner is "Enhakkore" here, as in the chat the photo was posted in.
    const hiddenOwners = await hiddenOwnerIds();
    // Age safety: the photos are the community's, their authors follow the chat's rule. A member of the
    // other age category is "Member", with no account id, username or picture; the team, and the people
    // who run an approved mixed-age community, see who posted what.
    const shown = await communityAuthorShown(c.id, req.auth!);
    const authorOf = (a: (typeof rows)[number]['author']) => {
      if (hiddenOwners.has(a.id) && a.id !== req.auth!.id) return { id: '', username: null, ...OWNER_ALIAS };
      if (!shown(a)) return { id: '', name: ANONYMOUS_AUTHOR.name, username: null, avatarUrl: null };
      return { id: a.id, name: a.name, username: a.username, avatarUrl: a.avatarUrl };
    };
    const items = rows.flatMap((m) => {
      let urls: string[] = [];
      try { const parsed: unknown = JSON.parse(m.attachments); if (Array.isArray(parsed)) urls = parsed.filter((u): u is string => typeof u === 'string'); } catch { /* skip */ }
      return urls.map((url, i) => ({ id: `${m.id}:${i}`, messageId: m.id, kind: m.kind, url, caption: m.body, createdAt: m.createdAt, author: authorOf(m.author) }));
    });
    res.json({ chatId, canPost: me?.status === 'ACTIVE' && c.status !== 'SUSPENDED', items, next: rows.length === 60 ? rows[rows.length - 1].createdAt : null });
  }),
);

/** Turn a community's notifications (announcements and chat in Chats) on or off for me. */
xpMember.post(
  '/xp/communities/:slug/notifications',
  route(async (req, res) => {
    const { on } = z.object({ on: z.boolean() }).parse(req.body);
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug } });
    if (!c) throw ApiError.notFound();
    const me = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: req.auth!.id } } });
    if (me?.status !== 'ACTIVE') throw ApiError.forbidden('Join first.');
    const chatId = await addToChat({ ...c, chatEnabled: true }, req.auth!.id);
    if (chatId) await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: chatId, userId: req.auth!.id } }, data: { muted: !on } });
    res.json({ on });
  }),
);

xpMember.get(
  '/xp/communities/:slug/notifications',
  route(async (req, res) => {
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug } });
    if (!c) throw ApiError.notFound();
    const conv = await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: 'COMMUNITY', subjectId: c.id } } });
    const m = conv ? await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: conv.id, userId: req.auth!.id } } }) : null;
    res.json({ on: !m?.muted });
  }),
);

/** Chats → Communities: the main communities I belong to, each with its groups (and whether I am in them). */
xpMember.get(
  '/xp/my-communities',
  route(async (req, res) => {
    const mine = await prisma.communityMember.findMany({ where: { userId: req.auth!.id, status: 'ACTIVE', community: { kind: 'COMMUNITY', parentId: null, status: { in: ['PUBLISHED', 'RESTRICTED'] } } }, include: { community: { select: COMMUNITY_SELECT } }, orderBy: { joinedAt: 'desc' }, take: 60 });
    res.json({ items: mine.map((m) => ({ ...communityCard(m.community), role: m.role })) });
  }),
);

/* Admin: featured activities, community text */

xpAdmin.get(
  '/xp/activities',
  route(async (req, res) => {
    needStaff(req.auth!, 'activities');
    const q = str(req.query.q);
    const rows = await prisma.activity.findMany({ where: { isDemo: false, status: { in: ['PUBLISHED', 'FULL', 'PAUSED', 'COMPLETED', 'CANCELLED'] }, ...(q ? { title: textContains(q) } : {}) }, include: { category: { select: { name: true, experienceSection: true } }, community: { select: { name: true } }, _count: { select: { participants: { where: { status: 'APPROVED' } } } } }, orderBy: [{ featured: 'desc' }, { startsAt: 'desc' }], take: 200 });
    res.json({ items: rows.map((a) => ({ id: a.id, slug: a.slug, title: a.title, featured: a.featured, status: a.status, startsAt: a.startsAt, category: a.category?.name ?? null, section: a.category?.experienceSection ?? null, group: a.community?.name ?? null, joined: a._count.participants })) });
  }),
);

/** Featured Activities are picked by the team (never automatic). */
xpAdmin.post(
  '/xp/activities/:id/feature',
  route(async (req, res) => {
    needStaff(req.auth!, 'activities');
    const { featured } = z.object({ featured: z.boolean() }).parse(req.body);
    const a = await prisma.activity.findUnique({ where: { id: req.params.id } });
    if (!a) throw ApiError.notFound();
    await prisma.activity.update({ where: { id: a.id }, data: { featured } });
    await audit(req, { action: featured ? 'ACTIVITY_FEATURED' : 'ACTIVITY_UNFEATURED', entityType: 'Activity', entityId: a.id, summary: `${featured ? 'Featured' : 'Unfeatured'} ${a.title}` });
    res.json({ ok: true });
  }),
);

/** The team edits a community's or group's summary and description. */
xpAdmin.post(
  '/xp/communities/:slug/details',
  route(async (req, res) => {
    needStaff(req.auth!);
    const input = z.object({ summary: z.string().trim().max(300).optional(), description: z.string().trim().max(4000).optional() }).parse(req.body);
    const c = await prisma.community.findFirst({ where: { slug: req.params.slug } });
    if (!c) throw ApiError.notFound();
    await prisma.community.update({ where: { id: c.id }, data: { ...(input.summary !== undefined ? { summary: input.summary || null } : {}), ...(input.description !== undefined ? { description: input.description || null } : {}) } });
    await audit(req, { action: 'COMMUNITY_DETAILS', entityType: 'Community', entityId: c.id, summary: `Edited the description of ${c.name}` });
    res.json({ ok: true });
  }),
);

/**
 * The website owner's presence in communities: invisible (members see only
 * the admins, and the owner's messages show as "Enhakkore") or visible. The
 * owner alone can change it; the owner's powers are the same either way.
 */
xpAdmin.get(
  '/xp/owner-presence',
  route(async (req, res) => {
    if (req.auth!.role !== 'ADMIN') throw ApiError.forbidden('Only the website owner can see this.');
    const communities = await prisma.communityMember.count({ where: { userId: req.auth!.id, role: 'OWNER', status: 'ACTIVE', community: { kind: 'COMMUNITY' } } });
    res.json({ visible: await ownerVisible(), communities });
  }),
);

xpAdmin.post(
  '/xp/owner-presence',
  route(async (req, res) => {
    if (req.auth!.role !== 'ADMIN') throw ApiError.forbidden('Only the website owner can change this.');
    const { visible } = z.object({ visible: z.boolean() }).parse(req.body);
    await setOwnerVisible(visible);
    await ensureOwnerEverywhere();
    await audit(req, { action: 'OWNER_PRESENCE', entityType: 'PlatformSetting', entityId: 'owner.visibleInCommunities', summary: visible ? 'Owner is now visible in communities' : 'Owner is now invisible in communities', before: { visible: !visible }, after: { visible } });
    res.json({ visible });
  }),
);
