import { readBanners, type BannerKey } from '../services/experienceBanners';
import { Router, type Request, type Response } from 'express';
import { dayStartIn } from '@enhakkore/shared';
import type { Prisma } from '@prisma/client';
import { route } from '../lib/http';
import { prisma } from '../lib/prisma';
import { textContains } from '../lib/search';
import { pickedDay, placeZone } from '../lib/localDays';
import { memberZone, useMemberZone, zoneCacheKey, zoneDependent } from '../lib/memberZone';
import { env } from '../env';
import { googleEnabled } from '../services/googlePlaces';
import { appearsToWhere } from '../services/ageSafety';

/**
 * Explore: one directory for Activities (activities and Social & Nightlife
 * get-togethers), Communities and Events, filtered by country (Tanzania first
 * in the app), city, category chip, search and date. Every card is a real,
 * published record with its real counts; nothing is padded.
 */
export const explorePublic = Router();

/**
 * The same public answer for 20 seconds: Explore and Experiences are opened by
 * many people with the same filters, and these lists read the same for every
 * visitor (nothing here depends on who is asking). A newly published item
 * appears within about a minute (see the full-list cache below). Off in tests, which publish and read straight away.
 */
const SHARED_TTL = 20_000;
const shared = new Map<string, { at: number; body?: unknown; zoned?: boolean }>();
/** Off in tests (they publish and read straight away), unless a test switches it on to check the cache itself. */
const sharedCacheOff = () => (process.env.NODE_ENV === 'test' || !!process.env.VITEST) && process.env.EXPLORE_SHARED_CACHE !== 'on';
/** Test hook: forget every cached answer. */
export const clearExploreShared = () => shared.clear();
explorePublic.use(['/xp/explore', '/xp/showcase'], (req, res, next) => {
  if (req.method !== 'GET' || sharedCacheOff()) return next();
  const key = req.originalUrl;
  const fresh = (entry?: { at: number }) => !!entry && Date.now() - entry.at < SHARED_TTL;
  // An answer that depends on the zone (a picked day) is kept per zone: the URL
  // alone would hand one visitor's day to a visitor in another zone.
  const zoneKey = async () => zoneCacheKey(key, await memberZone(req));
  void (async () => {
    const hit = shared.get(key);
    if (fresh(hit)) {
      if (!hit!.zoned) { res.json(hit!.body); return; }
      zoneDependent(res);
      const zoned = shared.get(await zoneKey());
      if (fresh(zoned)) { res.json(zoned!.body); return; }
    }
    const send = res.json.bind(res);
    res.json = (body: unknown) => {
      if (res.statusCode === 200) {
        if (shared.size > 500) shared.clear();
        const zoned = /x-time-zone/i.test(String(res.getHeader('Vary') ?? ''));
        if (!zoned) shared.set(key, { at: Date.now(), body });
        else {
          shared.set(key, { at: Date.now(), zoned: true });
          // memberZone is resolved once per request, so this is already known.
          void zoneKey().then((k) => shared.set(k, { at: Date.now(), body }));
        }
      }
      return send(body);
    };
    next();
  })().catch(next);
});

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : undefined);
const ACTIVE_ACTIVITY = ['PUBLISHED', 'FULL', 'PAUSED'];
const PAGE = 24;

export const EXPLORE_CHIPS = {
  activities: [
    ['sports', 'Sports & Fitness'], ['meetups', 'Meetups'], ['nightlife', 'Nightlife & Social'], ['outdoor', 'Outdoor & Adventure'],
    ['creative', 'Creative Activities'], ['learning', 'Learning & Skills'], ['other', 'Other'],
  ],
  communities: [
    ['sports', 'Sports & Fitness'], ['entertainment', 'Entertainment'], ['arts', 'Arts & Creatives'], ['tech', 'Technology & Innovation'],
    ['lifestyle', 'Lifestyle & Wellness'], ['other', 'Other'],
  ],
} as const;

