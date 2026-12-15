import { Router } from 'express';
import { ACTIVITY_PUBLIC_STATUSES, EVENT_PUBLIC_STATUSES, DEFAULT_TIMEZONE, dayStartIn, nextDayStartIn, zonedDate } from '@enhakkore/shared';
import { route } from '../lib/http';
import { parseList } from '../lib/json';
import { prisma } from '../lib/prisma';
import { textContains } from '../lib/search';
import { pickedDay } from '../lib/localDays';
import { useMemberZone } from '../lib/memberZone';
import { ENHAKKORE_ORGANIZER_SLUG } from '../services/resources/hooks';
import { expandQuery, scoreText, type ExpandedQuery } from '../services/semantic';

/**
 * Discover (Phase 2B): one place to find activities, events, trips,
 * communities, groups, study groups, gaming and places — read from the same
 * records every other page uses. Cards carry only facts the records hold: a
 * count is a real count, spaces left are capacity minus real registrations,
 * a rating appears only when published reviews exist. Popularity is real
 * membership and registrations, never page views.
 */
export const discoverPublic = Router();

export const DISCOVER_TYPES = ['activity', 'event', 'trip', 'community', 'group', 'study', 'tournament', 'gaming_session', 'place'] as const;
type DiscoverType = (typeof DISCOVER_TYPES)[number];
const TYPE_GROUPS: Record<string, DiscoverType[]> = {
  activities: ['activity'],
  events: ['event'],
  trips: ['trip'],
  communities: ['community'],
  groups: ['group'],
  study: ['study'],
  gaming: ['tournament', 'gaming_session'],
  places: ['place'],
};

export interface DiscoverCard {
  type: DiscoverType;
  typeLabel: string;
  id: string;
  title: string;
  href: string;
  image: string | null;
  summary: string | null;
  startsAt: string | null;
  endsAt: string | null;
  /** Where it happens, for showing the times in the venue's zone (null: online or no place → the member's zone). */
  timeZone?: string | null;
  /** startsAt/endsAt are calendar dates (trip departures): show them as dates, never through a zone. */
  dateOnly?: boolean;
  where: string | null;
  cityId: string | null;
  organiser: string | null;
  /** Real counts only; null when unknown. */
  members: number | null;
  spotsLeft: number | null;
  capacity: number | null;
  price: { amount: number; currency: string } | null;
  free: boolean | null;
  online: boolean;
  scope: 'Local' | 'National' | 'International' | null;
  isPrivate: boolean;
  rating: { average: number; count: number } | null;
  category: string | null;
  action: 'Join' | 'Register' | 'View' | 'Book';
  open: boolean;
  isDemo: boolean;
  score?: number;
}

const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null);
const placeName = (row: { city?: { name: string } | null; country?: { name: string } | null }) => [row.city?.name, row.country?.name].filter(Boolean).join(', ') || null;
const scopeOf = (row: { cityId: string | null; countryId: string | null }) => (row.cityId ? 'Local' : row.countryId ? 'National' : 'International');

interface Filters {
  q: string;
  types: DiscoverType[];
  cityId: string | null;
  countryId: string | null;
  from: Date | null;
  to: Date | null;
  price: 'free' | 'paid' | null;
  mode: 'online' | 'in_person' | null;
  openOnly: boolean;
}

