import { Router } from 'express';
import { z } from 'zod';
import { TRAVEL_STYLES, TRIP_TYPES, isPlainDate } from '@enhakkore/shared';
import type { Prisma } from '@prisma/client';
import { ApiError, pageParams, paginated, route } from '../lib/http';
import { prisma } from '../lib/prisma';
import { textContains } from '../lib/search';
import { toReview, toTripDetail, toTripSummary } from '../serializers';
import { viewerGroup } from '../services/ageSafety';
import { ANONYMOUS_TRAVELLER, TRAVELLER_SELECT, travellerBadgeFor } from '../services/travellerPrivacy';

/** Empty, or a value whose leading YYYY-MM-DD is a real calendar date (31 Feb is refused, not rolled over). */
const realDay = (v: string | undefined) => !v || (/^\d{4}-\d{2}-\d{2}/.test(v) ? isPlainDate(v.slice(0, 10)) : !Number.isNaN(new Date(v).getTime()));

export const tripsRouter = Router();

const listQuery = z.object({
  q: z.string().trim().max(120).optional(),
  destination: z.string().trim().optional(),
  country: z.string().trim().optional(),
  type: z.string().trim().optional(),
  style: z.string().trim().optional(),
  organizer: z.string().trim().optional(),
  minPrice: z.coerce.number().int().nonnegative().optional(),
  maxPrice: z.coerce.number().int().nonnegative().optional(),
  minDuration: z.coerce.number().int().positive().optional(),
  maxDuration: z.coerce.number().int().positive().optional(),
  from: z.string().trim().optional().refine((v) => realDay(v), 'Choose a real date (YYYY-MM-DD).'),
  to: z.string().trim().optional().refine((v) => realDay(v), 'Choose a real date (YYYY-MM-DD).'),
  minGroup: z.coerce.number().int().positive().optional(),
  maxGroup: z.coerce.number().int().positive().optional(),
  availableOnly: z.coerce.boolean().optional(),
  featured: z.coerce.boolean().optional(),
  sort: z.enum(['recommended', 'price_asc', 'price_desc', 'date', 'rating', 'newest']).default('recommended'),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().optional(),
});

const TRIP_INCLUDE = {
  destination: true,
  // The published-trip count is shown on the organizer block of every card and
  // on the trip page, so it has to come along with the organizer.
  organizer: { include: { _count: { select: { trips: { where: { status: 'PUBLISHED' } } } } } },
  departures: { orderBy: { startDate: 'asc' } },
} satisfies Prisma.TripInclude;

tripsRouter.get(
  '/',
  route(async (req, res) => {
    const query = listQuery.parse(req.query);
    const page = pageParams(query as Record<string, unknown>, 12, 48);

    // Only published listings are ever visible on the public marketplace.
    const where: Prisma.TripWhereInput = { status: 'PUBLISHED' };
    const and: Prisma.TripWhereInput[] = [];

    if (query.q) {
      and.push({
        OR: [
          { title: textContains(query.q) },
          { summary: textContains(query.q) },
          { destination: { name: textContains(query.q) } },
          { destination: { country: textContains(query.q) } },
          { organizer: { companyName: textContains(query.q) } },
        ],
      });
    }
    if (query.destination) {
      and.push({ destination: { OR: [{ slug: query.destination }, { name: textContains(query.destination) }] } });
    }
    if (query.country) and.push({ destination: { country: textContains(query.country) } });
    if (query.organizer) and.push({ organizer: { slug: query.organizer } });

    const types = splitList(query.type).filter((t) => TRIP_TYPES.includes(t as never));
    if (types.length) and.push({ type: { in: types } });

    const styles = splitList(query.style).filter((s) => TRAVEL_STYLES.includes(s as never));
    if (styles.length) and.push({ style: { in: styles } });

    if (query.minPrice != null) and.push({ basePrice: { gte: query.minPrice } });
    if (query.maxPrice != null) and.push({ basePrice: { lte: query.maxPrice } });
    if (query.minDuration != null) and.push({ durationDays: { gte: query.minDuration } });
    if (query.maxDuration != null) and.push({ durationDays: { lte: query.maxDuration } });
    if (query.featured) and.push({ featured: true });

    // Date and availability filters constrain the departures, not the listing —
    // a trip matches when at least one of its departures qualifies.
    const departureWhere: Prisma.TripDateWhereInput = {};
    if (query.from) departureWhere.startDate = { gte: startOfDay(query.from) };
    if (query.to) departureWhere.endDate = { lte: endOfDay(query.to) };
    if (query.minGroup != null) departureWhere.capacity = { gte: query.minGroup };
    if (query.maxGroup != null) {
      departureWhere.capacity = { ...(departureWhere.capacity as object), lte: query.maxGroup };
    }
    if (query.availableOnly) {
      departureWhere.status = { in: ['OPEN', 'ALMOST_FULL'] };
      departureWhere.startDate = { ...(departureWhere.startDate as object), gte: new Date() };
    }
    if (Object.keys(departureWhere).length > 0) {
      and.push({ departures: { some: departureWhere } });
    }

    if (and.length) where.AND = and;

    const orderBy = sortOrder(query.sort);

    const [rows, total] = await Promise.all([
      prisma.trip.findMany({ where, include: TRIP_INCLUDE, orderBy, skip: page.skip, take: page.take }),
      prisma.trip.count({ where }),
    ]);

    res.json(paginated(rows.map(toTripSummary), total, page));
  }),
);