const OUTDOOR = /hik|outdoor|adventure|camp|climb|safari|trek|kayak|surf|beach|mountain|kilimanjaro/i;
const MEETUP = /meet ?up|network|hangout|outing|dinner|brunch|social|coffee|picnic|book club/i;
const PARTY = /party|club|night|lounge|concert|dance/i;
const TECH = /tech|innovation|coding|software|programm|startup|developer|\bai\b|data|computer|crypto|engineering/i;
const LIFESTYLE = /wellness|health|lifestyle|yoga|meditation|food|cook|fashion|beauty|travel|faith|parent|mental|nutrition|fitness/i;

/** Which Activities chip a record belongs to (first match wins). */
function activityChip(section: string | null | undefined, name: string, gathering: boolean) {
  if (gathering) return MEETUP.test(name) && !PARTY.test(name) ? 'meetups' : 'nightlife';
  if (OUTDOOR.test(name)) return 'outdoor';
  if (MEETUP.test(name)) return 'meetups';
  if (section === 'NIGHTLIFE') return 'nightlife';
  if (section === 'SPORTS') return 'sports';
  if (section === 'ARTS') return 'creative';
  if (section === 'LEARNING') return 'learning';
  return 'other';
}
function communityChip(section: string | null | undefined, name: string) {
  if (TECH.test(name)) return 'tech';
  if (section === 'SPORTS') return 'sports';
  if (section === 'ENTERTAINMENT') return 'entertainment';
  if (section === 'ARTS') return 'arts';
  if (LIFESTYLE.test(name)) return 'lifestyle';
  return 'other';
}

/**
 * A picked day (YYYY-MM-DD) as the start of that day in the member's zone.
 * The in-memory list cache key holds this instant, so different zones never
 * share an entry.
 */
async function dayStart(req: Request, res: Response, v?: string) {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const day = pickedDay(v, 'from')!;
  return dayStartIn(day, await useMemberZone(req, res));
}

export interface ExploreCard {
  type: 'ACTIVITY' | 'GATHERING' | 'EVENT' | 'COMMUNITY';
  id: string; slug: string; title: string; href: string; image: string | null; summary: string | null;
  category: string | null; chip: string; city: string | null; country: string | null; countryCode: string | null; where: string | null;
  startsAt: string | null; recurring: boolean; count: number; countLabel: string; capacity: number | null;
  /** Where it happens, for showing startsAt in the venue's time (null: no place). */
  timeZone?: string | null;
  host: string | null; registration: 'OPEN' | 'FULL' | 'CLOSED' | null; official: boolean; global: boolean;
}

const placeOf = (r: { city?: { name: string } | null; country?: { name: string } | null }) => [r.city?.name, r.country?.name].filter(Boolean).join(', ') || null;

