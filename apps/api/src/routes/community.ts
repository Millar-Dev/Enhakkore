import { Router, type Request } from 'express';
import { usernameProblem } from '../services/usernames';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { recordActivity } from '../services/activity';
import { ENQUIRY_TYPES, ENQUIRY_TYPE_LABELS, RESERVATION_TYPES, departureStatus, formatMoney, slugify, type Money, shortenText } from '@enhakkore/shared';
import { env } from '../env';
import { ApiError, route } from '../lib/http';
import { bookingReference, shortCode } from '../lib/ids';
import { parseList, parseObjects } from '../lib/json';
import { prisma } from '../lib/prisma';
import { assertEmailConfirmed, requireConfirmedEmail } from '../services/emailGate';
import { alertNewReport, fileReport, ALREADY_REPORTED, reportTargetOf, detailsWithEvidence } from '../services/reports';
import { recapReportTarget } from './recaps';
import { returnSeats } from '../services/bookings';
import { MAX_TICKETS_PER_ORDER, eventPaymentMethods, holdExpiresAt, liveHoldWhere, normalizeEmail, normalizePhone, releaseExpiredHolds } from '../services/eventHolds';
import { retryOnConflict } from '../lib/txConflict';
import { textContains } from '../lib/search';
import { can, requireAuth } from '../middleware/auth';
import { auditRow } from '../services/audit';
import { notify, notifyStaff } from '../services/notifications';
import { paymentSummary } from './tripPayments';
import { forTraveller, moneyBackFor, outstandingOf, oweEverythingHeld, owedSentence, tellFinanceOwed } from '../services/refundsDue';
import { recordEngagement } from '../services/popularity';
import { notifyEnquiry } from '../services/whatsapp';
import { ENHAKKORE_ORGANIZER_SLUG } from '../services/resources/hooks';
import { decideParticipant } from './cc/operations';
import { addToSubjectChat, chatOpenedFor, leaveSubjectChat } from '../services/subjectChat';
import { locationShown } from '../services/social';
import { OWNER_ALIAS, hiddenOwnerIds, ownerHiddenFrom, ownersHiddenFrom } from '../services/ownerPresence';
import { namedActivityWhere } from '../services/participantPrivacy';
import { activityIsMixedAge, activitySpaceHost, ageGroup, appearsTo, assertCanConnect, assertSpaceAdmits, canPrivatelyInteract, discoverableWhere, discoveryGroupOf, mayViewProfile, rosterFilter, spaceAdmits, viewerGroup } from '../services/ageSafety';
import { plainDayEndEat } from '../lib/eatDay';

/**
 * What members and visitors send: enquiries, trip applications, event
 * registrations, requests to join activities, and everything in Connect.
 *
 * Public forms carry a hidden "website" field that people never see and bots
 * fill in, and are rate-limited per address. Nothing sent here is published
 * without a person on the team reviewing it.
 */
export const communityRouter = Router();

/** Example listings exist to show the layout; nobody can sign up for one. */
export const DEMO_MESSAGE = 'This is an example (DEMO) listing, not a real scheduled activity, so registration is closed.';

const formLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.isProduction ? 15 : 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Too many submissions from here. Please try again a little later, or message us on WhatsApp.' } },
});

const socialLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: env.isProduction ? 60 : 2000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Slow down a little — try again in a while.' } },
});

/** Bots fill every field; people never see this one. */
function rejectBots(req: Request) {
  if (typeof req.body?.website === 'string' && req.body.website.trim() !== '') {
    throw ApiError.badRequest('Submission refused.');
  }
}

const phone = z
  .string()
  .trim()
  .min(7, 'Enter a phone number we can reach you on.')
  .max(30)
  .regex(/^[+\d][\d\s()-]{6,}$/, 'Enter a valid phone number.');

/* -------------------------------- Enquiries ------------------------------- */

