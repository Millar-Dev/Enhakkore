import { departureStatus, type PaymentMethod } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';
import { ApiError } from '../lib/http';
import { bookingReference } from '../lib/ids';
import { paymentGateway } from './payments';
import { MAX_CONTRIBUTION, assertGatewayUsable, chargeSettles } from './payments/policy';
import { notify } from './notifications';
import { removeFromConversation } from '../realtime/socket';

export interface CreateBookingInput {
  userId: string;
  tripDateId: string;
  travellers: number;
  impactAmount: number;
  impactProjectId?: string | null;
  travellerDetails: { fullName: string; email?: string; phone?: string; notes?: string }[];
  notes?: string;
  paymentMethod: PaymentMethod;
  paymentInstrument?: string;
}

/**
 * Creates a booking and attempts payment.
 *
 * Seat allocation and booking creation happen inside one transaction with a
 * conditional seat update, so two people checking out for the last seat cannot
 * both succeed — the loser gets a clean "trip is full" error rather than an
 * oversold departure.
 */
export async function createBooking(input: CreateBookingInput) {
  // Nothing is held or created when the only gateway is a simulator that may
  // not settle money here (always the case in production today).
  const gateway = paymentGateway();
  assertGatewayUsable(gateway, 'booking');

  const departure = await prisma.tripDate.findUnique({
    where: { id: input.tripDateId },
    include: {
      trip: { include: { organizer: true, impactProject: true } },
      conversation: true,
    },
  });

  if (!departure) throw ApiError.notFound('That departure no longer exists.');
  if (departure.trip.status !== 'PUBLISHED') {
    throw ApiError.unprocessable('This trip is not open for booking right now.', 'trip_unavailable');
  }
  if (departure.status === 'CLOSED' || departure.status === 'DEPARTED') {
    throw ApiError.unprocessable('Booking for this departure has closed.', 'departure_closed');
  }
  if (new Date(departure.startDate).getTime() < Date.now()) {
    throw ApiError.unprocessable('That departure date has already passed.', 'departure_past');
  }

  const seatsLeft = departure.capacity - departure.seatsBooked;
  if (input.travellers > seatsLeft) {
    throw ApiError.conflict(
      seatsLeft === 0
        ? 'This trip is fully booked.'
        : `Only ${seatsLeft} ${seatsLeft === 1 ? 'seat is' : 'seats are'} left on this departure.`,
      'not_enough_seats',
    );
  }

  const unitPrice = departure.price ?? departure.trip.basePrice;
  const tripAmount = unitPrice * input.travellers;
  const impactAmount = Math.max(0, Math.round(input.impactAmount));
  if (!Number.isFinite(impactAmount) || impactAmount > MAX_CONTRIBUTION) {
    throw ApiError.badRequest('That contribution is larger than we can accept online in one go.');
  }
  const totalAmount = tripAmount + impactAmount;

  // Commission is charged on travel value only. Impact contributions pass
  // through untouched — the platform does not take a cut of a donation.
  const rate = departure.trip.organizer.commissionRate;
  const platformFee = Math.round(tripAmount * rate);

  const impactProjectId = impactAmount > 0 ? input.impactProjectId ?? departure.trip.impactProjectId ?? null : null;
  if (impactAmount > 0 && !impactProjectId) {
    throw ApiError.badRequest('Choose a project for your impact contribution.');
  }
  if (impactProjectId) {
    const project = await prisma.impactProject.findUnique({ where: { id: impactProjectId } });
    if (!project || project.status === 'DRAFT' || project.status === 'PAUSED') {
      throw ApiError.badRequest('That project is not accepting contributions right now.');
    }
    // One project total must never mix currencies.
    if (project.currency !== departure.trip.currency) {
      throw ApiError.badRequest(`Contributions to this project are taken in ${project.currency} only.`);
    }
  }

  const booking = await prisma.$transaction(async (tx) => {
    // Conditional update: only succeeds while enough seats remain.
    const claimed = await tx.tripDate.updateMany({
      where: { id: departure.id, seatsBooked: { lte: departure.capacity - input.travellers } },
      data: { seatsBooked: { increment: input.travellers } },
    });
    if (claimed.count === 0) {
      throw ApiError.conflict('Those seats were just taken. Please try again.', 'not_enough_seats');
    }

    const created = await tx.booking.create({
      data: {
        reference: bookingReference(),
        tripId: departure.tripId,
        tripDateId: departure.id,
        userId: input.userId,
        travellers: input.travellers,
        status: 'PENDING_PAYMENT',
        tripAmount,
        impactAmount,
        totalAmount,
        platformFee,
        currency: departure.trip.currency,
        impactProjectId,
        notes: input.notes ?? null,
        travellerList: {
          create: input.travellerDetails.map((t) => ({
            fullName: t.fullName,
            email: t.email ?? null,
            phone: t.phone ?? null,
            notes: t.notes ?? null,
          })),
        },
        commission: {
          create: {
            amount: platformFee,
            rate,
            currency: departure.trip.currency,
            status: 'PENDING',
          },
        },
      },
    });

    // Refresh the departure badge now that seats moved.
    const refreshed = await tx.tripDate.findUniqueOrThrow({ where: { id: departure.id } });
    await tx.tripDate.update({
      where: { id: departure.id },
      data: { status: refreshed.seatsBooked >= refreshed.capacity ? 'FULL' : 'OPEN' },
    });

    return created;
  });

  const user = await prisma.user.findUniqueOrThrow({ where: { id: input.userId } });

  let result = await gateway.charge({
    bookingId: booking.id,
    reference: booking.reference,
    amount: totalAmount,
    currency: booking.currency,
    method: input.paymentMethod,
    instrument: input.paymentInstrument,
    customer: { id: user.id, name: user.name, email: user.email },
  });

  // Defence in depth: a "success" that is only simulated, where simulation is
  // not allowed, is stored and treated as a failure — never as money.
  if (result.status === 'SUCCEEDED' && !chargeSettles(gateway, result)) {
    result = {
      ...result,
      status: 'FAILED',
      failureCode: 'SIMULATED_NOT_ALLOWED',
      message: 'No real payment was taken, so this booking was not confirmed.',
    };
  }

  await prisma.payment.create({
    data: {
      bookingId: booking.id,
      method: input.paymentMethod,
      provider: gateway.name,
      providerRef: result.providerRef,
      amount: totalAmount,
      currency: booking.currency,
      status: result.status,
      simulated: result.simulated,
      failureCode: result.failureCode ?? null,
      rawResponse: JSON.stringify(result.raw),
      settledAt: result.status === 'SUCCEEDED' ? new Date() : null,
    },
  });

  if (result.status === 'SUCCEEDED') {
    await confirmBooking(booking.id, impactProjectId, impactAmount);
  } else if (result.status === 'FAILED') {
    // Release the seats immediately; a failed payment must not hold inventory.
    await releaseBooking(booking.id, 'Payment failed');
  }

  await notify({
    userId: user.id,
    type: result.status === 'SUCCEEDED' ? 'BOOKING_CONFIRMED' : 'PAYMENT_FAILED',
    title:
      result.status === 'SUCCEEDED'
        ? `You're going to ${departure.trip.title}`
        : `Payment issue on ${booking.reference}`,
    body:
      result.status === 'SUCCEEDED'
        ? `Booking ${booking.reference} is confirmed. Your trip group is open.`
        : result.message,
    link: `/account/bookings/${booking.reference}`,
  });

  return { bookingId: booking.id, reference: booking.reference, payment: result };
}