async function activityCards(o: { country?: string; city?: string; q?: string; from: Date }) {
  const country = o.country ? { country: { code: o.country } } : {};
  const city = o.city ? { city: { name: textContains(o.city) } } : {};
  const q = o.q ? { OR: [{ title: textContains(o.q) }, { summary: textContains(o.q) }] } : {};
  const [activities, gatherings] = await Promise.all([
    prisma.activity.findMany({
      where: { visibility: 'PUBLIC', status: { in: ACTIVE_ACTIVITY }, isDemo: false, OR: [{ startsAt: { gte: o.from } }, { scheduleType: { in: ['RECURRING', 'ONGOING'] } }], ...country, ...city, ...q },
      include: { category: { select: { name: true, experienceSection: true } }, city: { select: { name: true } }, country: { select: { name: true, code: true } }, community: { select: { name: true } }, _count: { select: { participants: { where: { status: 'APPROVED' } } } } },
      orderBy: [{ featured: 'desc' }, { startsAt: 'asc' }],
      take: 300,
    }),
    prisma.gathering.findMany({
      // Age safety: this list is cached for every viewer (signed-out included), so experiences hosted
      // by an under-16 are left out; under-16s find them in Social & Nightlife, filtered per viewer.
      where: { status: 'PUBLISHED', visibility: 'PUBLIC', startsAt: { gte: o.from }, ...country, ...city, ...(o.q ? { title: textContains(o.q) } : {}), host: appearsToWhere('UNKNOWN') },
      include: { city: { select: { name: true, timezone: true } }, country: { select: { name: true, code: true, timezone: true } }, host: { select: { name: true, username: true } }, _count: { select: { rsvps: { where: { status: 'GOING' } } } } },
      orderBy: { startsAt: 'asc' },
      take: 200,
    }),
  ]);
  const catIds = gatherings.map((g) => g.categoryId).filter((x): x is string => !!x);
  const cats = new Map((catIds.length ? await prisma.category.findMany({ where: { id: { in: catIds } }, select: { id: true, name: true } }) : []).map((c) => [c.id, c.name]));
  const photo = (raw: string, i: number) => { try { const list = JSON.parse(raw) as string[]; return list[i] ?? list[0] ?? null; } catch { return null; } };
  const cards: ExploreCard[] = [
    ...activities.map((a) => {
      const full = a.status === 'FULL' || (a.capacity != null && a._count.participants >= a.capacity);
      const closed = a.status === 'PAUSED' || (!!a.registrationDeadline && a.registrationDeadline < new Date());
      return {
        type: 'ACTIVITY' as const, id: a.id, slug: a.slug, title: a.title, href: `/activities/${a.slug}`, image: a.coverImage, summary: a.summary,
        category: a.category?.name ?? null, chip: activityChip(a.category?.experienceSection, `${a.category?.name ?? ''} ${a.title}`, false),
        city: a.city?.name ?? null, country: a.country?.name ?? null, countryCode: a.country?.code ?? null, where: a.meetingPoint ? `${a.meetingPoint}${a.city ? `, ${a.city.name}` : ''}` : placeOf(a),
        startsAt: a.startsAt?.toISOString() ?? null, timeZone: a.timezone, recurring: a.scheduleType !== 'ONE_TIME', count: a._count.participants, countLabel: 'joined', capacity: a.capacity,
        host: a.community?.name ?? a.organiserName, registration: full ? ('FULL' as const) : closed ? ('CLOSED' as const) : ('OPEN' as const), official: a.source === 'ADMIN', global: false,
      };
    }),
    ...gatherings.map((g) => {
      const cat = g.categoryId ? cats.get(g.categoryId) ?? null : null;
      return {
        type: 'GATHERING' as const, id: g.id, slug: g.slug, title: g.title, href: `/experiences/nightlife/${g.slug}`, image: photo(g.photos, g.coverIndex), summary: null,
        category: cat ?? 'Social & Nightlife', chip: activityChip('NIGHTLIFE', `${cat ?? ''} ${g.title}`, true),
        city: g.city?.name ?? null, country: g.country?.name ?? null, countryCode: g.country?.code ?? null, where: placeOf(g),
        startsAt: g.startsAt.toISOString(), timeZone: placeZone(null, g.city?.timezone, g.country?.timezone), recurring: false, count: g._count.rsvps, countLabel: 'going', capacity: g.capacity,
        host: g.host.username ? `@${g.host.username}` : g.host.name.split(' ')[0] ?? null, registration: g.capacity != null && g._count.rsvps >= g.capacity ? ('FULL' as const) : ('OPEN' as const), official: false, global: false,
      };
    }),
  ];
  // Soonest first; recurring activities (no single date) after the dated ones.
  cards.sort((a, b) => (a.startsAt ?? '9').localeCompare(b.startsAt ?? '9'));
  return cards;
}