const enquirySchema = z
  .object({
    type: z.enum(ENQUIRY_TYPES).default('GENERAL'),
    subjectType: z.string().max(40).optional(),
    subjectId: z.string().max(60).optional(),
    subjectTitle: z.string().max(200).optional(),
    name: z.string().trim().min(2, 'Tell us your name.').max(100),
    phone: phone.optional().or(z.literal('')),
    email: z.string().trim().toLowerCase().email('Enter a valid email address.').optional().or(z.literal('')),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
    people: z.number().int().min(1).max(10000).optional().nullable(),
    message: z.string().trim().min(5, 'Tell us a little more.').max(4000),
    details: z.record(z.string().max(60), z.string().max(1000)).optional(),
  })
  .refine((value) => !!value.phone || !!value.email, { message: 'Give a phone number or an email so we can reply.', path: ['phone'] })
  .superRefine((value, ctx) => {
    // Hotel and restaurant requests need their essentials, and a WhatsApp/phone number.
    if ((value.type === 'ROOM' || value.type === 'TABLE') && !value.phone) {
      ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Give a phone or WhatsApp number so we can confirm.' });
    }
    if (value.type === 'ROOM') {
      if (!value.startDate) ctx.addIssue({ code: 'custom', path: ['startDate'], message: 'Choose your check-in date.' });
      if (!value.endDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Choose your check-out date.' });
      if (value.startDate && value.endDate && value.endDate <= value.startDate) {
        ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Check-out must be after check-in.' });
      }
    }
    if (value.type === 'TABLE') {
      if (!value.startDate) ctx.addIssue({ code: 'custom', path: ['startDate'], message: 'Choose a date.' });
      if (!value.details?.time) ctx.addIssue({ code: 'custom', path: ['time'], message: 'Choose a time.' });
      if (!value.people) ctx.addIssue({ code: 'custom', path: ['people'], message: 'How many guests?' });
    }
    if (value.type === 'VENUE') {
      if (!value.phone) ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Give a phone or WhatsApp number so we can confirm.' });
      if (!value.startDate) ctx.addIssue({ code: 'custom', path: ['startDate'], message: 'Choose the event date.' });
      if (!value.people) ctx.addIssue({ code: 'custom', path: ['people'], message: 'How many guests?' });
      if (!value.details?.eventType) ctx.addIssue({ code: 'custom', path: ['eventType'], message: 'What kind of event is it?' });
    }
    if (value.type === 'TRIP') {
      if (!value.phone) ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Give a phone or WhatsApp number so we can reply.' });
      if (!value.people) ctx.addIssue({ code: 'custom', path: ['people'], message: 'How many travellers?' });
    }
    if (value.type === 'PARTNERSHIP' && !value.details?.businessName) {
      ctx.addIssue({ code: 'custom', path: ['businessName'], message: 'Give the business name.' });
    }
  });

const ENQUIRY_THANKS: Record<string, string> = {
  TRIP: 'Thank you — your trip request has reached the Enhakkore travel team. This is a request, not a confirmed place: we will contact you about dates, availability and how to secure your place.',
  ROOM: 'Thank you — your hotel enquiry has reached the Enhakkore team. This is a request, not a booking: no room is reserved until the property confirms availability and price.',
  VENUE: 'Thank you — your venue enquiry has reached the Enhakkore team. This is a request, not a booking: the venue is not reserved until the team confirms it with the venue.',
  TABLE: 'Thank you — your reservation request has reached the Enhakkore team. Your table is not confirmed until the restaurant accepts it; we will tell you as soon as it does.',
  EVENT_PLAN: 'Thank you — your event-planning request has reached the Enhakkore team. Sending it is free; we will contact you to discuss your event and, if you wish, a quotation.',
  PARTNERSHIP: 'Thank you — your application has reached the Enhakkore team. We review every business before anything is published, and will contact you.',
  VOLUNTEER: 'Thank you for offering your time. The impact team will contact you about upcoming opportunities.',
};

/** Who manages the place an enquiry is about, when it is one a partner may read (cc/operations partnerEnquiries). */
async function enquiryManager(enquiry: { type: string; subjectType: string | null; subjectId: string | null }): Promise<string | null> {
  if (enquiry.type === 'PARTNERSHIP' || enquiry.subjectType !== 'PLACE' || !enquiry.subjectId) return null;
  return (await prisma.place.findUnique({ where: { id: enquiry.subjectId }, select: { managerId: true } }))?.managerId ?? null;
}

communityRouter.post(
  '/enquiries',
  formLimiter,
  route(async (req, res) => {
    rejectBots(req);
    const input = enquirySchema.parse(req.body);
    // Hotel, restaurant and venue requests are tied to an account, so the
    // customer can follow the request and its status in their Account Centre.
    if ((RESERVATION_TYPES as readonly string[]).includes(input.type) && !req.auth) {
      throw ApiError.unauthorized('Sign in or create a free account to send a reservation request.');
    }
    // Owner decision 2B: reservations are money actions, so they need a confirmed email.
    if ((RESERVATION_TYPES as readonly string[]).includes(input.type) && req.auth) await assertEmailConfirmed(req.auth.id);
    // A double tap, a retry on a slow connection or a second submit of the same
    // request returns the first one instead of creating a duplicate.
    const contact = req.auth?.id ? { userId: req.auth.id } : input.phone ? { phone: input.phone } : input.email ? { email: input.email } : null;
    if (contact) {
      const duplicate = await prisma.enquiry.findFirst({
        where: {
          ...contact,
          type: input.type,
          subjectId: input.subjectId ?? null,
          startDate: input.startDate ? new Date(`${input.startDate}T12:00:00Z`) : null,
          status: { notIn: ['CANCELLED', 'DECLINED', 'CLOSED', 'SPAM'] },
          createdAt: { gte: new Date(Date.now() - 30 * 60 * 1000) },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (duplicate) {
        return res.status(200).json({
          reference: duplicate.reference,
          duplicate: true,
          notice: null,
          message: `You already sent this request a few minutes ago (reference ${duplicate.reference}). We have it — there is no need to send it again.`,
        });
      }
    }
    const enquiry = await prisma.enquiry.create({
      data: {
        reference: `ENQ-${shortCode(6)}`,
        type: input.type,
        subjectType: input.subjectType ?? null,
        subjectId: input.subjectId ?? null,
        subjectTitle: input.subjectTitle ?? null,
        userId: req.auth?.id ?? null,
        name: input.name,
        phone: input.phone || null,
        email: input.email || null,
        startDate: input.startDate ? new Date(`${input.startDate}T12:00:00Z`) : null,
        endDate: input.endDate ? new Date(`${input.endDate}T12:00:00Z`) : null,
        people: input.people ?? null,
        message: input.message,
        details: JSON.stringify(input.details ?? {}),
      },
    });
    const notice = await notifyEnquiry(enquiry);
    const managerId = await enquiryManager(enquiry);
    // The responsible team members see it in the control centre straight away.
    await notifyStaff(enquiry.type === 'PARTNERSHIP' ? 'partnerships.view' : 'enquiries.view', {
      type: 'ENQUIRY_RECEIVED',
      title: `New ${(ENQUIRY_TYPE_LABELS[enquiry.type] ?? 'enquiry').toLowerCase()} · ${enquiry.reference}`,
      body: [enquiry.subjectTitle, enquiry.startDate?.toISOString().slice(0, 10), enquiry.people ? `${enquiry.people} people` : null].filter(Boolean).join(' · ') || shortenText(enquiry.message, 120),
      link: `/admin/enquiries?ref=${enquiry.reference}`,
    }, { managerId });
    if (enquiry.userId) {
      await notify({
        userId: enquiry.userId,
        type: 'ENQUIRY_RECEIVED',
        title: `Enquiry ${enquiry.reference} received`,
        body: enquiry.subjectTitle ? `About ${enquiry.subjectTitle}. We will reply soon.` : 'We will reply soon.',
        link: '/account/enquiries',
      });
    }
    if (enquiry.subjectType && enquiry.subjectId) await recordEngagement(req, enquiry.subjectType, enquiry.subjectId, 'ENQUIRY');
    res.status(201).json({
      reference: enquiry.reference,
      notice,
      message:
        ENQUIRY_THANKS[enquiry.type] ??
        'Thank you — your enquiry has reached the Enhakkore team. This is not a confirmed booking: we will reply to confirm availability and details.',
    });
  }),
);

/* ----------------------------- Trip applications --------------------------- */

const applySchema = z.object({
  departureId: z.string().min(5),
  travellers: z
    .array(
      z.object({
        fullName: z.string().trim().min(2, 'Full name, please.').max(120),
        phone: z.string().trim().max(30).optional().or(z.literal('')),
        email: z.string().trim().max(200).optional().or(z.literal('')),
        notes: z.string().trim().max(600).optional().or(z.literal('')),
      }),
    )
    .min(1)
    .max(20),
  priceTier: z.string().max(120).optional().nullable(),
  contactPhone: phone,
  notes: z.string().trim().max(2000).optional(),
});

/**
 * Applies for places on an Enhakkore departure.
 *
 * Seats are held at once with the same conditional update that protects every
 * departure from overselling; a declined or cancelled application gives them
 * back. Nothing is charged: the team approves, the traveller pays by the
 * method shown, and the booking is confirmed when the payment is verified.
 */
communityRouter.post(
  '/trips/apply',
  requireAuth,
  requireConfirmedEmail,
  formLimiter,
  route(async (req, res) => {
    const input = applySchema.parse(req.body);
    const departure = await prisma.tripDate.findUnique({
      where: { id: input.departureId },
      include: { trip: { include: { organizer: true } } },
    });
    if (!departure || departure.trip.organizer.slug !== ENHAKKORE_ORGANIZER_SLUG || departure.trip.status !== 'PUBLISHED') {
      throw ApiError.notFound('That departure is not open for applications.');
    }
    if (departure.startDate.getTime() < Date.now()) throw ApiError.unprocessable('That departure has already left.', 'departure_past');
    if (departure.status === 'CLOSED') throw ApiError.unprocessable('Applications for this date are closed.', 'departure_closed');
    if (departure.bookingDeadline && plainDayEndEat(departure.bookingDeadline).getTime() < Date.now()) {
      throw ApiError.unprocessable('The application deadline for this date has passed.', 'deadline_passed');
    }

    const existing = await prisma.booking.findFirst({
      where: { userId: req.auth!.id, tripDateId: departure.id, status: { in: ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'] } },
    });
    if (existing) {
      throw ApiError.conflict(`You already have an application for this date (${existing.reference}).`, 'already_applied');
    }

    // The price: a named tier (e.g. international visitor) or the departure's own.
    const tiers = parseObjects<{ label: string; amount: number; currency: string }>(departure.trip.priceTiers);
    const tier = input.priceTier ? tiers.find((item) => item.label === input.priceTier) : undefined;
    if (input.priceTier && !tier) throw ApiError.badRequest('Choose one of the prices shown.');
    const unit = tier ? Number(tier.amount) : (departure.price ?? departure.trip.basePrice);
    const currency = tier ? tier.currency : departure.trip.currency;
    const count = input.travellers.length;

    const booking = await prisma.$transaction(async (tx) => {
      const claimed = await tx.tripDate.updateMany({
        where: { id: departure.id, status: { notIn: ['CLOSED', 'DEPARTED'] }, seatsBooked: { lte: departure.capacity - count } },
        data: { seatsBooked: { increment: count } },
      });
      if (claimed.count === 0) {
        const fresh = await tx.tripDate.findUniqueOrThrow({ where: { id: departure.id } });
        // Closed or cancelled by the team since the page was opened.
        if (['CLOSED', 'DEPARTED'].includes(fresh.status)) throw ApiError.unprocessable('Applications for this date are closed.', 'departure_closed');
        const left = Math.max(0, fresh.capacity - fresh.seatsBooked);
        throw ApiError.conflict(left === 0 ? 'This date is full.' : `Only ${left} ${left === 1 ? 'place is' : 'places are'} left on this date.`, 'not_enough_seats');
      }
      // Checked again here, after the seat update has locked the departure row, so
      // the same person tapping Apply several times at once gets one application (repair 5, D-4).
      const twice = await tx.booking.findFirst({ where: { userId: req.auth!.id, tripDateId: departure.id, status: { in: ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'] } } });
      if (twice) throw ApiError.conflict(`You already have an application for this date (${twice.reference}).`, 'already_applied');
      const fresh = await tx.tripDate.findUniqueOrThrow({ where: { id: departure.id } });
      await tx.tripDate.update({ where: { id: departure.id }, data: { status: departureStatus(fresh.seatsBooked, fresh.capacity) } });
      return tx.booking.create({
        data: {
          reference: bookingReference(),
          tripId: departure.tripId,
          tripDateId: departure.id,
          userId: req.auth!.id,
          travellers: count,
          status: 'APPLIED',
          channel: 'APPLICATION',
          tripAmount: unit * count,
          totalAmount: unit * count,
          currency,
          priceTier: tier?.label ?? null,
          contactPhone: input.contactPhone,
          notes: input.notes ?? null,
          travellerList: {
            create: input.travellers.map((traveller) => ({
              fullName: traveller.fullName,
              phone: traveller.phone || null,
              email: traveller.email || null,
              notes: traveller.notes || null,
            })),
          },
        },
      });
    });

    await notify({
      userId: req.auth!.id,
      type: 'TRIP_UPDATE',
      title: `Application received · ${departure.trip.title}`,
      body: 'Your places are held while the Enhakkore team reviews your application. This is not yet a confirmed booking.',
      link: `/account/applications/${booking.reference}`,
    });
    await recordActivity({ userId: req.auth!.id, action: 'TRIP_JOINED', title: `Applied to join ${departure.trip.title}`, link: `/account/applications/${booking.reference}`, subjectType: 'TRIP', subjectId: departure.trip.id });
    res.status(201).json({ reference: booking.reference });
  }),
);

/** The applicant's own view of an application, with how to pay. */
communityRouter.get(
  '/applications',
  requireAuth,
  route(async (req, res) => {
    const rows = await prisma.booking.findMany({
      where: { userId: req.auth!.id, channel: 'APPLICATION' },
      include: { trip: { select: { title: true, slug: true, heroImage: true } }, departure: { select: { startDate: true, endDate: true } }, user: { select: { locale: true } }, refundDue: true },
      orderBy: { createdAt: 'desc' },
    });
    const backs = await moneyBackFor(rows);
    res.json(rows.map((row) => ({ reference: row.reference, ...forTraveller(row, backs.get(row.id), row.user.locale), outstanding: outstandingOf(row), travellers: row.travellers, totalAmount: row.totalAmount, amountPaid: row.amountPaid, currency: row.currency, trip: row.trip, departure: row.departure, createdAt: row.createdAt })));
  }),
);

communityRouter.get(
  '/applications/:reference',
  requireAuth,
  route(async (req, res) => {
    const booking = await prisma.booking.findFirst({
      where: { reference: req.params.reference, userId: req.auth!.id, channel: 'APPLICATION' },
      include: {
        trip: { select: { title: true, slug: true, heroImage: true, paymentInstructions: true, paymentOptions: true, cancellationPolicy: true, depositAmount: true, currency: true } },
        departure: { include: { conversation: { select: { id: true } } } },
        travellerList: { where: { leftAt: null }, select: { fullName: true, phone: true, email: true } },
        refundDue: true,
        user: { select: { locale: true } },
        payments: { where: { status: 'SUCCEEDED' }, select: { amount: true, currency: true, method: true, settledAt: true, providerRef: true } },
      },
    });
    if (!booking) throw ApiError.notFound('We could not find that application.');
    const methods = await prisma.paymentMethod.findMany({ where: { status: 'ENABLED' }, orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }] });
    const back = (await moneyBackFor([booking])).get(booking.id);
    res.json({
      reference: booking.reference,
      ...forTraveller(booking, back, booking.user.locale),
      outstanding: outstandingOf(booking),
      paymentSummary: paymentSummary(booking, booking.trip),
      travellers: booking.travellerList,
      priceTier: booking.priceTier,
      totalAmount: booking.totalAmount,
      amountPaid: booking.amountPaid,
      currency: booking.currency,
      createdAt: booking.createdAt,
      cancelReason: booking.cancelReason,
      trip: { ...booking.trip, paymentOptions: parseObjects(booking.trip.paymentOptions) },
      departure: { startDate: booking.departure.startDate, endDate: booking.departure.endDate },
      // The private group opens only once the booking is confirmed.
      groupId: booking.status === 'CONFIRMED' || booking.status === 'COMPLETED' ? (booking.departure.conversation?.id ?? null) : null,
      payments: booking.payments,
      paymentMethods: methods
        .filter((method) => parseList(method.scopes).includes('TRIPS'))
        .map((method) => ({ name: method.name, provider: method.provider, accountName: method.accountName, accountNumber: method.accountNumber, instructions: method.instructions, referenceFormat: method.referenceFormat })),
    });
  }),
);

/** An applicant may withdraw before the trip; the seats go back. */
communityRouter.post(
  '/applications/:reference/withdraw',
  requireAuth,
  route(async (req, res) => {
    const booking = await prisma.booking.findFirst({ where: { reference: req.params.reference, userId: req.auth!.id, channel: 'APPLICATION' }, include: { departure: true, trip: { select: { title: true } } } });
    if (!booking) throw ApiError.notFound();
    if (!['APPLIED', 'PENDING_PAYMENT'].includes(booking.status)) {
      throw ApiError.unprocessable(booking.status === 'CONFIRMED' ? 'Your booking is confirmed — contact Enhakkore on WhatsApp to cancel, under the cancellation policy.' : 'This application is already closed.');
    }
    const owed = await retryOnConflict(() => prisma.$transaction(async (tx) => {
      // Conditional on the status at the moment of writing: a confirmation
      // (or a second withdrawal) that lands first wins, and the seats are
      // given back once, by an atomic decrement rather than a stale total.
      const moved = await tx.booking.updateMany({
        where: { id: booking.id, status: { in: ['APPLIED', 'PENDING_PAYMENT'] } },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'Withdrawn by the applicant', paymentStatus: 'CANCELLED' },
      });
      if (moved.count === 0) throw new ApiError(409, 'This application changed meanwhile (it may have just been confirmed). Refresh to see it.', 'already_decided');
      // Same guarded decrement as every other release (with a recount if the counter was already too low).
      const { travellers } = await tx.booking.findUniqueOrThrow({ where: { id: booking.id }, select: { travellers: true } });
      await returnSeats(tx, booking.tripDateId, travellers);
      // Anything already verified on it is owed back from this moment.
      const due = await oweEverythingHeld(tx, booking.id, { cause: 'WITHDRAWN', reason: 'Withdrawn by the applicant', actorId: req.auth!.id });
      await tx.auditLog.create({
        data: auditRow(req, {
          action: 'status',
          entityType: 'applications',
          entityId: booking.id,
          summary: `Application ${booking.reference} withdrawn by the applicant${due ? ', with money to return' : ''}`,
          before: { status: booking.status },
          after: { status: 'CANCELLED', ...(due ? { owedBack: due.amount, currency: due.currency } : {}) },
          sensitive: due !== null,
        }),
      });
      return due;
    }));
    await tellFinanceOwed(owed, booking.reference);
    if (owed) {
      await notify({ userId: req.auth!.id, type: 'TRIP_UPDATE', title: `Application withdrawn · ${booking.trip.title}`, body: `Your place has been given up.${owedSentence(owed)}`, link: `/account/applications/${booking.reference}` }).catch(() => undefined);
    }
    res.json({ ok: true, owedBack: owed ? { amount: owed.amount, currency: owed.currency } : null });
  }),
);

/* ---------------------------- Event registration --------------------------- */

const registerSchema = z.object({
  ticketId: z.string().min(5),
  quantity: z.number().int().min(1).max(MAX_TICKETS_PER_ORDER),
  name: z.string().trim().min(2, 'Tell us your name.').max(100),
  phone,
  email: z.string().trim().toLowerCase().email().optional().or(z.literal('')),
  notes: z.string().trim().max(1000).optional(),
  /**
   * B5: the price and currency the buyer was shown for one ticket. When they differ from the ticket's price at
   * the moment of registering, nothing is held and the answer gives the new price to show. Older app versions
   * send neither and are registered at the current price, as before.
   */
  shownPrice: z.number().int().min(0).optional(),
  shownCurrency: z.string().trim().toUpperCase().length(3).optional(),
});

/**
 * Registers for an Enhakkore event. Places are held at once against both the
 * ticket's limit and the event's, so the last tickets cannot be sold twice.
 */
communityRouter.post(
  '/events/:slug/register',
  formLimiter,
  route(async (req, res) => {
    rejectBots(req);
    const input = registerSchema.parse(req.body);
    const event = await prisma.event.findFirst({ where: { slug: req.params.slug, status: 'PUBLISHED', cancelledAt: null }, include: { tickets: true } });
    if (event?.isDemo) throw ApiError.conflict(DEMO_MESSAGE);
    if (!event) throw ApiError.notFound('That event is not open for registration.');
    if (event.registrationMode !== 'ENHAKKORE') throw ApiError.unprocessable('Registration for this event is handled by its organiser.');
    if ((event.endsAt ?? event.startsAt).getTime() < Date.now()) throw ApiError.unprocessable('This event has already taken place.');
    const shown = event.tickets.find((item) => item.id === input.ticketId && item.active);
    if (!shown) throw ApiError.badRequest('Choose a ticket.');
    // One canonical phone and email, so reformatting a number is not a new person.
    const phoneKey = normalizePhone(input.phone);
    const emailKey = normalizeEmail(input.email);
    // Paid tickets need an account (audit M-13): a held paid ticket is
    // inventory, and a signed-out guest could hold a whole ticket type unpaid
    // by changing phone numbers. Free tickets stay open to guests.
    if (shown.price > 0 && !req.auth) {
      throw new ApiError(401, 'Sign in (or create a free account) to book paid tickets.', 'sign_in_required');
    }
    // Owner decision 2B: a paid ticket is a money action, so it needs a confirmed email. Free tickets stay open.
    if (shown.price > 0 && req.auth) await assertEmailConfirmed(req.auth.id);

    // A busy database is retried, with the waits the other booking paths use (trip payments, the team's
    // registrations): a failed attempt is rolled back whole and every write below is conditional, so a retry
    // after another tap committed finds that registration instead of making a second one.
    const registration = await retryOnConflict(() => prisma.$transaction(async (tx) => {
      // Lock the event row first, so registrations for one event run one at a
      // time and the event-wide capacity check below cannot be raced.
      // Read again under the lock: the team may have closed or cancelled it a moment ago.
      const still = await tx.event.updateMany({ where: { id: event.id, status: 'PUBLISHED', cancelledAt: null }, data: { updatedAt: new Date() } });
      if (still.count === 0) throw ApiError.notFound('That event is not open for registration.');
      // B5: the ticket as it is now, read under the event's lock. A price change saved a moment ago is seen here,
      // and one saved from now on waits for this registration (it locks the same row first).
      const ticket = await tx.eventTicket.findFirst({ where: { id: input.ticketId, eventId: event.id, active: true } });
      if (!ticket) throw ApiError.badRequest('Choose a ticket.');
      if ((input.shownPrice !== undefined && input.shownPrice !== ticket.price) || (input.shownCurrency !== undefined && input.shownCurrency !== ticket.currency)) {
        const now = ticket.price === 0 ? 'free' : formatMoney({ amount: ticket.price, currency: ticket.currency as Money['currency'] });
        throw new ApiError(409, `The price of “${ticket.name}” has changed: it is now ${now}. Check the total and register again.`, 'price_changed', { ticketId: ticket.id, price: ticket.price, currency: ticket.currency });
      }
      if (ticket.price > 0 && !req.auth) throw new ApiError(401, 'Sign in (or create a free account) to book paid tickets.', 'sign_in_required');
      // Repair 5 (J-8): a signed-in member who already holds a free registration for this
      // event gets that registration back, instead of a second one and a second pass.
      // Checked under the event's lock, so two taps at the same moment also give one.
      // Guests are unchanged (owner decision 7).
      if (ticket.price === 0 && req.auth) {
        const mine = await tx.eventRegistration.findFirst({
          where: { eventId: event.id, userId: req.auth.id, amountDue: 0, status: { not: 'CANCELLED' } },
          orderBy: { createdAt: 'asc' },
        });
        if (mine) return Object.assign(mine, { repeated: true as const });
      }
      // Unpaid holds older than EVENT_HOLD_MINUTES give their tickets back first,
      // so they count neither against the limits nor as someone's open hold.
      await releaseExpiredHolds(event.id, tx);
      // A paid ticket is held unpaid until the team checks the money. One
      // unpaid hold per person (account, phone or email, compared in canonical
      // form) per event, so nobody can sit on the whole event without paying.
      if (ticket.price > 0) {
        const open = await tx.eventRegistration.findMany({
          where: liveHoldWhere(event.id),
          select: { reference: true, userId: true, phone: true, email: true },
        });
        const holding = open.find(
          (row) =>
            (req.auth && row.userId === req.auth.id) ||
            normalizePhone(row.phone) === phoneKey ||
            (emailKey !== null && normalizeEmail(row.email) === emailKey),
        );
        if (holding) {
          throw ApiError.conflict(`You already have tickets waiting for payment (${holding.reference}). Pay for those, or ask us to change them.`, 'pending_hold');
        }
      }
      if (ticket.capacity !== null) {
        const claimed = await tx.eventTicket.updateMany({
          where: { id: ticket.id, sold: { lte: ticket.capacity - input.quantity } },
          data: { sold: { increment: input.quantity } },
        });
        if (claimed.count === 0) throw ApiError.conflict('Not enough of these tickets are left.', 'sold_out');
      } else {
        await tx.eventTicket.update({ where: { id: ticket.id }, data: { sold: { increment: input.quantity } } });
      }
      if (event.capacity !== null) {
        const sold = await tx.eventTicket.aggregate({ where: { eventId: event.id }, _sum: { sold: true } });
        if ((sold._sum.sold ?? 0) > event.capacity) throw ApiError.conflict('The event is full.', 'sold_out');
      }
      return tx.eventRegistration.create({
        data: {
          reference: `EVT-${shortCode(6)}`,
          eventId: event.id,
          ticketId: ticket.id,
          userId: req.auth?.id ?? null,
          name: input.name,
          phone: phoneKey,
          email: emailKey,
          quantity: input.quantity,
          amountDue: ticket.price * input.quantity,
          currency: ticket.currency,
          // A free ticket needs no payment check.
          status: ticket.price === 0 ? 'CONFIRMED' : 'PENDING_PAYMENT',
          notes: input.notes ?? null,
        },
      });
    }, { maxWait: 10_000, timeout: 20_000 }));

    // A free ticket is confirmed at once, so its group chat opens now; a paid one waits for the payment check.
    const chatId = registration.status === 'CONFIRMED' && req.auth ? await chatOpenedFor('EVENT', event.id, req.auth.id).catch(() => null) : null;
    if ('repeated' in registration) {
      // Nothing new was registered: the member's existing registration, and nothing recorded again.
      return res.json({ reference: registration.reference, status: registration.status, chatId, amountDue: registration.amountDue, currency: registration.currency, alreadyRegistered: true, holdExpiresAt: null, timezone: event.timezone, paymentInstructions: null, paymentMethods: [] });
    }
    if (req.auth) await recordActivity({ userId: req.auth.id, action: 'EVENT_REGISTERED', title: `Registered for ${event.title}`, link: `/events/${event.slug}`, subjectType: 'EVENT', subjectId: event.id });
    res.status(201).json({
      reference: registration.reference,
      status: registration.status,
      chatId,
      amountDue: registration.amountDue,
      currency: registration.currency,
      // Repair 5 (P-5): when an unpaid hold ends, from the server's own rule (null when it does not lapse).
      holdExpiresAt: holdExpiresAt(registration),
      timezone: event.timezone,
      paymentInstructions: event.paymentInstructions,
      paymentMethods: await eventPaymentMethods(),
    });
  }),
);

/* --------------------------- Activities: joining --------------------------- */

communityRouter.post(
  '/activities/:slug/join',
  requireAuth,
  socialLimiter,
  route(async (req, res) => {
    const { message } = z.object({ message: z.string().trim().max(500).optional() }).parse(req.body ?? {});
    const activity = await prisma.activity.findFirst({ where: { slug: req.params.slug, status: { in: ['PUBLISHED', 'FULL'] } } });
    if (activity?.isDemo) throw ApiError.conflict(DEMO_MESSAGE);
    if (!activity) throw ApiError.notFound('That activity is not taking requests.');
    if (activity.startsAt && !activity.recurrence && activity.scheduleType === 'ONE_TIME' && (activity.endsAt ?? activity.startsAt).getTime() < Date.now()) {
      throw ApiError.unprocessable('This activity has already happened.');
    }
    if (activity.organiserUserId === req.auth!.id) throw ApiError.badRequest('You are organising this one.');
    // Age safety: a member-hosted activity belongs to its organiser's category (single-category member
    // space); approved mixed-age activities (team-made, staff or verified organisers) stay open to all.
    await assertSpaceAdmits(await activitySpaceHost(activity), req.auth!.id, () => ApiError.notFound('That activity is not taking requests.'), { type: 'ACTIVITY', id: activity.id });
    const key = { activityId_userId: { activityId: activity.id, userId: req.auth!.id } };
    const before = await prisma.activityParticipant.findUnique({ where: key });
    const chatFor = () => addToSubjectChat({ subjectType: 'ACTIVITY', subjectId: activity.id }, activity.title, req.auth!.id, activity.chatEnabled);
    if (before?.status === 'APPROVED') return res.json({ status: 'APPROVED', joined: true, chatId: await chatFor() });

    // The organiser chose: everyone who taps Join is in at once (default), or each request is accepted first.
    if (activity.joinMode !== 'APPROVAL' && activity.status === 'PUBLISHED') {
      // An existing row keeps its status here: decideParticipant moves it to approved
      // only if it is not approved already, so repeated taps count once (repair 5, D-4).
      const row = await prisma.activityParticipant.upsert({ where: key, create: { activityId: activity.id, userId: req.auth!.id, message: message ?? null, status: 'REQUESTED' }, update: { message: message ?? null } });
      let joined = true;
      let changed = false;
      try {
        changed = (await decideParticipant(row.id, 'APPROVED')).changed;
      } catch (error) {
        // The last space went a moment ago: put them on the waitlist instead (never over an approval).
        if ((error as { code?: string }).code !== 'activity_full') throw error;
        await prisma.activityParticipant.updateMany({ where: { id: row.id, status: { not: 'APPROVED' } }, data: { status: 'WAITLIST' } });
        joined = (await prisma.activityParticipant.findUniqueOrThrow({ where: { id: row.id } })).status === 'APPROVED';
      }
      if (joined && !changed) return res.json({ status: 'APPROVED', joined: true, chatId: await chatFor() });
      if (joined) {
        if (activity.organiserUserId) await notify({ userId: activity.organiserUserId, type: 'TRIP_UPDATE', title: `New participant · ${activity.title}`, body: `${req.auth!.name} joined.`, link: '/account/hosting' });
        await recordActivity({ userId: req.auth!.id, action: 'ACTIVITY_REGISTERED', title: `Joined ${activity.title}`, link: `/activities/${activity.slug}`, subjectType: 'ACTIVITY', subjectId: activity.id });
        return res.status(201).json({ status: 'APPROVED', joined: true, chatId: await chatFor() });
      }
      return res.status(201).json({ status: 'WAITLIST', joined: false, message: 'It just filled up, so you are on the waitlist.' });
    }

    const asked = activity.status === 'FULL' ? 'WAITLIST' : 'REQUESTED';
    const row = await prisma.activityParticipant.upsert({ where: key, create: { activityId: activity.id, userId: req.auth!.id, message: message ?? null, status: asked }, update: { message: message ?? null } });
    // Never turn an approval (made a moment ago by the organiser) back into a request.
    await prisma.activityParticipant.updateMany({ where: { id: row.id, status: { not: 'APPROVED' } }, data: { status: asked } });
    const participant = await prisma.activityParticipant.findUniqueOrThrow({ where: { id: row.id } });
    if (activity.organiserUserId) {
      await notify({ userId: activity.organiserUserId, type: 'TRIP_UPDATE', title: `New request · ${activity.title}`, body: `${req.auth!.name} would like to join.`, link: '/account/hosting' });
    }
    await recordActivity({ userId: req.auth!.id, action: 'ACTIVITY_REGISTERED', title: `Asked to join ${activity.title}`, link: `/activities/${activity.slug}`, subjectType: 'ACTIVITY', subjectId: activity.id });
    res.status(201).json({ status: participant.status, joined: false });
  }),
);

communityRouter.post(
  '/activities/:slug/leave',
  requireAuth,
  route(async (req, res) => {
    const activity = await prisma.activity.findFirst({ where: { slug: req.params.slug } });
    if (!activity) throw ApiError.notFound();
    const participant = await prisma.activityParticipant.findUnique({ where: { activityId_userId: { activityId: activity.id, userId: req.auth!.id } } });
    if (!participant) throw ApiError.notFound();
    await decideParticipant(participant.id, 'CANCELLED');
    // Out of the group chat at once; what was said while they were in stays readable to them.
    await leaveSubjectChat('ACTIVITY', activity.id, req.auth!.id);
    res.json({ ok: true });
  }),
);

/** Activities this member organises, with who has asked to join. */
communityRouter.get(
  '/hosting',
  requireAuth,
  route(async (req, res) => {
    const rows = await prisma.activity.findMany({
      where: { organiserUserId: req.auth!.id },
      include: { participants: { include: { user: { select: { id: true, name: true, avatarUrl: true, city: true, country: true, dateOfBirth: true, profileFields: true } } }, orderBy: { createdAt: 'asc' } } },
      orderBy: { startsAt: 'desc' },
    });
    // Age safety: in a single-category activity the organiser sees only their own category; in an
    // approved mixed-age one everyone they are responsible for. The city follows the member's choice.
    const filters = new Map(await Promise.all(rows.map(async (row) => [row.id, await rosterFilter(req.auth!.id, await activityIsMixedAge(row))] as const)));
    const checkedIn = await prisma.pass.groupBy({ by: ['listingId'], where: { listingType: 'ACTIVITY', listingId: { in: rows.map((row) => row.id) }, status: 'CHECKED_IN' }, _count: { _all: true } });
    const attendance = new Map(checkedIn.map((row) => [row.listingId, row._count._all]));
    res.json(
      rows.map((row) => ({
        id: row.id, slug: row.slug, title: row.title, status: row.status, startsAt: row.startsAt, timezone: row.timezone, capacity: row.capacity, spotsTaken: row.spotsTaken,
        verification: row.verification, chatEnabled: row.chatEnabled, checkedIn: attendance.get(row.id) ?? 0,
        // The team's note is shown to the organiser when it asks for changes.
        reviewNotes: row.status === 'CHANGES_REQUESTED' || row.status === 'REJECTED' ? row.reviewNotes : null,
        participants: row.participants
          .filter((p) => filters.get(row.id)!(p.user))
          .map((p) => ({ ...p, user: { id: p.user.id, name: p.user.name, avatarUrl: p.user.avatarUrl, city: locationShown(p.user) ? p.user.city : null } })),
      })),
    );
  }),
);

communityRouter.post(
  '/hosting/participants/:id',
  requireAuth,
  route(async (req, res) => {
    const { status } = z.object({ status: z.enum(['APPROVED', 'DECLINED', 'WAITLIST']) }).parse(req.body);
    const participant = await prisma.activityParticipant.findUnique({ where: { id: req.params.id }, include: { activity: true } });
    if (!participant || participant.activity.organiserUserId !== req.auth!.id) throw ApiError.notFound();
    if (status === 'APPROVED' && !(await spaceAdmits(await activitySpaceHost(participant.activity), participant.userId, { type: 'ACTIVITY', id: participant.activity.id }))) throw ApiError.notFound();
    const result = await decideParticipant(participant.id, status);
    if (status === 'APPROVED') await chatOpenedFor('ACTIVITY', participant.activityId, participant.userId).catch(() => null);
    else await leaveSubjectChat('ACTIVITY', participant.activityId, participant.userId);
    if (result.changed) await notify({
      userId: participant.userId,
      type: 'TRIP_UPDATE',
      title: participant.activity.title,
      body: status === 'APPROVED' ? 'The organiser approved your request.' : status === 'WAITLIST' ? 'You are on the waitlist.' : 'Your request was not accepted this time.',
      link: `/activities/${participant.activity.slug}`,
    });
    res.json(result.participant);
  }),
);

/** The organiser messages everyone approved, as an in-app notification. */
communityRouter.post(
  '/hosting/:activityId/update',
  requireAuth,
  socialLimiter,
  route(async (req, res) => {
    const { message } = z.object({ message: z.string().trim().min(3).max(600) }).parse(req.body);
    const activity = await prisma.activity.findUnique({ where: { id: req.params.activityId }, include: { participants: { where: { status: 'APPROVED' } } } });
    if (!activity || activity.organiserUserId !== req.auth!.id) throw ApiError.notFound();
    await prisma.notification.createMany({
      data: activity.participants.map((participant) => ({ userId: participant.userId, type: 'ANNOUNCEMENT', title: `Update · ${activity.title}`, body: message, link: `/activities/${activity.slug}` })),
    });
    res.json({ sent: activity.participants.length });
  }),
);

/* ---------------------------------- Connect -------------------------------- */

/** Blocks either way hide two people from each other completely. */
async function blockedIds(userId: string): Promise<string[]> {
  const rows = await prisma.block.findMany({ where: { OR: [{ blockerId: userId }, { blockedId: userId }] } });
  return rows.map((row) => (row.blockerId === userId ? row.blockedId : row.blockerId));
}

/** A member as other members see them: no email, no phone, no address, no location. */
type CardUser = { id: string; name: string; username?: string | null; avatarUrl: string | null; coverImage?: string | null; country: string | null; city: string | null; headline: string | null; bio?: string | null; interests: string; activityPrefs: string; profileFields?: string | null; createdAt: Date };

/** Field visibility a member chose. Default: shown to members. */
export function fieldVisibility(user: { profileFields?: string | null }): Record<string, string> {
  try {
    const parsed = JSON.parse(user.profileFields || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * A member's profile card. `audience` is who is looking: MEMBERS (signed in)
 * or PUBLIC (anyone). Fields the member set to Private are never included,
 * and no phone number or email ever is.
 */
export function memberCard(user: CardUser, audience: 'MEMBERS' | 'PUBLIC' | 'SELF' = 'MEMBERS') {
  const vis = fieldVisibility(user);
  const show = (field: string) => {
    if (audience === 'SELF') return true;
    const level = vis[field] ?? 'MEMBERS';
    return level === 'PUBLIC' || (level === 'MEMBERS' && audience === 'MEMBERS');
  };
  return {
    id: user.id,
    // Usernames are the public handle; the full name is shown to signed-in members only.
    name: audience === 'PUBLIC' ? (user.username ? `@${user.username}` : user.name.split(' ')[0]) : user.name,
    username: user.username ?? null,
    avatarUrl: user.avatarUrl,
    coverImage: user.coverImage ?? null,
    country: show('location') ? user.country : null,
    city: show('location') ? user.city : null,
    headline: user.headline,
    bio: show('bio') ? (user.bio ?? null) : null,
    interests: show('interests') ? parseList(user.interests) : [],
    activityPrefs: show('interests') ? parseList(user.activityPrefs) : [],
    memberSince: user.createdAt,
    visibility: { communities: show('communities'), activities: show('activities') },
  };
}

const MEMBER_FIELDS = { id: true, name: true, username: true, coverImage: true, profileFields: true, avatarUrl: true, country: true, city: true, headline: true, bio: true, interests: true, activityPrefs: true, createdAt: true } as const;

/**
 * Age safety for profiles opened directly (by id or username), following the
 * age policy (docs/nearby/AGE_SAFETY_POLICY.md):
 *  - an under-16's profile only to the member themselves or another under-16;
 *  - an under-16 viewer only sees other under-16s' profiles;
 *  - a profile without a valid date of birth is excluded from discovery, so it
 *    is only returned to the member themselves and to the team.
 * Everyone else gets the same 404 as for a profile that does not exist.
 */
communityRouter.get(
  '/members',
  requireAuth,
  route(async (req, res) => {
    // Age safety: a valid date of birth is needed to search for people (403 dob_required otherwise).
    const group = await discoveryGroupOf(req.auth!.id);
    const hidden = await blockedIds(req.auth!.id);
    const and: Record<string, unknown>[] = [
      { status: 'ACTIVE', isDemo: false, role: { in: ['TRAVELER', 'ORGANIZER', 'STAFF', 'ADMIN'] } },
      { profileVisibility: { not: 'HIDDEN' } },
      { id: { notIn: [req.auth!.id, ...hidden, ...(await ownersHiddenFrom(req.auth))] } },
      // Age safety: only the viewer's own category, never members without a valid date of birth.
      discoverableWhere(group),
    ];
    const country = typeof req.query.country === 'string' && req.query.country ? req.query.country : null;
    if (country) and.push({ country: textContains(country) });
    const city = typeof req.query.city === 'string' && req.query.city ? req.query.city : null;
    if (city) and.push({ city: textContains(city) });
    const interest = typeof req.query.interest === 'string' && req.query.interest ? req.query.interest : null;
    if (interest) and.push({ OR: [{ interests: textContains(interest) }, { activityPrefs: textContains(interest) }] });
    const q = typeof req.query.q === 'string' && req.query.q.trim() ? req.query.q.trim() : null;
    if (q) and.push({ OR: [{ name: textContains(q) }, { username: textContains(q.replace(/^@/, '').toLowerCase()) }, { headline: textContains(q) }] });
    // A city or country filter never matches members who made their location private (M-9):
    // otherwise the filter itself would reveal where they are.
    const placeFilter = !!(country || city);
    const found = await prisma.user.findMany({ where: { AND: and }, select: MEMBER_FIELDS, orderBy: { lastLoginAt: 'desc' }, take: placeFilter ? 200 : 60 });
    const rows = placeFilter ? found.filter((row) => (fieldVisibility(row).location ?? 'MEMBERS') !== 'PRIVATE').slice(0, 60) : found;
    const connections = await prisma.connection.findMany({
      where: { OR: [{ requesterId: req.auth!.id }, { addresseeId: req.auth!.id }] },
    });
    res.json(
      rows.map((row) => {
        const link = connections.find((item) => item.requesterId === row.id || item.addresseeId === row.id);
        return {
          ...memberCard(row),
          connection: link ? { id: link.id, status: link.status, incoming: link.addresseeId === req.auth!.id } : null,
        };
      }),
    );
  }),
);

communityRouter.get(
  '/members/:id',
  requireAuth,
  route(async (req, res) => {
    const hidden = await blockedIds(req.auth!.id);
    if (hidden.includes(req.params.id)) throw ApiError.notFound('That member is not available.');
    const user = await prisma.user.findFirst({
      where: { id: req.params.id, status: 'ACTIVE', isDemo: false, OR: [{ profileVisibility: { not: 'HIDDEN' } }, { id: req.auth!.id }] },
      select: { ...MEMBER_FIELDS, dateOfBirth: true },
    });
    if (!user || !(await mayViewProfile(req.auth, user)) || (await ownerHiddenFrom(req.auth, user.id))) throw ApiError.notFound('That member is not available.');
    const link = await prisma.connection.findFirst({
      where: { OR: [{ requesterId: req.auth!.id, addresseeId: user.id }, { requesterId: user.id, addresseeId: req.auth!.id }] },
    });
    const isSelf = user.id === req.auth!.id;
    // An activity whose organiser turned "Show who is going" off is not named on its participants' profiles,
    // a private activity is named only to the people in it (services/participantPrivacy.ts), and an invisible website owner's communities are not listed: each would say what its own page does not.
    const ownerHidden = !isSelf && (await hiddenOwnerIds()).has(user.id);
    const [going, communities, published] = await Promise.all([
      prisma.activityParticipant.findMany({
        where: { userId: user.id, status: 'APPROVED', activity: { status: { in: ['PUBLISHED', 'FULL'] }, ...(isSelf ? {} : { attendeesVisible: true, AND: [namedActivityWhere(req.auth)] }) } },
        select: { activity: { select: { title: true, slug: true } } },
        take: 6,
      }),
      prisma.communityMember.findMany({ where: { userId: user.id, status: 'ACTIVE', community: { status: 'PUBLISHED' } }, select: { community: { select: { name: true, slug: true } } }, take: 20 }),
      prisma.activity.findMany({ where: { organiserUserId: user.id, visibility: 'PUBLIC', status: { in: ['PUBLISHED', 'FULL', 'COMPLETED'] } }, select: { title: true, slug: true }, take: 12 }),
    ]);
    const card = memberCard(user, user.id === req.auth!.id ? 'SELF' : 'MEMBERS');
    res.json({
      ...card,
      connection: link ? { id: link.id, status: link.status, incoming: link.addresseeId === req.auth!.id } : null,
      activities: card.visibility.activities ? going.map((row) => row.activity) : [],
      communities: card.visibility.communities && !ownerHidden ? communities.map((row) => row.community) : [],
      published: published,
      // Approved by the team as an organiser (per category), or has had an activity published.
      approvedOrganiser: published.length > 0 || (await prisma.organiserApplication.count({ where: { userId: user.id, status: 'APPROVED' } })) > 0,
    });
  }),
);

communityRouter.get(
  '/connections',
  requireAuth,
  route(async (req, res) => {
    const rows = await prisma.connection.findMany({
      where: { OR: [{ requesterId: req.auth!.id }, { addresseeId: req.auth!.id }], status: { in: ['PENDING', 'ACCEPTED'] } },
      include: { requester: { select: MEMBER_FIELDS }, addressee: { select: MEMBER_FIELDS } },
      orderBy: { createdAt: 'desc' },
    });
    const view = (row: (typeof rows)[number]) => {
      const other = row.requesterId === req.auth!.id ? row.addressee : row.requester;
      return { id: row.id, status: row.status, incoming: row.addresseeId === req.auth!.id, member: memberCard(other), createdAt: row.createdAt };
    };
    res.json({
      incoming: rows.filter((row) => row.status === 'PENDING' && row.addresseeId === req.auth!.id).map(view),
      outgoing: rows.filter((row) => row.status === 'PENDING' && row.requesterId === req.auth!.id).map(view),
      connected: rows.filter((row) => row.status === 'ACCEPTED').map(view),
    });
  }),
);

communityRouter.post(
  '/connections',
  requireAuth,
  socialLimiter,
  route(async (req, res) => {
    const { userId } = z.object({ userId: z.string().min(5) }).parse(req.body);
    if (userId === req.auth!.id) throw ApiError.badRequest('That is you.');
    if ((await blockedIds(req.auth!.id)).includes(userId)) throw ApiError.notFound('That member is not available.');
    const target = await prisma.user.findFirst({ where: { id: userId, status: 'ACTIVE', profileVisibility: { not: 'HIDDEN' } } });
    if (!target) throw ApiError.notFound('That member is not available.');
    const reverse = await prisma.connection.findUnique({ where: { requesterId_addresseeId: { requesterId: userId, addresseeId: req.auth!.id } } });
    // An invisible website owner cannot be asked to connect; a request they sent can still be answered.
    if (!reverse && (await ownerHiddenFrom(req.auth, userId))) throw ApiError.notFound('That member is not available.');
    if (reverse && reverse.status === 'ACCEPTED') return res.json({ id: reverse.id, status: reverse.status });
    await assertCanConnect(req.auth!.id, userId);
    if (reverse && reverse.status === 'PENDING') {
      // They already asked us: accepting is the natural reading.
      const accepted = await prisma.connection.update({ where: { id: reverse.id }, data: { status: 'ACCEPTED', respondedAt: new Date() } });
      return res.json({ id: accepted.id, status: accepted.status });
    }
    const connection = await prisma.connection.upsert({
      where: { requesterId_addresseeId: { requesterId: req.auth!.id, addresseeId: userId } },
      create: { requesterId: req.auth!.id, addresseeId: userId },
      // A declined request is not re-sent automatically; it stays declined.
      update: {},
    });
    if (connection.status === 'PENDING') {
      await notify({ userId, type: 'ANNOUNCEMENT', title: 'New connection request', body: `${req.auth!.name} would like to connect on Enhakkore.`, link: '/connect/requests' });
    }
    res.status(201).json({ id: connection.id, status: connection.status });
  }),
);

communityRouter.post(
  '/connections/:id/respond',
  requireAuth,
  route(async (req, res) => {
    const { accept } = z.object({ accept: z.boolean() }).parse(req.body);
    const connection = await prisma.connection.findUnique({ where: { id: req.params.id } });
    if (!connection || connection.addresseeId !== req.auth!.id || connection.status !== 'PENDING') throw ApiError.notFound();
    if (accept) await assertCanConnect(req.auth!.id, connection.requesterId, 'forbidden');
    const updated = await prisma.connection.update({ where: { id: connection.id }, data: { status: accept ? 'ACCEPTED' : 'DECLINED', respondedAt: new Date() } });
    if (accept) await notify({ userId: connection.requesterId, type: 'ANNOUNCEMENT', title: 'Connection accepted', body: `${req.auth!.name} accepted your request.`, link: `/connect/members/${req.auth!.id}` });
    res.json({ id: updated.id, status: updated.status });
  }),
);

communityRouter.delete(
  '/connections/:id',
  requireAuth,
  route(async (req, res) => {
    const connection = await prisma.connection.findUnique({ where: { id: req.params.id } });
    if (!connection || (connection.requesterId !== req.auth!.id && connection.addresseeId !== req.auth!.id)) throw ApiError.notFound();
    await prisma.connection.delete({ where: { id: connection.id } });
    res.json({ ok: true });
  }),
);

communityRouter.get(
  '/blocks',
  requireAuth,
  route(async (req, res) => {
    const rows = await prisma.block.findMany({ where: { blockerId: req.auth!.id }, include: { blocked: { select: { id: true, name: true, dateOfBirth: true } } } });
    // Blocked from a chat, an invisible website owner keeps the name they had there.
    const hiddenOwners = await ownersHiddenFrom(req.auth);
    // Any account id can be blocked (a photo's address holds its uploader's), so the list must not turn
    // an id into a name: a member of the other age category is "Member", as in chats.
    const viewer = await viewerGroup(req.auth!.id);
    const staff = can(req, 'members.view');
    const nameOf = ({ blocked: b }: (typeof rows)[number]) =>
      staff ? b.name : hiddenOwners.includes(b.id) ? OWNER_ALIAS.name : appearsTo(viewer, b.dateOfBirth) ? b.name : 'Member';
    res.json(rows.map((row) => ({ userId: row.blockedId, name: nameOf(row), createdAt: row.createdAt })));
  }),
);

communityRouter.post(
  '/blocks',
  requireAuth,
  route(async (req, res) => {
    const { userId } = z.object({ userId: z.string().min(5) }).parse(req.body);
    if (userId === req.auth!.id) throw ApiError.badRequest('That is you.');
    await prisma.block.upsert({ where: { blockerId_blockedId: { blockerId: req.auth!.id, blockedId: userId } }, create: { blockerId: req.auth!.id, blockedId: userId }, update: {} });
    // A block ends any connection between the two.
    await prisma.connection.deleteMany({ where: { OR: [{ requesterId: req.auth!.id, addresseeId: userId }, { requesterId: userId, addresseeId: req.auth!.id }] } });
    res.status(201).json({ ok: true });
  }),
);

communityRouter.delete(
  '/blocks/:userId',
  requireAuth,
  route(async (req, res) => {
    await prisma.block.deleteMany({ where: { blockerId: req.auth!.id, blockedId: req.params.userId } });
    res.json({ ok: true });
  }),
);

communityRouter.post(
  '/reports',
  requireAuth,
  formLimiter,
  route(async (req, res) => {
    const input = z
      .object({
        targetType: z.enum(['USER', 'ACTIVITY', 'PLACE', 'EVENT', 'STORY', 'REVIEW', 'COMMUNITY', 'MESSAGE', 'TRIP', 'RECAP', 'RECAP_COMMENT']),
        targetId: z.string().min(3).max(60),
        reason: z.string().trim().min(3, 'Choose a reason.').max(120),
        details: z.string().trim().max(2000).optional(),
        // A recap of a private activity opens with that activity's address; it is checked, never stored.
        activity: z.string().max(80).optional(),
      })
      .parse(req.body);
    const { activity, ...fields } = input;
    // The item must exist; a chat message must be in a chat the reporter is in, and a sealed copy is kept (A-9).
    // A recap or recap comment must be one the reporter can see (A-10, S-2).
    const target =
      fields.targetType === 'RECAP' || fields.targetType === 'RECAP_COMMENT'
        ? { ...(await recapReportTarget(req, fields.targetType, fields.targetId, activity)), evidence: null }
        : await reportTargetOf(req.auth!.id, fields.targetType, fields.targetId);
    const details = target.evidence ? detailsWithEvidence(input.details ?? '', target.evidence) : input.details;
    const { report, duplicate } = await fileReport({ ...fields, details, reporterId: req.auth!.id });
    if (duplicate) return void res.json({ ok: true, alreadyReported: true, message: ALREADY_REPORTED });
    void alertNewReport(report, { subjectUserId: target.subjectUserId });
    res.status(201).json({ ok: true, message: 'Thank you. The community team will look into it.' });
  }),
);

/* -------------------------- Wishlist, polls, stories ------------------------ */

const SAVE_TYPES = ['TRIP', 'PLACE', 'EXPERIENCE', 'EVENT', 'ACTIVITY', 'COUNTRY', 'CITY', 'COMMUNITY'] as const;

communityRouter.get(
  '/saved',
  requireAuth,
  route(async (req, res) => {
    const rows = await prisma.savedItem.findMany({ where: { userId: req.auth!.id }, orderBy: { createdAt: 'desc' } });
    const ids = (type: string) => rows.filter((row) => row.itemType === type).map((row) => row.itemId);
    const [trips, places, experiences, events, activities, countries, cities, communities] = await Promise.all([
      prisma.trip.findMany({ where: { id: { in: ids('TRIP') } }, select: { id: true, title: true, slug: true, heroImage: true } }),
      prisma.place.findMany({ where: { id: { in: ids('PLACE') }, status: 'PUBLISHED' }, select: { id: true, name: true, slug: true, coverImage: true, googlePhotoCount: true } }),
      prisma.experience.findMany({ where: { id: { in: ids('EXPERIENCE') }, status: 'PUBLISHED' }, select: { id: true, title: true, slug: true, coverImage: true } }),
      prisma.event.findMany({ where: { id: { in: ids('EVENT') } }, select: { id: true, title: true, slug: true, poster: true, startsAt: true } }),
      prisma.activity.findMany({ where: { id: { in: ids('ACTIVITY') } }, select: { id: true, title: true, slug: true, coverImage: true, startsAt: true } }),
      prisma.country.findMany({ where: { id: { in: ids('COUNTRY') } }, select: { id: true, name: true, slug: true, heroImage: true } }),
      prisma.city.findMany({ where: { id: { in: ids('CITY') } }, select: { id: true, name: true, slug: true, heroImage: true, country: { select: { slug: true, name: true } } } }),
      prisma.community.findMany({ where: { id: { in: ids('COMMUNITY') } }, select: { id: true, name: true, slug: true, coverImage: true, parent: { select: { coverImage: true } } } }),
    ]);
    const listOf = new Map(rows.map((row) => [`${row.itemType}:${row.itemId}`, row.wishlistId]));
    const withList = <T extends { itemType: string; itemId: string }>(item: T) => ({ ...item, wishlistId: listOf.get(`${item.itemType}:${item.itemId}`) ?? null });
    res.json([
      ...trips.map((row) => ({ itemType: 'TRIP', itemId: row.id, title: row.title, href: `/travel/${row.slug}`, image: row.heroImage })),
      ...places.map((row) => ({ itemType: 'PLACE', itemId: row.id, title: row.name, href: `/experiences/places/${row.slug}`, image: row.coverImage ?? (row.googlePhotoCount > 0 ? `${env.apiUrl}/api/public/places/${row.slug}/photo/0?w=600` : null) })),
      ...experiences.map((row) => ({ itemType: 'EXPERIENCE', itemId: row.id, title: row.title, href: `/experiences/${row.slug}`, image: row.coverImage })),
      ...events.map((row) => ({ itemType: 'EVENT', itemId: row.id, title: row.title, href: `/events/${row.slug}`, image: row.poster })),
      ...activities.map((row) => ({ itemType: 'ACTIVITY', itemId: row.id, title: row.title, href: `/activities/${row.slug}`, image: row.coverImage })),
      ...countries.map((row) => ({ itemType: 'COUNTRY', itemId: row.id, title: row.name, href: `/destinations/${row.slug}`, image: row.heroImage })),
      ...cities.map((row) => ({ itemType: 'CITY', itemId: row.id, title: `${row.name}, ${row.country.name}`, href: `/destinations/${row.country.slug}/${row.slug}`, image: row.heroImage })),
      ...communities.map((row) => ({ itemType: 'COMMUNITY', itemId: row.id, title: row.name, href: `/experiences/communities/${row.slug}`, image: row.coverImage ?? row.parent?.coverImage ?? null })),
    ].map(withList));
  }),
);

communityRouter.post(
  '/saved',
  requireAuth,
  socialLimiter,
  route(async (req, res) => {
    const { wishlistId, ...input } = z.object({ itemType: z.enum(SAVE_TYPES), itemId: z.string().min(5).max(60), wishlistId: z.string().min(5).max(40).optional() }).parse(req.body);
    const list = wishlistId ? await prisma.wishlist.findFirst({ where: { id: wishlistId, userId: req.auth!.id } }) : null;
    if (wishlistId && !list) throw ApiError.notFound('That wishlist was not found.');
    const existing = await prisma.savedItem.findUnique({ where: { userId_itemType_itemId: { userId: req.auth!.id, ...input } } });
    if (existing) {
      // Saved already: a named list moves it there ("Change"); otherwise the heart removes it.
      if (list && existing.wishlistId !== list.id) {
        await prisma.savedItem.update({ where: { id: existing.id }, data: { wishlistId: list.id } });
        await prisma.wishlist.update({ where: { id: list.id }, data: { updatedAt: new Date() } });
        return res.json({ saved: true, wishlist: { id: list.id, name: list.name } });
      }
      if (list) return res.json({ saved: true, wishlist: { id: list.id, name: list.name } });
      await prisma.savedItem.delete({ where: { id: existing.id } });
      return res.json({ saved: false });
    }
    if (await prisma.savedItem.count({ where: { userId: req.auth!.id } }) >= 500) throw ApiError.unprocessable('Your wishlist is full.');
    // No list named: the one used most recently.
    const target = list ?? (await prisma.wishlist.findFirst({ where: { userId: req.auth!.id }, orderBy: { updatedAt: 'desc' } }));
    await prisma.savedItem.create({ data: { userId: req.auth!.id, ...input, wishlistId: target?.id ?? null } });
    if (target) await prisma.wishlist.update({ where: { id: target.id }, data: { updatedAt: new Date() } });
    await recordActivity({ userId: req.auth!.id, action: 'SAVED', title: `Saved a ${input.itemType.toLowerCase()} to your wishlist`, link: '/account/saved', subjectType: input.itemType, subjectId: input.itemId });
    res.status(201).json({ saved: true, wishlist: target ? { id: target.id, name: target.name } : null });
  }),
);

/** The member's wishlists, newest activity first, each with its cover picture and count. */
communityRouter.get(
  '/wishlists',
  requireAuth,
  route(async (req, res) => {
    const lists = await prisma.wishlist.findMany({ where: { userId: req.auth!.id }, orderBy: { updatedAt: 'desc' }, include: { items: { orderBy: { createdAt: 'desc' }, take: 1 }, _count: { select: { items: true } } } });
    const placeIds = lists.flatMap((l) => l.items.filter((i) => i.itemType === 'PLACE').map((i) => i.itemId));
    const places = new Map((await prisma.place.findMany({ where: { id: { in: placeIds } }, select: { id: true, slug: true, coverImage: true, googlePhotoCount: true } })).map((p) => [p.id, p]));
    const cover = (item?: { itemType: string; itemId: string }) => {
      const p = item?.itemType === 'PLACE' ? places.get(item.itemId) : null;
      return p ? p.coverImage ?? (p.googlePhotoCount > 0 ? `${env.apiUrl}/api/public/places/${p.slug}/photo/0?w=600` : null) : null;
    };
    res.json({ items: lists.map((l) => ({ id: l.id, name: l.name, count: l._count.items, cover: cover(l.items[0]), updatedAt: l.updatedAt })) });
  }),
);

communityRouter.post(
  '/wishlists',
  requireAuth,
  socialLimiter,
  route(async (req, res) => {
    const { name, itemType, itemId } = z.object({ name: z.string().trim().min(1, 'Give your wishlist a name.').max(50), itemType: z.enum(SAVE_TYPES).optional(), itemId: z.string().min(5).max(60).optional() }).parse(req.body);
    if ((await prisma.wishlist.count({ where: { userId: req.auth!.id } })) >= 50) throw ApiError.unprocessable('You have 50 wishlists already.');
    const list = await prisma.wishlist.create({ data: { userId: req.auth!.id, name } });
    // Created from a heart: the place goes straight into the new list.
    if (itemType && itemId) {
      await prisma.savedItem.upsert({ where: { userId_itemType_itemId: { userId: req.auth!.id, itemType, itemId } }, create: { userId: req.auth!.id, itemType, itemId, wishlistId: list.id }, update: { wishlistId: list.id } });
    }
    res.status(201).json({ wishlist: { id: list.id, name: list.name }, saved: !!(itemType && itemId) });
  }),
);

communityRouter.patch(
  '/wishlists/:id',
  requireAuth,
  route(async (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(50) }).parse(req.body);
    const updated = await prisma.wishlist.updateMany({ where: { id: req.params.id, userId: req.auth!.id }, data: { name } });
    if (!updated.count) throw ApiError.notFound();
    res.json({ ok: true });
  }),
);

/** Deleting a wishlist removes the places saved in it. */
communityRouter.delete(
  '/wishlists/:id',
  requireAuth,
  route(async (req, res) => {
    const list = await prisma.wishlist.findFirst({ where: { id: req.params.id, userId: req.auth!.id } });
    if (!list) throw ApiError.notFound();
    await prisma.$transaction([prisma.savedItem.deleteMany({ where: { wishlistId: list.id } }), prisma.wishlist.delete({ where: { id: list.id } })]);
    res.json({ ok: true });
  }),
);

communityRouter.get(
  '/saved/ids',
  requireAuth,
  route(async (req, res) => {
    const rows = await prisma.savedItem.findMany({ where: { userId: req.auth!.id }, select: { itemType: true, itemId: true } });
    res.json(rows.map((row) => `${row.itemType}:${row.itemId}`));
  }),
);

communityRouter.post(
  '/polls/:id/vote',
  requireAuth,
  socialLimiter,
  route(async (req, res) => {
    const { optionIndex } = z.object({ optionIndex: z.number().int().min(0).max(50) }).parse(req.body);
    const poll = await prisma.poll.findFirst({ where: { id: req.params.id, status: 'OPEN' } });
    if (!poll || (poll.closesAt && poll.closesAt.getTime() < Date.now())) throw ApiError.unprocessable('This poll is closed.');
    if (optionIndex >= parseList(poll.options).length) throw ApiError.badRequest('Choose one of the options.');
    await prisma.pollVote.upsert({
      where: { pollId_userId: { pollId: poll.id, userId: req.auth!.id } },
      create: { pollId: poll.id, userId: req.auth!.id, optionIndex },
      update: { optionIndex },
    });
    res.json({ ok: true });
  }),
);

communityRouter.post(
  '/stories',
  requireAuth,
  formLimiter,
  route(async (req, res) => {
    const input = z
      .object({
        title: z.string().trim().min(4, 'Give it a title.').max(160),
        body: z.string().trim().min(40, 'Tell us a little more (40 characters at least).').max(10000),
        coverImage: z.string().url().optional().or(z.literal('')),
        countryCode: z.string().length(2).optional().or(z.literal('')),
        cityName: z.string().trim().max(80).optional(),
      })
      .parse(req.body);
    const country = input.countryCode ? await prisma.country.findUnique({ where: { code: input.countryCode.toUpperCase() } }) : null;
    const city = country && input.cityName ? await prisma.city.findFirst({ where: { countryId: country.id, slug: slugify(input.cityName) } }) : null;
    const base = slugify(input.title) || 'story';
    const slug = `${base}-${shortCode(4).toLowerCase()}`;
    await prisma.story.create({
      data: {
        slug,
        title: input.title,
        body: input.body,
        excerpt: shortenText(input.body, 220),
        authorName: req.auth!.name,
        userId: req.auth!.id,
        coverImage: input.coverImage || null,
        countryId: country?.id ?? null,
        cityId: city?.id ?? null,
        source: 'COMMUNITY',
        status: 'PENDING_REVIEW',
      },
    });
    res.status(201).json({ ok: true, message: 'Thank you — your story will appear once the team has reviewed it.' });
  }),
);

communityRouter.post(
  '/places/:slug/reviews',
  requireAuth,
  formLimiter,
  route(async (req, res) => {
    const input = z.object({ rating: z.number().int().min(1).max(5), body: z.string().trim().min(20, 'A few more words, please.').max(3000) }).parse(req.body);
    const place = await prisma.place.findFirst({ where: { slug: req.params.slug, status: 'PUBLISHED' } });
    if (!place) throw ApiError.notFound();
    await prisma.placeReview.upsert({
      where: { placeId_userId: { placeId: place.id, userId: req.auth!.id } },
      create: { placeId: place.id, userId: req.auth!.id, ...input },
      update: { ...input, status: 'PENDING' },
    });
    res.status(201).json({ ok: true, message: 'Thank you — reviews appear once they have been checked.' });
  }),
);

/* ---------------------------------- Invites -------------------------------- */

const inviteSchema = z.object({
  subjectType: z.enum(['ACTIVITY', 'EVENT', 'COMMUNITY', 'TRIP', 'TOURNAMENT']),
  subjectId: z.string().min(5).max(60),
  usernames: z.array(z.string().trim().toLowerCase().max(21)).min(1).max(20),
});

/**
 * Invites existing members by username. An invitation is only a notification
 * with a link: it does not register anyone or hold a place. Blocked members
 * and people who switched invitations off are skipped silently.
 */
communityRouter.post(
  '/invites',
  requireAuth,
  socialLimiter,
  route(async (req, res) => {
    const input = inviteSchema.parse(req.body);
    const target = await inviteTarget(input.subjectType, input.subjectId);
    if (!target) throw ApiError.notFound('That listing is not available.');
    const usernames = [...new Set(input.usernames.map((u) => u.replace(/^@/, '')))];
    const users = await prisma.user.findMany({ where: { username: { in: usernames }, status: 'ACTIVE' }, select: { id: true, username: true, dateOfBirth: true } });
    const blocks = await prisma.block.findMany({ where: { OR: [{ blockerId: req.auth!.id }, { blockedId: req.auth!.id }] }, select: { blockerId: true, blockedId: true } });
    const avoid = new Set(blocks.flatMap((b) => [b.blockerId, b.blockedId]));
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id }, select: { username: true, name: true, dateOfBirth: true } });
    const from = me.username ? `@${me.username}` : me.name.split(' ')[0];
    // Age safety: a personal invitation names the sender, so it only reaches the same age category
    // (skipped silently, like members who switched invitations off).
    const mine = ageGroup(me.dateOfBirth);
    const hiddenOwners = await ownersHiddenFrom(req.auth);
    const recipients = users.filter((u) => u.id !== req.auth!.id && !avoid.has(u.id) && !hiddenOwners.includes(u.id) && canPrivatelyInteract(mine, ageGroup(u.dateOfBirth)));
    for (const user of recipients) {
      await notify({ userId: user.id, type: 'INVITATION', title: `${from} invited you`, body: `${target.title} — open it to see the details and register if you would like to go.`, link: target.href });
    }
    // A username the sender may not reach (other age category, a block, or the invisible website owner) is reported exactly like
    // one that does not exist, so the reply never reveals someone's age category.
    const found = new Set(recipients.map((u) => u.username));
    if (users.some((u) => u.id === req.auth!.id) && me.username) found.add(me.username);
    res.json({ sent: recipients.length, notFound: usernames.filter((u) => !found.has(u)) });
  }),
);

async function inviteTarget(type: string, id: string): Promise<{ title: string; href: string } | null> {
  if (type === 'ACTIVITY') {
    const row = await prisma.activity.findFirst({ where: { id, status: { in: ['PUBLISHED', 'FULL'] } }, select: { title: true, slug: true } });
    return row && { title: row.title, href: `/activities/${row.slug}` };
  }
  if (type === 'EVENT') {
    const row = await prisma.event.findFirst({ where: { id, status: 'PUBLISHED' }, select: { title: true, slug: true } });
    return row && { title: row.title, href: `/events/${row.slug}` };
  }
  if (type === 'COMMUNITY') {
    const row = await prisma.community.findFirst({ where: { id, status: 'PUBLISHED' }, select: { name: true, slug: true } });
    return row && { title: row.name, href: `/experiences/communities/${row.slug}` };
  }
  if (type === 'TRIP') {
    const row = await prisma.trip.findFirst({ where: { id, status: 'PUBLISHED' }, select: { title: true, slug: true } });
    return row && { title: row.title, href: `/travel/${row.slug}` };
  }
  const row = await prisma.tournament.findFirst({ where: { id, status: { not: 'DRAFT' } }, select: { title: true, slug: true } });
  return row && { title: row.title, href: `/experiences/gaming/${row.slug}` };
}

/** Username lookup for the invite picker: handle and first name only. */
communityRouter.get(
  '/usernames',
  requireAuth,
  route(async (req, res) => {
    const q = String(req.query.q ?? '').trim().replace(/^@/, '').toLowerCase();
    if (q.length < 2) return res.json({ items: [] });
    // Age safety: the username picker is a people search too — own category only.
    const group = await discoveryGroupOf(req.auth!.id);
    const hidden = await blockedIds(req.auth!.id);
    const rows = await prisma.user.findMany({
      where: { AND: [discoverableWhere(group)], username: { startsWith: q }, status: 'ACTIVE', isDemo: false, profileVisibility: { not: 'HIDDEN' }, id: { notIn: [req.auth!.id, ...hidden, ...(await ownersHiddenFrom(req.auth))] } },
      select: { username: true, name: true, avatarUrl: true },
      take: 8,
      orderBy: { username: 'asc' },
    });
    res.json({ items: rows.map((row) => ({ username: row.username, firstName: row.name.split(' ')[0], avatarUrl: row.avatarUrl })) });
  }),
);

/** Public profile card by username — only fields the member made Public. */
export const profilePublic = Router();

/** Username availability for the sign-up form (rate-limited like other forms). */
profilePublic.get(
  '/username-available',
  socialLimiter,
  route(async (req, res) => {
    const username = String(req.query.u ?? '').trim().toLowerCase();
    const problem = await usernameProblem(username);
    res.json({ username, available: !problem, reason: problem });
  }),
);
profilePublic.get(
  '/u/:username',
  route(async (req, res) => {
    const user = await prisma.user.findFirst({
      where: { username: req.params.username.toLowerCase(), status: 'ACTIVE', isDemo: false, profileVisibility: { not: 'HIDDEN' } },
      select: { ...MEMBER_FIELDS, dateOfBirth: true },
    });
    // Age safety: under-16 profiles are never shown to signed-out visitors or 16+ members (same 404).
    if (!user || !(await mayViewProfile(req.auth, user)) || (await ownerHiddenFrom(req.auth, user.id))) throw ApiError.notFound('That profile is not available.');
    const card = memberCard(user, 'PUBLIC');
    // Signed-in members get the id so they can follow, add or message; visitors do not.
    res.json({ ...card, id: req.auth ? user.id : undefined });
  }),
);


/** A customer cancels their own reservation request (before or after confirmation). */
communityRouter.post(
  '/enquiries/:reference/cancel',
  requireAuth,
  route(async (req, res) => {
    const enquiry = await prisma.enquiry.findFirst({ where: { reference: req.params.reference, userId: req.auth!.id } });
    if (!enquiry) throw ApiError.notFound('Request not found.');
    if (['CANCELLED', 'DECLINED', 'UNSUCCESSFUL', 'CLOSED', 'SPAM'].includes(enquiry.status)) throw ApiError.unprocessable('This request is already closed.');
    await prisma.enquiry.update({ where: { id: enquiry.id }, data: { status: 'CANCELLED' } });
    await notifyStaff('enquiries.view', { type: 'ENQUIRY_UPDATE', title: `Cancelled by the customer · ${enquiry.reference}`, body: enquiry.subjectTitle ?? enquiry.type, link: `/admin/enquiries?ref=${enquiry.reference}` }, { managerId: await enquiryManager(enquiry) });
    res.json({ status: 'CANCELLED' });
  }),
);
