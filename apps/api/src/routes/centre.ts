import { Router } from 'express';
import { ENQUIRY_TYPE_LABELS, RESERVATION_STATUS_LABELS, ENQUIRY_STATUS_LABELS } from '@enhakkore/shared';
import { route } from '../lib/http';
import { localeOf } from '../services/ticketMoney';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/auth';
import { paymentSummary } from './tripPayments';
import { forTraveller, moneyBackFor, ticketMoneyBackFor, outstandingOf } from '../services/refundsDue';
import { moneyBackLines } from '@enhakkore/shared';

/**
 * The six "Bookings & trips" pages of the Account Centre. Each reads the
 * member's own existing records — enquiries, trip applications/bookings,
 * payments and receipts — and only shapes them for a page. Nothing here is
 * copied or created: one booking shown in Requests, Trips and Payments is the
 * same row every time.
 */
export const centreRouter = Router();
centreRouter.use(requireAuth);

/** Hotel, restaurant, venue and place enquiries: the member's reservations. */
export const RESERVATION_KINDS = ['ROOM', 'TABLE', 'VENUE', 'PLACE'];
/** Enquiry types that are requests to book something (not general questions or partnerships). */
export const REQUEST_KINDS = [...RESERVATION_KINDS, 'TRIP', 'PRIVATE_TRIP', 'EVENT_PLAN', 'EXPERIENCE', 'EVENT', 'ACTIVITY', 'CATERING', 'PRIVATE_CHEF'];

/** Enquiry statuses grouped into the four states a member sees. */
export const ENQUIRY_PENDING = ['NEW', 'CONTACTED', 'AWAITING_BUSINESS', 'ALTERNATIVE_OFFERED', 'NEGOTIATING', 'AWAITING_VERIFICATION', 'AWAITING_AGREEMENT', 'IN_PROGRESS'];
const ENQUIRY_ACCEPTED = ['APPROVED', 'PUBLISHED', 'CONFIRMED', 'CONVERTED'];
const ENQUIRY_DECLINED = ['DECLINED', 'UNSUCCESSFUL'];

type State = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED' | 'CLOSED';
export function enquiryState(status: string): State {
  if (ENQUIRY_PENDING.includes(status)) return 'PENDING';
  if (ENQUIRY_ACCEPTED.includes(status)) return 'ACCEPTED';
  if (ENQUIRY_DECLINED.includes(status)) return 'DECLINED';
  if (status === 'CANCELLED') return 'CANCELLED';
  return 'CLOSED';
}
/** Trip applications: APPLIED is waiting for a decision; anything after approval was accepted. */
export function applicationState(booking: { status: string; reviewedAt: Date | null }): State {
  if (booking.status === 'APPLIED') return 'PENDING';
  if (booking.status === 'DECLINED') return 'DECLINED';
  if (['PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED'].includes(booking.status)) return 'ACCEPTED';
  // Cancelled or refunded after a decision still counts as accepted-then-cancelled.
  return 'CANCELLED';
}
function customTripState(status: string): State {
  if (['NEW', 'MATCHING', 'QUOTED'].includes(status)) return 'PENDING';
  if (status === 'CONVERTED') return 'ACCEPTED';
  return 'CLOSED';
}

const STATE_LABEL: Record<State, string> = { PENDING: 'Pending', ACCEPTED: 'Accepted', DECLINED: 'Declined', CANCELLED: 'Cancelled', CLOSED: 'Closed' };