async function eventCards(o: { country?: string; city?: string; q?: string; from: Date | null; upcoming: boolean }) {
  const now = new Date();
  const rows = await prisma.event.findMany({
    where: { visibility: 'PUBLIC',
      status: { in: ['PUBLISHED', 'SOLD_OUT'] }, isDemo: false,
      ...(o.from ? { startsAt: { gte: o.from } } : o.upcoming ? { startsAt: { gte: now } } : {}),
      ...(o.country ? { country: { code: o.country } } : {}), ...(o.city ? { city: { name: textContains(o.city) } } : {}),
      ...(o.q ? { OR: [{ title: textContains(o.q) }, { summary: textContains(o.q) }, { venue: textContains(o.q) }] } : {}),
    },
    include: { category: { select: { name: true, slug: true } }, city: { select: { name: true } }, country: { select: { name: true, code: true } }, _count: { select: { registrations: { where: { status: 'CONFIRMED' } } } } },
    orderBy: { startsAt: 'asc' },
    take: 300,
  });
  const cards: ExploreCard[] = rows.map((e) => ({
    type: 'EVENT', id: e.id, slug: e.slug, title: e.title, href: `/events/${e.slug}`, image: e.poster, summary: e.summary,
    category: e.category?.name ?? null, chip: e.category?.slug ?? 'other', city: e.city?.name ?? null, country: e.country?.name ?? null, countryCode: e.country?.code ?? null,
    where: e.venue ? `${e.venue}${e.city ? `, ${e.city.name}` : ''}` : placeOf(e), startsAt: e.startsAt.toISOString(), timeZone: e.timezone, recurring: false,
    count: e._count.registrations, countLabel: 'registered', capacity: e.capacity, host: e.hostName,
    registration: e.status === 'SOLD_OUT' || (e.capacity != null && e._count.registrations >= e.capacity) ? 'FULL' : e.startsAt < now ? 'CLOSED' : 'OPEN', official: false, global: false,
  }));
  // Upcoming first (soonest), then past ones (most recent first).
  const up = cards.filter((c) => (c.startsAt ?? '') >= now.toISOString());
  const past = cards.filter((c) => (c.startsAt ?? '') < now.toISOString()).reverse();
  return [...up, ...past];
}

async function communityCards(o: { country?: string; city?: string; q?: string }) {
  const where: Prisma.CommunityWhereInput = {
    kind: 'COMMUNITY', parentId: null, status: { in: ['PUBLISHED', 'RESTRICTED'] }, isDemo: false,
    // Game communities live in the Gaming Hub, not here.
    OR: [{ categoryId: null }, { category: { kind: { not: 'GAME' } } }],
    AND: [
      // A country shows its own communities and the worldwide ones (one per subject, never a copy per country).
      ...(o.country ? [{ OR: [{ country: { code: o.country } }, { scope: 'GLOBAL' }] }] : []),
      ...(o.city ? [{ OR: [{ city: { name: textContains(o.city) } }, { region: textContains(o.city) }] }] : []),
      ...(o.q ? [{ OR: [{ name: textContains(o.q) }, { summary: textContains(o.q) }] }] : []),
    ],
  };
  const rows = await prisma.community.findMany({
    where,
    select: { id: true, slug: true, name: true, summary: true, coverImage: true, scope: true, official: true, featured: true, accessType: true, category: { select: { name: true, experienceSection: true } }, country: { select: { name: true, code: true } }, city: { select: { name: true } }, _count: { select: { members: { where: { status: 'ACTIVE' } } } } },
    orderBy: [{ featured: 'desc' }, { official: 'desc' }, { members: { _count: 'desc' } }, { name: 'asc' }],
    take: 600,
  });
  return rows.map((c): ExploreCard => ({
    type: 'COMMUNITY', id: c.id, slug: c.slug, title: c.name, href: `/experiences/communities/${c.slug}`, image: c.coverImage, summary: c.summary,
    category: c.category?.name ?? null, chip: communityChip(c.category?.experienceSection, `${c.category?.name ?? ''} ${c.name}`),
    city: c.city?.name ?? null, country: c.scope === 'GLOBAL' ? null : c.country?.name ?? null, countryCode: c.country?.code ?? null,
    where: c.scope === 'GLOBAL' ? 'Worldwide' : placeOf(c), startsAt: null, recurring: false, count: c._count.members, countLabel: 'members', capacity: null,
    host: null, registration: null, official: c.official, global: c.scope === 'GLOBAL',
  }));
}