/** Loads every kind of listing as cards, with filters that each record supports. */
async function loadCards(f: Filters, expanded: ExpandedQuery | null, take = 40): Promise<DiscoverCard[]> {
  const want = (type: DiscoverType) => f.types.includes(type);
  const terms = expanded ? [...new Set([...expanded.direct.filter((w) => w.length >= 3), ...expanded.related.filter((t) => !t.includes(' ')).slice(0, 8)])].slice(0, 10) : [];
  const anyOf = (fields: string[]) => (terms.length ? { OR: terms.flatMap((term) => fields.map((field) => ({ [field]: textContains(term) }))) } : {});
  const dated = (field: string) => {
    const range: Record<string, Date> = {};
    if (f.from) range.gte = f.from;
    if (f.to) range.lte = f.to;
    return Object.keys(range).length ? { [field]: range } : {};
  };
  const now = new Date();
  const geo = { city: { select: { name: true } }, country: { select: { name: true } } };

  const [activities, events, trips, groups, tournaments, sessions, places] = await Promise.all([
    want('activity')
      ? prisma.activity.findMany({
          where: { AND: [{ visibility: 'PUBLIC' }, { status: { in: f.openOnly ? ['PUBLISHED'] : ACTIVITY_PUBLIC_STATUSES.filter((s) => s !== 'CANCELLED' && s !== 'COMPLETED') } }, { OR: [{ endsAt: null, startsAt: null }, { startsAt: { gte: new Date(now.getTime() - 6 * 3600_000) } }, { endsAt: { gte: now } }, { scheduleType: { in: ['RECURRING', 'ONGOING'] } }] }, anyOf(['title', 'summary', 'description']), dated('startsAt'), f.mode === 'online' ? { mode: 'ONLINE' } : f.mode === 'in_person' ? { mode: { not: 'ONLINE' } } : {}, f.price === 'free' ? { OR: [{ price: null }, { price: 0 }] } : f.price === 'paid' ? { price: { gt: 0 } } : {}] },
          include: { ...geo, category: { select: { name: true } }, sessions: { where: { startsAt: { gte: now }, status: { not: 'CANCELLED' } }, orderBy: { startsAt: 'asc' }, take: 1 } },
          orderBy: { startsAt: 'asc' },
          take,
        })
      : [],
    want('event')
      ? prisma.event.findMany({
          where: { AND: [{ visibility: 'PUBLIC' }, { status: { in: f.openOnly ? ['PUBLISHED'] : EVENT_PUBLIC_STATUSES.filter((s) => s !== 'COMPLETED' && s !== 'CANCELLED') } }, { startsAt: { gte: new Date(now.getTime() - 6 * 3600_000) } }, anyOf(['title', 'summary', 'description', 'venue']), dated('startsAt'), f.mode === 'online' ? { id: '__none__' } : {}] },
          include: { ...geo, category: { select: { name: true } }, tickets: { where: { active: true }, select: { price: true, currency: true, capacity: true, sold: true } }, _count: { select: { registrations: { where: { status: { in: ['CONFIRMED', 'PENDING_PAYMENT'] } } } } } },
          orderBy: { startsAt: 'asc' },
          take,
        })
      : [],
    want('trip') && f.price !== 'free' && f.mode !== 'online'
      ? prisma.trip.findMany({
          where: { AND: [{ status: 'PUBLISHED', organizer: { slug: ENHAKKORE_ORGANIZER_SLUG } }, anyOf(['title', 'summary', 'destinationLabel']), { departures: { some: { startDate: { gte: now, ...(f.to ? { lte: f.to } : {}) }, ...(f.from ? { endDate: { gte: f.from } } : {}), ...(f.openOnly ? { status: { in: ['OPEN', 'FILLING_FAST'] } } : {}) } } }] },
          include: { ...geo, departures: { where: { startDate: { gte: now } }, orderBy: { startDate: 'asc' }, take: 1 } },
          take,
        })
      : [],
    want('community') || want('group') || want('study')
      ? prisma.community.findMany({
          where: {
            AND: [
              { status: 'PUBLISHED' },
              { kind: { in: [...(want('community') ? ['COMMUNITY'] : []), ...(want('group') ? ['GROUP'] : []), ...(want('study') ? ['STUDY_GROUP'] : [])] } },
              // Enhakkore's ready-made regional groups are found through their community, not one by one in search.
              { OR: [{ kind: { not: 'GROUP' } }, { defaultKey: null }] },
              anyOf(['name', 'summary', 'description', 'subject', 'topic', 'course', 'tags']),
              f.mode === 'online' ? { mode: { in: ['ONLINE', 'BOTH'] } } : f.mode === 'in_person' ? { mode: { in: ['IN_PERSON', 'BOTH'] } } : {},
              f.price === 'free' ? { accessType: { in: ['FREE', 'PRIVATE', 'APPROVAL'] } } : f.price === 'paid' ? { accessType: 'PAID' } : {},
              f.from || f.to ? { id: '__none__' } : {},
            ],
          },
          include: { ...geo, category: { select: { name: true } }, _count: { select: { members: { where: { status: 'ACTIVE' } } } } },
          take: take * 2,
        })
      : [],
    want('tournament') && f.price !== 'paid'
      ? prisma.tournament.findMany({
          where: { AND: [{ status: { in: f.openOnly ? ['REGISTRATION_OPEN'] : ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'IN_PROGRESS'] } }, terms.length ? { OR: [...(anyOf(['title', 'summary']).OR ?? []), ...terms.map((term) => ({ game: { name: textContains(term) } }))] } : {}, dated('startsAt'), f.mode === 'in_person' ? { kind: { not: 'ONLINE' } } : f.mode === 'online' ? { kind: 'ONLINE' } : {}] },
          include: { ...geo, game: { select: { name: true } }, _count: { select: { entries: { where: { status: { in: ['REGISTERED', 'CONFIRMED', 'CHECKED_IN', 'APPROVED'] } } } } } },
          orderBy: { startsAt: 'asc' },
          take,
        })
      : [],
    want('gaming_session') && f.price !== 'paid'
      ? prisma.gamingSession.findMany({
          where: { AND: [{ status: 'OPEN', startsAt: { gte: now } }, anyOf(['title', 'game', 'description']), dated('startsAt'), f.mode === 'online' ? { mode: 'ONLINE' } : f.mode === 'in_person' ? { mode: { not: 'ONLINE' } } : {}] },
          include: { _count: { select: { players: true } } },
          orderBy: { startsAt: 'asc' },
          take,
        })
      : [],
    want('place') && !f.from && !f.to && f.mode !== 'online' && !f.price
      ? prisma.place.findMany({
          where: { AND: [{ status: 'PUBLISHED' }, anyOf(['name', 'summary', 'description', 'area'])] },
          include: { ...geo, category: { select: { name: true } }, reviews: { where: { status: 'PUBLISHED' }, select: { rating: true } } },
          take,
        })
      : [],
  ]);

  const cards: DiscoverCard[] = [];
  const base = { members: null, spotsLeft: null, capacity: null, price: null, free: null, online: false, scope: null, isPrivate: false, rating: null, category: null, organiser: null, summary: null, endsAt: null } as const;

  for (const a of activities) {
    const next = a.sessions[0];
    const spotsLeft = a.capacity ? Math.max(0, a.capacity - a.spotsTaken) : null;
    cards.push({
      ...base,
      type: 'activity', typeLabel: 'Activity', id: a.id, title: a.title, href: `/activities/${a.slug}`, image: a.coverImage, summary: a.summary,
      startsAt: iso(next?.startsAt ?? a.startsAt), endsAt: iso(a.endsAt), timeZone: a.mode === 'ONLINE' ? null : a.timezone, where: a.mode === 'ONLINE' ? 'Online' : [a.meetingPoint, a.city?.name].filter(Boolean).join(', ') || placeName(a), cityId: a.cityId,
      organiser: a.organiserName, capacity: a.capacity, spotsLeft, price: a.price ? { amount: a.price, currency: a.currency } : null, free: !a.price, online: a.mode === 'ONLINE',
      category: a.category?.name ?? null, action: 'Register', open: a.status === 'PUBLISHED' && (spotsLeft === null || spotsLeft > 0), isDemo: a.isDemo,
    });
  }
  for (const e of events) {
    const prices = e.tickets.map((t) => t.price);
    const min = prices.length ? Math.min(...prices) : 0;
    const capacity = e.capacity ?? null;
    cards.push({
      ...base,
      type: 'event', typeLabel: 'Event', id: e.id, title: e.title, href: `/events/${e.slug}`, image: e.poster, summary: e.summary,
      startsAt: iso(e.startsAt), endsAt: iso(e.endsAt), timeZone: e.timezone, where: [e.venue, e.city?.name].filter(Boolean).join(', ') || placeName(e), cityId: e.cityId,
      organiser: e.hostName ?? (e.host === 'ENHAKKORE' ? 'Enhakkore' : null), capacity, spotsLeft: capacity ? Math.max(0, capacity - e._count.registrations) : null,
      price: min > 0 ? { amount: min, currency: e.tickets[0]!.currency } : null, free: e.tickets.length ? min === 0 : null, category: e.category?.name ?? null,
      action: e.registrationMode === 'INFO_ONLY' ? 'View' : 'Register', open: e.status === 'PUBLISHED' && e.registrationMode !== 'INFO_ONLY', isDemo: e.isDemo,
    });
  }
  for (const t of trips) {
    const dep = t.departures[0];
    cards.push({
      ...base,
      type: 'trip', typeLabel: 'Trip', id: t.id, title: t.title, href: `/travel/${t.slug}`, image: t.heroImage, summary: t.summary,
      startsAt: iso(dep?.startDate), endsAt: iso(dep?.endDate), dateOnly: true, where: t.destinationLabel ?? placeName(t), cityId: t.cityId, organiser: 'Enhakkore',
      capacity: dep?.capacity ?? null, spotsLeft: dep ? Math.max(0, dep.capacity - dep.seatsBooked) : null,
      price: { amount: dep?.price ?? t.basePrice, currency: t.currency }, free: false, action: 'Book', open: !!dep && ['OPEN', 'FILLING_FAST'].includes(dep.status), isDemo: t.isDemo,
    });
  }
  for (const g of groups) {
    const kind = g.kind === 'STUDY_GROUP' ? 'study' : g.kind === 'GROUP' ? 'group' : 'community';
    cards.push({
      ...base,
      type: kind, typeLabel: kind === 'study' ? 'Study group' : kind === 'group' ? 'Group' : 'Community', id: g.id, title: g.name, href: `/experiences/communities/${g.slug}`, image: g.coverImage,
      summary: g.summary ?? g.subject ?? null, startsAt: null, where: g.mode === 'ONLINE' ? 'Online' : placeName(g) ?? (g.cityId ? null : 'International'), cityId: g.cityId,
      members: g._count.members, online: g.mode === 'ONLINE', scope: scopeOf(g), isPrivate: g.accessType === 'PRIVATE', free: g.accessType !== 'PAID',
      price: g.accessType === 'PAID' && g.membershipPrice ? { amount: g.membershipPrice, currency: g.membershipCurrency ?? 'TZS' } : null,
      category: g.category?.name ?? g.subject ?? null, action: g.accessType === 'PRIVATE' ? 'View' : 'Join', open: true, isDemo: g.isDemo,
    });
  }
  for (const t of tournaments) {
    cards.push({
      ...base,
      type: 'tournament', typeLabel: 'Tournament', id: t.id, title: t.title, href: `/experiences/gaming/${t.slug}`, image: t.coverImage, summary: t.summary,
      startsAt: iso(t.startsAt), timeZone: t.kind === 'ONLINE' ? null : t.timezone, where: t.kind === 'ONLINE' ? `Online${t.game ? ` · ${t.game.name}` : ''}` : [t.venue, t.city?.name].filter(Boolean).join(', ') || null, cityId: t.cityId,
      organiser: t.organiserName, capacity: t.slots, spotsLeft: t.slots ? Math.max(0, t.slots - t._count.entries) : null, free: true, online: t.kind === 'ONLINE',
      category: t.game?.name ?? 'Gaming', action: 'Register', open: t.status === 'REGISTRATION_OPEN', isDemo: t.isDemo,
    });
  }
  for (const s of sessions) {
    cards.push({
      ...base,
      type: 'gaming_session', typeLabel: 'Gaming session', id: s.id, title: s.title, href: `/experiences/gaming/sessions/${s.slug}`, image: null, summary: s.description,
      startsAt: iso(s.startsAt), endsAt: iso(s.endsAt), where: s.mode === 'ONLINE' ? `Online · ${s.platform}` : s.location ?? null, cityId: null,
      capacity: s.capacity, spotsLeft: Math.max(0, s.capacity - s._count.players), free: true, online: s.mode === 'ONLINE', category: s.game, action: 'Join', open: s._count.players < s.capacity, isDemo: false,
    });
  }
  for (const p of places) {
    const count = p.reviews.length;
    cards.push({
      ...base,
      type: 'place', typeLabel: 'Place', id: p.id, title: p.name, href: `/experiences/places/${p.slug}`, image: p.coverImage, summary: p.summary,
      startsAt: null, where: [p.area, p.city?.name].filter(Boolean).join(', ') || placeName(p), cityId: p.cityId,
      rating: count ? { average: Math.round((p.reviews.reduce((sum, r) => sum + r.rating, 0) / count) * 10) / 10, count } : null,
      category: p.category?.name ?? null, action: 'View', open: true, isDemo: p.isDemo,
    });
  }

  // Location: a chosen country keeps only listings in that country, or with no place (online, international).
  let filtered = cards;
  if (f.countryId) {
    const ids = new Set([...activities, ...events, ...trips, ...groups, ...tournaments, ...places].filter((row) => row.countryId === f.countryId || (!row.countryId && !row.cityId)).map((row) => row.id));
    filtered = cards.filter((card) => card.type === 'gaming_session' || ids.has(card.id));
  }
  if (f.openOnly) filtered = filtered.filter((card) => card.open);
  // Price is checked on the card too, so ticket prices (events) and memberships count.
  if (f.price === 'free') filtered = filtered.filter((card) => card.price === null && card.free !== false);
  if (f.price === 'paid') filtered = filtered.filter((card) => card.price !== null);
  return filtered;
}

