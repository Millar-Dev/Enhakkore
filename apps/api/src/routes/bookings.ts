import { Router } from 'express';
import { z } from 'zod';
import { ApiError, pageParams, paginated, route } from '../lib/http';
import { prisma } from '../lib/prisma';
import { requireConfirmedEmail } from '../services/emailGate';
import { retryOnConflict } from '../lib/txConflict';
import { requireAuth } from '../middleware/auth';
import { createBooking, releaseBooking } from '../services/bookings';
import { reverseBookingContributions } from '../services/impactContributions';
import { paymentGateway } from '../services/payments';
import { MAX_CONTRIBUTION, refundableThroughGateway } from '../services/payments/policy';
import { forTraveller, moneyBackFor, oweByHand, owedSentence, shownStatuses, tellFinanceOwed } from '../services/refundsDue';
import { audit } from '../services/audit';
import { notify } from '../services/notifications';
import { toBooking } from '../serializers';
import { TRIP_SUMMARY_INCLUDE } from '../lib/includes';

export const bookingsRouter = Router();

bookingsRouter.use(requireAuth);

const BOOKING_INCLUDE = {
  trip: {
    include: TRIP_SUMMARY_INCLUDE,
  },
  departure: { include: { conversation: { select: { id: true } } } },
  travellerList: true,
  impactProject: true,
  payments: { orderBy: { createdAt: 'desc' as const } },
  review: { select: { id: true } },
};

const createSchema = z.object({
  tripDateId: z.string().min(1, 'Choose a departure date.'),
  travellers: z.number().int().min(1, 'At least one traveller.').max(20),
  impactAmount: z.number().int().min(0).max(MAX_CONTRIBUTION, 'That contribution is larger than we can accept online in one go.').default(0),
  impactProjectId: z.string().optional().nullable(),
  travellerDetails: z
    .array(
      z.object({
        fullName: z.string().trim().min(2, 'Enter the traveller’s full name.').max(120),
        email: z.string().trim().email('Enter a valid email.').optional().or(z.literal('')),
        phone: z.string().trim().max(40).optional(),
        notes: z.string().trim().max(400).optional(),
      }),
    )
    .min(1, 'Add at least one traveller.'),
  notes: z.string().trim().max(1000).optional(),
  paymentMethod: z.enum(['MOCK', 'MOBILE_MONEY', 'CARD', 'BANK_TRANSFER']).default('MOCK'),
  paymentInstrument: z.string().trim().max(40).optional(),
});

bookingsRouter.post(
  '/',
  requireConfirmedEmail,
  route(async (req, res) => {
    const input = createSchema.parse(req.body);

    if (input.travellerDetails.length !== input.travellers) {
      throw ApiError.badRequest('Add details for every traveller on this booking.');
    }

    const result = await createBooking({
      userId: req.auth!.id,
      tripDateId: input.tripDateId,
      travellers: input.travellers,
      impactAmount: input.impactAmount,
      impactProjectId: input.impactProjectId ?? null,
      travellerDetails: input.travellerDetails.map((t) => ({
        fullName: t.fullName,
        email: t.email || undefined,
        phone: t.phone,
        notes: t.notes,
      })),
      notes: input.notes,
      paymentMethod: input.paymentMethod,
      paymentInstrument: input.paymentInstrument,
    });

    const booking = await prisma.booking.findUniqueOrThrow({
      where: { id: result.bookingId },
      include: BOOKING_INCLUDE,
    });

    res.status(result.payment.status === 'SUCCEEDED' ? 201 : 402).json({
      booking: toBooking(booking),
      payment: {
        status: result.payment.status,
        simulated: result.payment.simulated,
        message: result.payment.message,
        failureCode: result.payment.failureCode ?? null,
      },
    });
  }),
);

bookingsRouter.get(
  '/',
  route(async (req, res) => {
    const page = pageParams(req.query as Record<string, unknown>, 10, 50);
    const scope = String(req.query.scope ?? 'all');

    const where: Record<string, unknown> = { userId: req.auth!.id };
    if (scope === 'upcoming') {
      where.status = 'CONFIRMED';
      where.departure = { endDate: { gte: new Date() } };
    } else if (scope === 'past') {
      where.OR = [{ status: 'COMPLETED' }, { departure: { endDate: { lt: new Date() } } }];
    }

    const [rows, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        include: BOOKING_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: page.skip,
        take: page.take,
      }),
      prisma.booking.count({ where }),
    ]);

    const shown = await shownStatuses(rows);
    res.json(paginated(rows.map((row) => ({ ...toBooking(row), status: shown.get(row.id)! })), total, page));
  }),
);