/**
 * The full list behind one tab and country, kept for a minute. Every chip,
 * city and page of that list reads the same rows, so turning pages or picking
 * a chip no longer reloads (and recounts the members of) every community.
 * Off in tests, which publish and read straight away.
 */
const BASE_TTL = 60_000;
const bases = new Map<string, { at: number; rows: Promise<ExploreCard[]> }>();
function baseList(key: string, load: () => Promise<ExploreCard[]>): Promise<ExploreCard[]> {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return load();
  const hit = bases.get(key);
  if (hit && Date.now() - hit.at < BASE_TTL) return hit.rows;
  if (bases.size > 200) bases.clear();
  const rows = load();
  bases.set(key, { at: Date.now(), rows });
  // A failed load is not kept: the next request tries again.
  rows.catch(() => { if (bases.get(key)?.rows === rows) bases.delete(key); });
  return rows;
}

explorePublic.get(
  '/xp/explore',
  route(async (req, res) => {
    const tab = str(req.query.tab) === 'communities' ? 'communities' : str(req.query.tab) === 'events' ? 'events' : 'activities';
    const country = str(req.query.country)?.toUpperCase();
    const validCountry = country && /^[A-Z]{2}$/.test(country) ? country : undefined;
    const city = str(req.query.city);
    const q = str(req.query.q);
    const chip = str(req.query.cat);
    const from = await dayStart(req, res, str(req.query.from));
    const page = Math.max(1, Number(req.query.page) || 1);

    // The full list for this country (before the city, chip and page) gives the chips' and cities' counts.
    const upcoming = str(req.query.when) !== 'all';
    const base = await baseList(`${tab}|${validCountry ?? ''}|${q ?? ''}|${from?.toISOString() ?? ''}|${tab === 'events' && !upcoming ? 'all' : ''}`, () =>
      tab === 'communities'
        ? communityCards({ country: validCountry, q })
        : tab === 'events'
          ? eventCards({ country: validCountry, q, from, upcoming })
          : activityCards({ country: validCountry, q, from: from ?? new Date() }));
    const inCity = city ? base.filter((c) => (c.city ?? '').toLowerCase() === city.toLowerCase() || (c.where ?? '').toLowerCase().includes(city.toLowerCase())) : base;
    const filtered = chip ? inCity.filter((c) => c.chip === chip) : inCity;
    // Activities → Upcoming: dated sessions only, soonest first (Discover keeps the featured order).
    const list = tab === 'activities' && str(req.query.view) === 'upcoming'
      ? filtered.filter((c) => c.startsAt).sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? ''))
      : filtered;

    const count = (arr: ExploreCard[]) => arr.reduce<Record<string, number>>((m, c) => { m[c.chip] = (m[c.chip] ?? 0) + 1; return m; }, {});
    const chipCounts = count(inCity);
    let chips: { key: string; label: string; count: number }[];
    if (tab === 'events') {
      const labels = new Map(inCity.map((c) => [c.chip, c.category ?? 'Other']));
      // In the order the team sets in Admin → Event categories; categories without events are left out.
      const order = new Map((await prisma.category.findMany({ where: { kind: 'EVENT', parentId: null }, select: { slug: true, sortOrder: true } })).map((c) => [c.slug, c.sortOrder]));
      chips = [...labels.entries()].map(([key, label]) => ({ key, label, count: chipCounts[key] ?? 0 })).sort((a, b) => (order.get(a.key) ?? 9999) - (order.get(b.key) ?? 9999) || b.count - a.count);
    } else {
      chips = EXPLORE_CHIPS[tab].map(([key, label]) => ({ key, label, count: chipCounts[key] ?? 0 }));
    }
    const cityCounts = new Map<string, number>();
    for (const c of base) if (c.city) cityCounts.set(c.city, (cityCounts.get(c.city) ?? 0) + 1);
    const cities = validCountry ? [...cityCounts.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, count: n })) : [];

    res.set('Cache-Control', 'public, max-age=30');
    res.json({
      tab, country: validCountry ?? null, city: city ?? null, cat: chip ?? null,
      total: list.length, all: inCity.length, page, hasMore: list.length > page * PAGE,
      chips, cities,
      items: list.slice((page - 1) * PAGE, page * PAGE),
    });
  }),
);