/** Relevance first, then the chosen city, then how soon it starts, then real popularity. */
function rank(cards: DiscoverCard[], expanded: ExpandedQuery | null, cityId: string | null, interests: string[]) {
  const now = Date.now();
  for (const card of cards) {
    let score = expanded ? scoreText(`${card.title} ${card.title} ${card.summary ?? ''} ${card.category ?? ''}`, expanded, 1) * 3 : 0;
    if (cityId && card.cityId === cityId) score += 4;
    if (card.startsAt) {
      const days = (new Date(card.startsAt).getTime() - now) / 86_400_000;
      if (days >= -0.25) score += Math.max(0, 3 - days / 10);
    }
    if (card.members) score += Math.min(3, Math.log10(card.members + 1));
    if (card.rating) score += Math.min(1.5, card.rating.count / 10);
    if (interests.length && interests.some((interest) => `${card.title} ${card.category ?? ''}`.toLowerCase().includes(interest))) score += 2;
    if (card.isDemo) score -= 1;
    card.score = Math.round(score * 100) / 100;
  }
  return cards.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
}

/**
 * Picked days and "today" are the member's days (`zone` = memberZone). `to` is
 * the last millisecond before the next local day starts (used with lte).
 */
function parseFilters(query: Record<string, unknown>, zone: string): Filters {
  const s = (key: string) => (typeof query[key] === 'string' ? (query[key] as string).trim() : '');
  const typeKey = s('type');
  const types = typeKey && TYPE_GROUPS[typeKey] ? TYPE_GROUPS[typeKey]! : [...DISCOVER_TYPES];
  const when = s('when');
  const now = new Date();
  const lastMs = (day: string) => new Date(nextDayStartIn(day, zone).getTime() - 1);
  const endOfDay = lastMs(zonedDate(now, zone));
  const fromDay = /^\d{4}-\d{2}-\d{2}$/.test(s('from')) ? pickedDay(s('from'), 'from') : null;
  const toDay = /^\d{4}-\d{2}-\d{2}$/.test(s('to')) ? pickedDay(s('to'), 'to') : null;
  let from: Date | null = fromDay ? dayStartIn(fromDay, zone) : null;
  let to: Date | null = toDay ? lastMs(toDay) : null;
  if (when === 'today') [from, to] = [now, endOfDay];
  else if (when === 'week') [from, to] = [now, new Date(now.getTime() + 7 * 86_400_000)];
  else if (when === 'month') [from, to] = [now, new Date(now.getTime() + 31 * 86_400_000)];
  return {
    q: s('q').slice(0, 120),
    types,
    cityId: s('cityId') || null,
    countryId: s('countryId') || null,
    from,
    to,
    price: s('price') === 'free' || s('price') === 'paid' ? (s('price') as 'free' | 'paid') : null,
    mode: s('mode') === 'online' || s('mode') === 'in_person' ? (s('mode') as 'online' | 'in_person') : null,
    openOnly: s('open') === '1',
  };
}