/** Pictures for enquiries, from the listing they are about (by id or slug). */
async function subjectImages(rows: { subjectType: string | null; subjectId: string | null }[]) {
  const ids = (type: string) => rows.filter((row) => row.subjectType === type && row.subjectId).map((row) => row.subjectId!);
  const [places, trips, events, activities, experiences] = await Promise.all([
    prisma.place.findMany({ where: { OR: [{ id: { in: ids('PLACE') } }, { slug: { in: ids('PLACE') } }] }, select: { id: true, slug: true, coverImage: true, area: true, city: { select: { name: true } } } }),
    prisma.trip.findMany({ where: { OR: [{ id: { in: ids('TRIP') } }, { slug: { in: ids('TRIP') } }] }, select: { id: true, slug: true, heroImage: true, destinationLabel: true } }),
    prisma.event.findMany({ where: { OR: [{ id: { in: ids('EVENT') } }, { slug: { in: ids('EVENT') } }] }, select: { id: true, slug: true, poster: true, venue: true } }),
    prisma.activity.findMany({ where: { OR: [{ id: { in: ids('ACTIVITY') } }, { slug: { in: ids('ACTIVITY') } }] }, select: { id: true, slug: true, coverImage: true, meetingPoint: true } }),
    prisma.experience.findMany({ where: { OR: [{ id: { in: ids('EXPERIENCE') } }, { slug: { in: ids('EXPERIENCE') } }] }, select: { id: true, slug: true, coverImage: true } }),
  ]);
  const map = new Map<string, { image: string | null; location: string | null; href: string | null }>();
  for (const p of places) for (const key of [p.id, p.slug]) map.set(`PLACE:${key}`, { image: p.coverImage, location: [p.area, p.city?.name].filter(Boolean).join(', ') || null, href: `/experiences/places/${p.slug}` });
  for (const t of trips) for (const key of [t.id, t.slug]) map.set(`TRIP:${key}`, { image: t.heroImage, location: t.destinationLabel, href: `/travel/${t.slug}` });
  for (const e of events) for (const key of [e.id, e.slug]) map.set(`EVENT:${key}`, { image: e.poster, location: e.venue, href: `/events/${e.slug}` });
  for (const a of activities) for (const key of [a.id, a.slug]) map.set(`ACTIVITY:${key}`, { image: a.coverImage, location: a.meetingPoint, href: `/activities/${a.slug}` });
  for (const x of experiences) for (const key of [x.id, x.slug]) map.set(`EXPERIENCE:${key}`, { image: x.coverImage, location: null, href: `/experiences/${x.slug}` });
  return (row: { subjectType: string | null; subjectId: string | null }) => map.get(`${row.subjectType}:${row.subjectId}`) ?? { image: null, location: null, href: null };
}