/* ------------------------------ Experiences ------------------------------- */

const SECTION_KEYS = ['FOOD', 'STAYS', 'VENUES', 'ATTRACTIONS'] as const;

function parseArr(value: unknown): any[] {
  if (Array.isArray(value)) return value;
  try {
    const out = JSON.parse(String(value ?? '[]'));
    return Array.isArray(out) ? out : [];
  } catch {
    return [];
  }
}

const PLACE_CARD_SELECT = {
  id: true, slug: true, name: true, summary: true, coverImage: true, gallery: true, googlePlaceId: true, googlePhotoCount: true,
  sponsored: true, infoSource: true, visitedAt: true, videoUrl: true, videos: true, publishedAt: true, updatedAt: true, area: true,
  category: { select: { name: true, slug: true, section: true } },
  city: { select: { name: true } },
  country: { select: { name: true, code: true } },
} satisfies Prisma.PlaceSelect;

type PlaceRow = Prisma.PlaceGetPayload<{ select: typeof PLACE_CARD_SELECT }>;

function placeCard(row: PlaceRow, apiUrl: string) {
  const own = row.coverImage || parseArr(row.gallery)[0] || null;
  const image = own ?? (row.googlePlaceId && row.googlePhotoCount > 0 ? `${apiUrl}/public/places/${row.slug}/photo/0?w=800` : null);
  return {
    id: row.id, slug: row.slug, name: row.name, summary: row.summary, image,
    href: `/experiences/places/${row.slug}`,
    section: row.category?.section ?? null, category: row.category?.name ?? null,
    where: [row.area, row.city?.name, row.country?.name].filter(Boolean).join(', '),
    countryCode: row.country?.code ?? null,
    sponsored: row.sponsored, submittedByBusiness: row.infoSource === 'BUSINESS_SUBMITTED', verified: row.infoSource === 'VERIFIED',
    visitedAt: row.visitedAt ? row.visitedAt.toISOString() : null,
  };
}

/**
 * The Experiences showcase: places Enhakkore genuinely visited (a visit date
 * is set by staff), the latest Enhakkore videos attached to places, and real
 * counts per section. No booking, no maps.
 */