/** Booking states from which a booking may become CONFIRMED. */
const CONFIRMABLE = ['PENDING_PAYMENT', 'APPLIED'];

/**
 * Marks a booking confirmed: records the impact contribution, banks the
 * commission, and adds the traveller to the departure's private group.
 *
 * Callers must only reach this after verified money (a live gateway, or a
 * person approving a receipt / recorded transfer) or an authorised staff
 * decision. The status change is conditional, so two approvals racing each
 * other confirm once: the second is a no-op (returns false) and records no
 * second donation. A cancelled or closed booking is never revived.
 */
export async function confirmBooking(bookingId: string, impactProjectId: string | null, impactAmount: number): Promise<boolean> {
  const booking = await prisma.booking.findUniqueOrThrow({
    where: { id: bookingId },
    include: { trip: { include: { organizer: true } }, departure: { include: { conversation: true } } },
  });
  if (booking.status === 'CONFIRMED') return false;
  if (!CONFIRMABLE.includes(booking.status)) {
    throw new ApiError(409, `This booking is ${booking.status.toLowerCase().replace('_', ' ')} and cannot be confirmed.`, 'booking_closed');
  }
  const contribution = Math.min(Math.max(0, Math.round(impactAmount)), MAX_CONTRIBUTION);

  return prisma.$transaction(async (tx) => {
    const moved = await tx.booking.updateMany({ where: { id: bookingId, status: { in: CONFIRMABLE } }, data: { status: 'CONFIRMED' } });
    if (moved.count === 0) return false;
    await tx.platformCommission.updateMany({ where: { bookingId }, data: { status: 'EARNED' } });

    if (impactProjectId && contribution > 0) {
      const donor = await tx.user.findUniqueOrThrow({ where: { id: booking.userId } });
      await tx.donation.create({
        data: {
          projectId: impactProjectId,
          userId: booking.userId,
          bookingId,
          amount: contribution,
          currency: booking.currency,
          status: 'SUCCEEDED',
          donorName: donor.name,
        },
      });
      await tx.impactProject.update({
        where: { id: impactProjectId },
        data: { raised: { increment: contribution }, contributorCount: { increment: 1 } },
      });
    }

    // One conversation per departure, created lazily on the first confirmed
    // booking so empty groups never exist.
    const conversation =
      booking.departure.conversation ??
      (await tx.conversation.create({
        data: {
          tripDateId: booking.tripDateId,
          title: booking.trip.title,
          members: {
            create: {
              userId: booking.trip.organizer.userId,
              role: 'ORGANIZER',
            },
          },
          messages: {
            create: {
              userId: booking.trip.organizer.userId,
              kind: 'SYSTEM',
              body: `Welcome to the ${booking.trip.title} group. Introduce yourself — you'll be travelling together soon.`,
            },
          },
        },
      }));

    await tx.conversationMember.upsert({
      where: { conversationId_userId: { conversationId: conversation.id, userId: booking.userId } },
      create: { conversationId: conversation.id, userId: booking.userId, role: 'TRAVELER' },
      update: {},
    });
    return true;
  });
}