bookingsRouter.get(
  '/:reference',
  route(async (req, res) => {
    const booking = await prisma.booking.findUnique({
      where: { reference: req.params.reference },
      include: BOOKING_INCLUDE,
    });

    if (!booking) throw ApiError.notFound('We could not find that booking.');

    // A booking is visible to the traveller who made it, the organizer running
    // the trip, and admins. Nobody else, regardless of knowing the reference.
    const viewer = req.auth!;
    const trip = await prisma.trip.findUniqueOrThrow({
      where: { id: booking.tripId },
      select: { organizerId: true },
    });
    const allowed =
      booking.userId === viewer.id || viewer.role === 'ADMIN' || viewer.organizerId === trip.organizerId;

    if (!allowed) throw ApiError.forbidden('You cannot view this booking.');

    // Nobody is told "refunded" while money is still owed or waiting for its second check.
    res.json({ ...toBooking(booking), status: forTraveller(booking, (await moneyBackFor([booking])).get(booking.id)).status });
  }),
);

bookingsRouter.post(
  '/:reference/cancel',
  route(async (req, res) => {
    const booking = await prisma.booking.findUnique({
      where: { reference: req.params.reference },
      include: { departure: { select: { startDate: true } } },
    });
    if (!booking) throw ApiError.notFound('We could not find that booking.');
    if (booking.userId !== req.auth!.id && req.auth!.role !== 'ADMIN') {
      throw ApiError.forbidden('You cannot cancel this booking.');
    }
    if (booking.status === 'COMPLETED') {
      throw ApiError.unprocessable('This trip has already taken place.', 'already_completed');
    }
    if (['CANCELLED', 'REFUNDED', 'DECLINED'].includes(booking.status)) {
      throw ApiError.conflict('This booking is already cancelled.', 'already_cancelled');
    }
    // Confirmed places booked by application are cancelled by the team, under
    // the trip's cancellation policy (the same rule as /applications/:ref/withdraw).
    if (booking.channel === 'APPLICATION' && booking.status === 'CONFIRMED') {
      throw ApiError.unprocessable(
        'Your booking is confirmed — contact Enhakkore on WhatsApp to cancel, under the cancellation policy.',
        'contact_team_to_cancel',
      );
    }
    if (booking.departure.startDate.getTime() < Date.now()) {
      throw ApiError.unprocessable('This departure has already left, so the booking can no longer be cancelled here.', 'departure_past');
    }

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 300) : 'Cancelled by traveller';

    // Claim the cancellation first: only the request that actually moves the
    // booking out of its live state goes on to touch any payment.
    // Money the team recorded by hand is owed from that same moment; what a gateway took is sent back below.
    const own = booking.userId === req.auth!.id;
    const closing = await retryOnConflict(() => releaseBooking(booking.id, reason, 'CANCELLED', { keepPaymentStatus: true, cause: own ? 'WITHDRAWN' : 'CANCELLED_BY_TEAM', actorId: req.auth!.id, gatewayPayments: false }));
    const { released } = closing;
    let owed = closing.owed;
    if (!released) throw ApiError.conflict('This booking is already cancelled.', 'already_cancelled');

    const gateway = paymentGateway();
    const payments = await prisma.payment.findMany({
      where: { bookingId: booking.id, status: 'SUCCEEDED' },
      orderBy: { createdAt: 'desc' },
    });

    let refunded = false;
    const needsFinance: typeof payments = [];
    for (const payment of payments) {
      // Already owed, by the running total of what the team verified.
      if (payment.provider === 'manual') continue;
      if (!refundableThroughGateway(gateway, payment)) {
        // Manual (receipt / transfer) money, or a payment some other rail took:
        // no gateway can send it back, so nobody is told it was refunded.
        needsFinance.push(payment);
        continue;
      }
      // Conditional, so a parallel request can never refund the same payment twice.
      const claimed = await prisma.payment.updateMany({
        where: { id: payment.id, status: 'SUCCEEDED' },
        data: { status: 'REFUNDED', refundedAt: new Date() },
      });
      if (claimed.count === 0) continue;
      const result = await gateway
        .refund({ providerRef: payment.providerRef!, amount: payment.amount, currency: payment.currency, reason })
        .catch(() => null);
      if (result?.status === 'REFUNDED') {
        refunded = true;
      } else {
        await prisma.payment.updateMany({ where: { id: payment.id, status: 'REFUNDED' }, data: { status: 'SUCCEEDED', refundedAt: null } });
        needsFinance.push(payment);
      }
    }

    // A refunded checkout also gives back its impact contribution, so the
    // project's public total only ever counts money that stayed.
    if (refunded) await reverseBookingContributions(booking.id);

    if (needsFinance.length > 0) {
      // A simulated payment moved no money, so nothing real is owed for it.
      const amount = needsFinance.filter((payment) => !payment.simulated).reduce((sum, payment) => sum + payment.amount, 0);
      owed = await retryOnConflict(() => prisma.$transaction((tx) => oweByHand(tx, booking.id, { amount, cause: 'WITHDRAWN', reason, actorId: req.auth!.id })));
    }
    const refundDue = owed !== null;
    await prisma.booking.update({
      where: { id: booking.id },
      data: refunded && !refundDue
        ? { status: 'REFUNDED', paymentStatus: 'REFUNDED' }
        : { paymentStatus: 'CANCELLED' },
    });

    await tellFinanceOwed(owed, booking.reference);
    if (owed && own) {
      await notify({ userId: booking.userId, type: 'TRIP_UPDATE', title: `Booking cancelled · ${booking.reference}`, body: `Your booking is cancelled.${owedSentence(owed)}`, link: booking.channel === 'APPLICATION' ? `/account/applications/${booking.reference}` : `/account/bookings/${booking.reference}` }).catch(() => undefined);
    }
    await audit(req, {
      action: 'payment',
      entityType: 'bookings',
      entityId: booking.id,
      summary: `Cancelled booking ${booking.reference}${refunded ? ' (refunded through the gateway)' : ''}${refundDue ? ' (refund due from finance)' : ''}`,
      before: { status: booking.status, paymentStatus: booking.paymentStatus },
      after: { refunded, refundDue, ...(owed ? { owedBack: owed.amount, currency: owed.currency } : {}), paymentsForFinance: needsFinance.map((payment) => payment.id) },
      sensitive: true,
    });

    const updated = await prisma.booking.findUniqueOrThrow({
      where: { id: booking.id },
      include: BOOKING_INCLUDE,
    });

    res.json({ booking: toBooking(updated), refunded, refundDue });
  }),
);