explorePublic.get(
  '/xp/showcase',
  route(async (req, res) => {
    const code = str(req.query.country)?.toUpperCase();
    const country = code && /^[A-Z]{2}$/.test(code) ? code : undefined;
    const base: Prisma.PlaceWhereInput = { status: 'PUBLISHED', isDemo: false, ...(country ? { country: { code: country } } : {}) };
    const hasOwnPhoto: Prisma.PlaceWhereInput = { AND: [{ coverImage: { not: null } }, { NOT: { coverImage: '' } }] };
    const [visits, featured, withVideos, counts, bannerRows] = await Promise.all([
      prisma.place.findMany({ where: { ...base, visitedAt: { not: null } }, select: PLACE_CARD_SELECT, orderBy: { visitedAt: 'desc' }, take: 12 }),
      prisma.place.findMany({ where: { ...base, visitedAt: { not: null }, featured: true }, select: PLACE_CARD_SELECT, orderBy: { visitedAt: 'desc' }, take: 8 }),
      prisma.place.findMany({
        where: { ...base, OR: [{ NOT: { videos: '[]' } }, { AND: [{ videoUrl: { not: null } }, { NOT: { videoUrl: '' } }] }] },
        select: PLACE_CARD_SELECT,
        orderBy: { updatedAt: 'desc' },
        take: 60,
      }),
      // Counted like the list below it: only places with at least one photo.
      Promise.all(SECTION_KEYS.map((section) => prisma.place.count({ where: { ...base, category: { section }, OR: [{ AND: [{ coverImage: { not: null } }, { NOT: { coverImage: '' } }] }, ...(googleEnabled() ? [{ googlePhotoCount: { gt: 0 } }] : [])] } }))),
      // Banner media: the section's own photos (Enhakkore-visited places first), never a stock picture.
      Promise.all(SECTION_KEYS.map((section) => prisma.place.findMany({
        where: { ...base, category: { section }, ...hasOwnPhoto },
        select: PLACE_CARD_SELECT,
        orderBy: [{ visitedAt: { sort: 'desc', nulls: 'last' } }, { featured: 'desc' }, { updatedAt: 'desc' }],
        take: 6,
      }))),
    ]);
    // A short muted banner video only when a real video file (not an embed) is attached to a place in the section.
    const isFile = (url: string) => /\.(mp4|webm|mov)(\?|$)/i.test(url) || /res\.cloudinary\.com\/[^/]+\/video\/upload\//.test(url);
    // One freely licensed category photo each (stored with us, credited), the banner's main picture.
    const stockSet = await readBanners();
    const banners = SECTION_KEYS.map((key, i) => {
      const rows = bannerRows[i]!;
      const s = stockSet[key as BannerKey];
      const stock = s ? { url: s.url, credit: s.credit, source: s.source || null } : null;
      const pick = rows[0];
      let video: { url: string; poster: string | null; place: string; href: string } | null = null;
      for (const row of rows) {
        const file = parseArr(row.videos).map((v) => (v && typeof v.url === 'string' ? v.url : '')).find((u) => u && isFile(u)) ?? (row.videoUrl && isFile(row.videoUrl) ? row.videoUrl : null);
        if (file) { const card = placeCard(row, env.apiUrl); video = { url: file, poster: card.image, place: row.name, href: card.href }; break; }
      }
      if (!pick) return { key, stock, image: null, video, credit: null };
      const card = placeCard(pick, env.apiUrl);
      return { key, stock, image: card.image, video, credit: { name: card.name, href: card.href, where: card.where, visited: !!pick.visitedAt, sponsored: pick.sponsored } };
    });
    const videos = withVideos
      .flatMap((row) => {
        const card = placeCard(row, env.apiUrl);
        const list = parseArr(row.videos)
          .filter((v) => v && typeof v.url === 'string' && v.url)
          .map((v) => ({ url: String(v.url), title: typeof v.title === 'string' && v.title ? v.title : row.name, poster: typeof v.poster === 'string' && v.poster ? v.poster : card.image, addedAt: typeof v.addedAt === 'string' ? v.addedAt : row.updatedAt.toISOString() }));
        if (row.videoUrl && !list.some((v) => v.url === row.videoUrl)) list.push({ url: row.videoUrl, title: row.name, poster: card.image, addedAt: (row.publishedAt ?? row.updatedAt).toISOString() });
        return list.map((v) => ({ ...v, place: { slug: card.slug, name: card.name, href: card.href, where: card.where, sponsored: card.sponsored } }));
      })
      .sort((a, b) => b.addedAt.localeCompare(a.addedAt))
      .slice(0, 12);
    res.set('Cache-Control', 'public, max-age=30');
    res.json({
      country: country ?? null,
      sections: SECTION_KEYS.map((key, i) => ({ key, count: counts[i] })),
      visits: visits.map((row) => placeCard(row, env.apiUrl)),
      featured: featured.map((row) => placeCard(row, env.apiUrl)),
      banners,
      videos,
    });
  }),
);