/** Booking states that no longer hold seats. Releasing one of these again is a no-op. */
const RELEASED = ['CANCELLED', 'REFUNDED', 'DECLINED', 'COMPLETED'];

/**
 * Cancels a booking and returns its seats to the departure.
 *
 * The status change is conditional, so two cancellations racing each other
 * release the seats once. The departure's status is recomputed from its seats
 * — a CLOSED or DEPARTED departure stays that way, and a still-full one is not
 * reopened. Returns whether this call did the release.
 */
export async function releaseBooking(
  bookingId: string,
  reason: string,
  status: 'CANCELLED' | 'REFUNDED' = 'CANCELLED',
  options: { keepPaymentStatus?: boolean } = {},
): Promise<{ booking: Awaited<ReturnType<typeof prisma.booking.findUniqueOrThrow>>; released: boolean }> {
  const booking = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });

  if (RELEASED.includes(booking.status)) return { booking, released: false };

  const released = await prisma.$transaction(async (tx) => {
    const moved = await tx.booking.updateMany({
      where: { id: bookingId, status: { notIn: RELEASED } },
      data: {
        status,
        cancelledAt: new Date(),
        cancelReason: reason,
        ...(options.keepPaymentStatus ? {} : { paymentStatus: status === 'REFUNDED' ? 'REFUNDED' : 'CANCELLED' }),
      },
    });
    if (moved.count === 0) return false;

    const departure = await tx.tripDate.findUniqueOrThrow({ where: { id: booking.tripDateId }, include: { conversation: true } });
    const seatsBooked = Math.max(0, departure.seatsBooked - booking.travellers);
    await tx.tripDate.update({
      where: { id: departure.id },
      data: {
        seatsBooked,
        status: departure.status === 'CLOSED' || departure.status === 'DEPARTED' ? departure.status : departureStatus(seatsBooked, departure.capacity),
      },
    });

    await tx.platformCommission.updateMany({ where: { bookingId }, data: { status: 'REVERSED' } });

    // Access to the private group ends with the booking.
    if (departure.conversation) {
      await tx.conversationMember.deleteMany({
        where: { conversationId: departure.conversation.id, userId: booking.userId },
      });
    }
    return true;
  });

  // Off the trip group's live channel at once (the chat row went with the booking).
  if (released) {
    const conversation = await prisma.conversation.findUnique({ where: { tripDateId: booking.tripDateId }, select: { id: true } });
    if (conversation) await removeFromConversation(conversation.id, booking.userId).catch(() => undefined);
  }
  return { booking, released };
}