/** What the checkout needs to price a departure before anything is created. */
bookingsRouter.get(
  '/quote/:tripDateId',
  route(async (req, res) => {
    const travellers = Math.max(1, Math.min(20, Number(req.query.travellers ?? 1) || 1));
    const impactAmount = Math.min(MAX_CONTRIBUTION, Math.max(0, Math.round(Number(req.query.impactAmount ?? 0)) || 0));

    const departure = await prisma.tripDate.findUnique({
      where: { id: req.params.tripDateId },
      include: { trip: { include: { organizer: true, destination: true, impactProject: true } } },
    });
    if (!departure) throw ApiError.notFound('That departure no longer exists.');

    if (departure.trip.status !== 'PUBLISHED') {
      throw ApiError.unprocessable('This trip is not open for booking right now.', 'trip_unavailable');
    }

    const unitPrice = departure.price ?? departure.trip.basePrice;
    const tripAmount = unitPrice * travellers;
    const gateway = paymentGateway();

    const { toTripDate } = await import('../serializers');

    res.json({
      currency: departure.trip.currency,
      unitPrice,
      travellers,
      tripAmount,
      impactAmount,
      total: tripAmount + impactAmount,
      seatsRemaining: Math.max(0, departure.capacity - departure.seatsBooked),
      // Enough trip context for the checkout summary without a second request.
      trip: {
        id: departure.trip.id,
        slug: departure.trip.slug,
        title: departure.trip.title,
        heroImage: departure.trip.heroImage,
        durationDays: departure.trip.durationDays,
        durationNights: departure.trip.durationNights,
        destination: departure.trip.destination.name,
        country: departure.trip.destination.country,
        organizer: departure.trip.organizer.companyName,
        impactProjectId: departure.trip.impactProjectId,
      },
      departure: toTripDate(departure, departure.trip.currency, departure.trip.basePrice),
      // The client uses these to state plainly that no live rail is connected.
      gateway: { name: gateway.name, isLive: gateway.isLive, supports: gateway.supports },
    });
  }),
);