/** The city a visitor starts in: their own city when signed in, else Dar es Salaam (launch focus). */
async function startingCity(userCity: string | null | undefined) {
  const byName = (name: string) => prisma.city.findFirst({ where: { name: textContains(name) }, select: { id: true, name: true, countryId: true, heroImage: true, country: { select: { name: true } } } });
  return (userCity ? await byName(userCity) : null) ?? (await byName('Dar es Salaam'));
}

discoverPublic.get(
  '/discover',
  route(async (req, res) => {
    const q = req.query as Record<string, unknown>;
    const zoneMatters = q.when === 'today' || typeof q.from === 'string' || typeof q.to === 'string';
    const f = parseFilters(q, zoneMatters ? await useMemberZone(req, res) : DEFAULT_TIMEZONE);
    // The site-wide location picker sends ?country=TZ&city=dar-es-salaam (code and slug).
    const countryParam = typeof req.query.country === 'string' ? req.query.country.trim() : '';
    const cityParam = typeof req.query.city === 'string' ? req.query.city.trim().toLowerCase() : '';
    let pickedName: string | null = null;
    if (countryParam && !f.countryId) {
      const country = await prisma.country.findFirst({ where: { OR: [{ code: countryParam.toUpperCase() }, { slug: countryParam.toLowerCase() }] }, select: { id: true } });
      f.countryId = country?.id ?? '__unknown__';
      if (cityParam && country) {
        const found = await prisma.city.findFirst({ where: { countryId: country.id, slug: cityParam }, select: { id: true } });
        if (found) f.cityId = found.id;
        else pickedName = cityParam.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      }
    }
    const me = req.auth ? await prisma.user.findUnique({ where: { id: req.auth.id }, select: { city: true, interests: true } }) : null;
    const interests = parseList(me?.interests ?? '[]').map((value) => String(value).toLowerCase()).filter(Boolean);
    let city = f.cityId ? await prisma.city.findUnique({ where: { id: f.cityId }, select: { id: true, name: true, countryId: true, heroImage: true, country: { select: { name: true } } } }) : null;
    if (!f.cityId && !f.countryId && req.query.anywhere !== '1') city = await startingCity(me?.city);
    const cityId = city?.id ?? null;
    const location = city ? { cityId: city.id, city: city.name, countryId: city.countryId, country: city.country.name, image: city.heroImage } : f.countryId ? { cityId: null, city: pickedName, countryId: f.countryId, country: (await prisma.country.findUnique({ where: { id: f.countryId }, select: { name: true } }))?.name ?? null, image: null } : null;
    const expanded = f.q.length >= 2 ? expandQuery(f.q) : null;
    const searching = !!expanded || req.query.type !== undefined || !!f.from || !!f.price || !!f.mode || f.openOnly;

    if (searching) {
      const cards = rank(await loadCards({ ...f, countryId: f.countryId ?? null }, expanded, 40), expanded, cityId, interests).filter((card) => !expanded || (card.score ?? 0) > 0);
      const counts: Record<string, number> = {};
      for (const card of cards) counts[card.type] = (counts[card.type] ?? 0) + 1;
      return res.json({ mode: 'search', location, q: f.q, related: expanded?.related.slice(0, 8) ?? [], counts, results: cards.slice(0, 60) });
    }

    const all = rank(await loadCards({ ...f, countryId: cityId ? null : f.countryId }, null, 30), null, cityId, interests);
    const inCity = (card: DiscoverCard) => !cityId || card.cityId === cityId;
    const dated = (card: DiscoverCard) => !!card.startsAt && ['activity', 'event', 'tournament', 'gaming_session'].includes(card.type);
    const soon = all.filter((card) => dated(card) && new Date(card.startsAt!).getTime() < Date.now() + 45 * 86_400_000);
    const happeningNear = [...soon.filter(inCity), ...all.filter((card) => inCity(card) && ['group', 'community'].includes(card.type) && !card.isPrivate)].slice(0, 12);
    const used = new Set(happeningNear.map((card) => card.id));
    const recommended = all.filter((card) => !used.has(card.id) && card.type !== 'place' && card.type !== 'trip').slice(0, 10);
    const trips = all.filter((card) => card.type === 'trip').sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? '')).slice(0, 6);
    const popular = all.filter((card) => ['community', 'group', 'study'].includes(card.type)).sort((a, b) => Number(inCity(b)) - Number(inCity(a)) || (b.members ?? 0) - (a.members ?? 0)).slice(0, 8);
    const beyond = all.filter((card) => cityId && card.cityId && card.cityId !== cityId && card.type !== 'place').slice(0, 10);
    // "Explore more": place categories that really have listings in this city.
    const categories = await prisma.place.groupBy({ by: ['categoryId'], where: { status: 'PUBLISHED', ...(cityId ? { cityId } : {}), categoryId: { not: null } }, _count: { _all: true } });
    const categoryRows = await prisma.category.findMany({ where: { id: { in: categories.map((row) => row.categoryId!) } }, select: { id: true, name: true, slug: true } });
    const exploreMore = categoryRows.map((row) => ({ ...row, count: categories.find((c) => c.categoryId === row.id)?._count._all ?? 0 })).sort((a, b) => b.count - a.count).slice(0, 8);
    res.json({ mode: 'sections', location, sections: { happeningNear, recommended, trips, popular, exploreMore, beyond }, personalised: interests.length > 0 });
  }),
);