function enquiryDetails(details: string) {
  try {
    const value = JSON.parse(details) as Record<string, unknown>;
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

/* ------------------------------ My Reservations ----------------------------- */

centreRouter.get(
  '/reservations',
  route(async (req, res) => {
    const rows = await prisma.enquiry.findMany({
      where: { userId: req.auth!.id, type: { in: RESERVATION_KINDS }, status: { not: 'SPAM' } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const look = await subjectImages(rows);
    const now = Date.now();
    res.json({
      items: rows.map((row) => {
        const state = enquiryState(row.status);
        const ends = (row.endDate ?? row.startDate)?.getTime();
        const completed = state === 'ACCEPTED' && ends !== undefined && ends < now;
        const subject = look(row);
        const details = enquiryDetails(row.details);
        return {
          reference: row.reference,
          type: row.type,
          typeLabel: row.type === 'ROOM' ? 'Hotel' : row.type === 'TABLE' ? 'Restaurant' : row.type === 'VENUE' ? 'Venue' : 'Place',
          title: row.subjectTitle ?? ENQUIRY_TYPE_LABELS[row.type] ?? 'Reservation',
          image: subject.image,
          location: subject.location ?? (typeof details.location === 'string' ? details.location : null),
          listingHref: subject.href,
          startDate: row.startDate,
          endDate: row.endDate,
          time: typeof details.time === 'string' ? details.time : null,
          guests: row.people,
          // Pending | Confirmed | Declined | Cancelled | Completed
          state: completed ? 'COMPLETED' : state === 'ACCEPTED' ? 'CONFIRMED' : state === 'CLOSED' ? 'CANCELLED' : state,
          statusLabel: completed ? 'Completed' : RESERVATION_STATUS_LABELS[row.status] ?? ENQUIRY_STATUS_LABELS[row.status] ?? row.status,
          decisionReason: state === 'DECLINED' ? row.decisionReason : null,
          createdAt: row.createdAt,
        };
      }),
    });
  }),
);

/* ---------------------------- My Booking Requests --------------------------- */

centreRouter.get(
  '/requests',
  route(async (req, res) => {
    const userId = req.auth!.id;
    const [enquiries, applications, custom] = await Promise.all([
      prisma.enquiry.findMany({ where: { userId, type: { in: REQUEST_KINDS }, status: { not: 'SPAM' } }, orderBy: { createdAt: 'desc' }, take: 200 }),
      prisma.booking.findMany({
        where: { userId, channel: 'APPLICATION' },
        include: { trip: { select: { title: true, heroImage: true, slug: true, destinationLabel: true } }, departure: { select: { startDate: true, endDate: true } } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      prisma.customTripRequest.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    const look = await subjectImages(enquiries);
    const items = [
      ...applications.map((b) => {
        const state = applicationState(b);
        return {
          id: `B:${b.id}`,
          reference: b.reference,
          kind: 'TRIP_APPLICATION',
          kindLabel: 'Trip request',
          title: b.trip.title,
          image: b.trip.heroImage,
          location: b.trip.destinationLabel,
          submittedAt: b.createdAt,
          requestedStart: b.departure.startDate,
          requestedEnd: b.departure.endDate,
          people: b.travellers,
          state,
          stateLabel: STATE_LABEL[state],
          decidedAt: b.reviewedAt,
          decisionReason: state === 'DECLINED' || state === 'CANCELLED' ? b.cancelReason : null,
          // Accepted: the same booking now lives in My Trips.
          result: state === 'ACCEPTED' ? { label: 'See it in My Trips', href: `/account/trips` } : null,
          href: `/account/applications/${b.reference}`,
        };
      }),
      ...enquiries.map((e) => {
        const state = enquiryState(e.status);
        const subject = look(e);
        const reservation = RESERVATION_KINDS.includes(e.type);
        return {
          id: `E:${e.id}`,
          reference: e.reference,
          kind: e.type,
          kindLabel: ENQUIRY_TYPE_LABELS[e.type] ?? 'Request',
          title: e.subjectTitle ?? ENQUIRY_TYPE_LABELS[e.type] ?? 'Request',
          image: subject.image,
          location: subject.location,
          submittedAt: e.createdAt,
          requestedStart: e.startDate,
          requestedEnd: e.endDate,
          people: e.people,
          state,
          stateLabel: STATE_LABEL[state],
          statusDetail: reservation ? RESERVATION_STATUS_LABELS[e.status] ?? e.status : ENQUIRY_STATUS_LABELS[e.status] ?? e.status,
          decidedAt: e.decidedAt,
          decisionReason: state === 'DECLINED' ? e.decisionReason : null,
          result: state === 'ACCEPTED' && reservation ? { label: 'See it in My Reservations', href: '/account/reservations' } : null,
          href: `/account/enquiries#${e.reference}`,
        };
      }),
      ...custom.map((c) => {
        const state = customTripState(c.status);
        return {
          id: `C:${c.id}`,
          reference: null,
          kind: 'CUSTOM_TRIP',
          kindLabel: 'Custom trip request',
          title: c.destination,
          image: null,
          location: c.destination,
          submittedAt: c.createdAt,
          requestedStart: c.startDate,
          requestedEnd: c.endDate,
          people: c.travellers,
          state,
          stateLabel: STATE_LABEL[state],
          decidedAt: state === 'PENDING' ? null : c.updatedAt,
          decisionReason: null,
          result: null,
          href: '/account/enquiries#custom',
        };
      }),
    ].sort((a, b) => +new Date(b.submittedAt) - +new Date(a.submittedAt));
    res.json({
      items,
      counts: { pending: items.filter((i) => i.state === 'PENDING').length, processed: items.filter((i) => i.state !== 'PENDING').length },
    });
  }),
);

/* --------------------------------- My Trips --------------------------------- */

/** Bookings that were accepted (or bought outright): never applications still waiting, never declined ones. */
centreRouter.get(
  '/trips',
  route(async (req, res) => {
    const rows = await prisma.booking.findMany({
      where: {
        userId: req.auth!.id,
        OR: [
          { status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED'] } },
          // Cancelled after acceptance keeps its history here; withdrawn applications do not.
          { status: { in: ['CANCELLED', 'REFUNDED'] }, OR: [{ reviewedAt: { not: null } }, { channel: 'CHECKOUT' }, { amountPaid: { gt: 0 } }] },
          // Money coming back is never out of sight, whatever the booking is now.
          { refundDue: { isNot: null } },
        ],
      },
      include: { trip: { select: { title: true, slug: true, heroImage: true, destinationLabel: true, depositAmount: true } }, departure: { select: { startDate: true, endDate: true } }, user: { select: { locale: true } }, refundDue: true },
      orderBy: { departure: { startDate: 'asc' } },
    });
    const now = Date.now();
    const backs = await moneyBackFor(rows);
    res.json({
      items: rows.map((b) => {
        const past = b.departure.endDate.getTime() < now;
        const shown = forTraveller(b, backs.get(b.id));
        const phase = ['CANCELLED', 'REFUNDED', 'DECLINED'].includes(b.status) ? 'CANCELLED' : b.status === 'COMPLETED' || (past && b.status === 'CONFIRMED') ? 'COMPLETED' : 'UPCOMING';
        return {
          reference: b.reference,
          title: b.trip.title,
          image: b.trip.heroImage,
          destination: b.trip.destinationLabel,
          startDate: b.departure.startDate,
          endDate: b.departure.endDate,
          travellers: b.travellers,
          status: shown.status,
          statusLabel: { PENDING_PAYMENT: 'Accepted · awaiting payment', CONFIRMED: past ? 'Completed' : 'Confirmed', COMPLETED: 'Completed', CANCELLED: shown.moneyBackLabel ?? 'Cancelled', DECLINED: shown.moneyBackLabel ?? 'Not accepted', REFUNDED: shown.moneyBackLabel ?? 'Refunded' }[b.status] ?? b.status,
          moneyBack: shown.moneyBack,
          phase,
          outstanding: outstandingOf(b),
          currency: b.currency,
          href: `/account/applications/${b.reference}`,
          tripHref: `/travel/${b.trip.slug}`,
        };
      }),
    });
  }),
);

/* ----------------------------- My Trip Payments ----------------------------- */

centreRouter.get(
  '/payments',
  route(async (req, res) => {
    const userId = req.auth!.id;
    const bookings = await prisma.booking.findMany({
      where: { userId, OR: [{ status: { notIn: ['APPLIED', 'DECLINED'] } }, { refundDue: { isNot: null } }] },
      include: {
        trip: { select: { title: true, heroImage: true, depositAmount: true, currency: true } },
        departure: { select: { startDate: true, bookingDeadline: true } },
        // Only real money: test (simulated) gateway payments are never shown as paid.
        payments: { where: { status: { in: ['SUCCEEDED', 'REFUNDED'] }, simulated: false }, orderBy: { settledAt: 'asc' } },
        receipts: { where: { status: { in: ['SUBMITTED', 'UNDER_VERIFICATION'] } }, select: { reference: true, amount: true, createdAt: true } },
        user: { select: { locale: true } },
        refundDue: true,
      },
    });
    const backs = await moneyBackFor(bookings);
    const paid: unknown[] = [];
    const due: unknown[] = [];
    for (const b of bookings) {
      const summary = paymentSummary(b, b.trip);
      let running = 0;
      for (const p of b.payments) {
        const kind = summary.deposit !== null && running < summary.deposit ? (running + p.amount <= summary.deposit ? 'Deposit payment' : 'Deposit and balance') : summary.deposit !== null ? 'Balance payment' : 'Payment';
        running += p.amount;
        paid.push({
          id: p.id,
          bookingReference: b.reference,
          title: b.trip.title,
          image: b.trip.heroImage,
          kind,
          amount: p.amount,
          currency: p.currency,
          date: p.settledAt ?? p.createdAt,
          status: p.status === 'REFUNDED' ? 'Refunded' : 'Paid · verified',
          transactionRef: p.providerRef,
          href: `/account/applications/${b.reference}`,
        });
      }
      if (['PENDING_PAYMENT', 'CONFIRMED'].includes(b.status) && summary.outstanding > 0) {
        const depositDue = summary.depositOutstanding !== null && summary.depositOutstanding > 0;
        due.push({
          bookingReference: b.reference,
          title: b.trip.title,
          image: b.trip.heroImage,
          kind: depositDue ? 'Deposit due' : 'Balance due',
          amount: depositDue ? summary.depositOutstanding : summary.outstanding,
          totalOutstanding: summary.outstanding,
          currency: b.currency,
          dueDate: depositDue ? b.departure.bookingDeadline : b.departure.bookingDeadline ?? b.departure.startDate,
          status: b.receipts.length ? 'Receipt under verification' : 'Awaiting payment',
          href: `/account/applications/${b.reference}?pay=1`,
        });
      }
    }
    paid.sort((a, b) => +new Date((b as { date: Date }).date) - +new Date((a as { date: Date }).date));
    // Money coming back: still to be sent, being checked, and returned.
    const returns = bookings.flatMap((b) => {
      const back = backs.get(b.id);
      const label = back ? moneyBackLines(back, b.user.locale === 'sw' ? 'sw' : 'en').join(' ') : '';
      return back && label ? [{ bookingReference: b.reference, title: b.trip.title, image: b.trip.heroImage, ...back, label, href: `/account/applications/${b.reference}` }] : [];
    });
    // The same for tickets: their money coming back stands beside the trips'.
    const owedTickets = await prisma.eventRegistration.findMany({ where: { userId, refundDue: { isNot: null } }, select: { id: true, reference: true, event: { select: { title: true, slug: true, poster: true } } }, orderBy: { createdAt: 'desc' } });
    const locale = owedTickets.length > 0 ? await localeOf(userId) : 'en';
    const ticketBacks = await ticketMoneyBackFor(owedTickets.map((row) => row.id));
    for (const row of owedTickets) {
      const back = ticketBacks.get(row.id);
      const label = back ? moneyBackLines(back, locale).join(' ') : '';
      if (back && label) returns.push({ bookingReference: row.reference, title: row.event.title, image: row.event.poster ?? '', ...back, label, href: `/events/${row.event.slug}` });
    }
    res.json({ paid, due, returns });
  }),
);