/** Homepage rail: published trips with an upcoming departure, soonest first. */
tripsRouter.get(
  '/upcoming',
  route(async (req, res) => {
    const take = Math.min(12, Number(req.query.limit ?? 6) || 6);
    const rows = await prisma.trip.findMany({
      where: {
        status: 'PUBLISHED',
        departures: { some: { startDate: { gte: new Date() }, status: { in: ['OPEN', 'ALMOST_FULL'] } } },
      },
      include: TRIP_INCLUDE,
      take,
    });

    const sorted = rows
      .map(toTripSummary)
      .filter((trip) => trip.nextDeparture)
      .sort((a, b) => (a.nextDeparture!.startDate < b.nextDeparture!.startDate ? -1 : 1));

    res.json({ items: sorted });
  }),
);

tripsRouter.get(
  '/:slug',
  route(async (req, res) => {
    const trip = await prisma.trip.findUnique({
      where: { slug: req.params.slug },
      include: {
        ...TRIP_INCLUDE,
        itinerary: { orderBy: { dayNumber: 'asc' } },
        impactProject: true,
        reviews: {
          where: { published: true },
          include: { user: { select: TRAVELLER_SELECT } },
          orderBy: { createdAt: 'desc' },
          take: 8,
        },
      },
    });

    if (!trip) throw ApiError.notFound('We could not find that trip.');

    // Drafts and listings under review are visible only to their organizer and
    // to admins — never to the public.
    const viewer = req.auth;
    const isOwner = viewer?.organizerId === trip.organizerId;
    const isAdmin = viewer?.role === 'ADMIN';
    if (trip.status !== 'PUBLISHED' && !isOwner && !isAdmin) {
      throw ApiError.notFound('We could not find that trip.');
    }

    // "Who's coming" shows only travellers with a confirmed booking, and only
    // their name, avatar and country — and only those who may appear to this viewer by age
    // (never an under-16 to a signed-out visitor or a 16+ member), hidden profiles anonymised, and
    // the country only when the traveller's location setting allows it (services/travellerPrivacy.ts).
    const travellerRows = await prisma.booking.findMany({
      where: { tripId: trip.id, status: { in: ['CONFIRMED', 'COMPLETED'] } },
      select: { user: { select: TRAVELLER_SELECT } },
      distinct: ['userId'],
      orderBy: { createdAt: 'desc' },
      take: 24,
    });
    const who = { id: viewer?.id ?? null, group: await viewerGroup(viewer?.id), seesAll: isOwner || isAdmin };
    const travellers = travellerRows.map((row) => travellerBadgeFor(row.user, who)).filter((t): t is NonNullable<typeof t> => !!t);
    const detail = toTripDetail({ ...trip, reviews: [] }, []);
    res.json({ ...detail, travellers, reviews: trip.reviews.map((review) => ({ ...toReview({ ...review, user: { id: '', name: '' } }), author: travellerBadgeFor(review.user, who) ?? ANONYMOUS_TRAVELLER })) });
  }),
);

tripsRouter.get(
  '/:slug/reviews',
  route(async (req, res) => {
    const trip = await prisma.trip.findUnique({ where: { slug: req.params.slug }, select: { id: true } });
    if (!trip) throw ApiError.notFound('We could not find that trip.');

    const page = pageParams(req.query as Record<string, unknown>, 10, 50);
    const where = { tripId: trip.id, published: true };

    const [rows, total] = await Promise.all([
      prisma.review.findMany({
        where,
        include: { user: { select: TRAVELLER_SELECT } },
        orderBy: { createdAt: 'desc' },
        skip: page.skip,
        take: page.take,
      }),
      prisma.review.count({ where }),
    ]);

    const who = { id: req.auth?.id ?? null, group: await viewerGroup(req.auth?.id), seesAll: req.auth?.role === 'ADMIN' };
    res.json(paginated(rows.map((review) => ({ ...toReview({ ...review, user: { id: '', name: '' } }), author: travellerBadgeFor(review.user, who) ?? ANONYMOUS_TRAVELLER })), total, page));
  }),
);

/* -------------------------------------------------------------------------- */

function splitList(value?: string): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((v) => v.trim().toUpperCase())
    .filter(Boolean);
}

function sortOrder(sort: string): Prisma.TripOrderByWithRelationInput[] {
  switch (sort) {
    case 'price_asc':
      return [{ basePrice: 'asc' }];
    case 'price_desc':
      return [{ basePrice: 'desc' }];
    case 'rating':
      return [{ rating: 'desc' }, { reviewCount: 'desc' }];
    case 'newest':
      return [{ publishedAt: 'desc' }, { createdAt: 'desc' }];
    case 'date':
      return [{ createdAt: 'asc' }];
    default:
      // "Recommended" leads with featured listings, then social proof.
      return [{ featured: 'desc' }, { rating: 'desc' }, { reviewCount: 'desc' }];
  }
}

/*
 * Departure dates are date-only values stored at 00:00 UTC of the calendar
 * day, so a picked day is compared on the UTC calendar explicitly, never in
 * the server process's zone (which would move it if the server ran with TZ set).
 */
function startOfDay(value: string): Date {
  const date = new Date(value);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

function endOfDay(value: string): Date {
  const date = new Date(value);
  date.setUTCHours(23, 59, 59, 999);
  return date;
}
