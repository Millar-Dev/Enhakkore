import type { Prisma } from '@prisma/client';
import { TICKET_CLOSED, TICKET_LINES, formatMoney, moneyBackLines, ticketFigures, valueOfTickets, type MoneyBack } from '@enhakkore/shared';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { releaseExpiredHolds } from './eventHolds';
import { notify, notifyStaffNotPartners } from './notifications';
import { addOwed, freeMoney, lockTicket, putBackOnTicket, tellFinanceOwed, type LockedTicket, type Owed } from './refundsDue';

/**
 * What a ticket purchase is worth, and every way that changes (repair 2, part B).
 *
 * A registration is one purchase. Its first quantity and price are never
 * touched; `validQuantity` and `currentValue` say what is valid now and what
 * that costs. Each change is one numbered RegistrationAdjustment, written in
 * the same transaction as its effect. The money itself is moved only by
 * services/refundsDue, on the one debt the purchase can have.
 *
 * Callers lock in the same order everywhere: reference, event, registration,
 * ticket counter, debt.
 */

type Tx = Prisma.TransactionClient;
type Money = { amount: number; currency: string };

export const PASS_OF_TICKET = 'EVENT_REGISTRATION';
const money = (ticket: { currency: string }, amount: number) => formatMoney({ amount, currency: ticket.currency });
const isClosed = (ticket: { status: string }) => TICKET_CLOSED.includes(ticket.status);
const validOf = (ticket: { quantity: number; validQuantity: number | null }) => ticket.validQuantity ?? ticket.quantity;
export const eventIsOver = (event: { startsAt: Date; endsAt: Date | null }) => (event.endsAt ?? event.startsAt).getTime() < Date.now();
export const eventIsCancelled = (event: { status: string; cancelledAt: Date | null }) => event.cancelledAt !== null || event.status === 'CANCELLED';

const closedMeanwhile = () => new ApiError(409, 'This ticket is already closed. Refresh to see it.', 'already_decided');

/** Writes the next numbered change of a locked purchase. */
async function addAdjustment(tx: Tx, ticket: LockedTicket, input: Omit<Prisma.RegistrationAdjustmentUncheckedCreateInput, 'registrationId' | 'sequence'>) {
  const last = await tx.registrationAdjustment.findFirst({ where: { registrationId: ticket.id }, orderBy: { sequence: 'desc' }, select: { sequence: true } });
  return tx.registrationAdjustment.create({ data: { ...input, registrationId: ticket.id, sequence: (last?.sequence ?? 0) + 1 } });
}

async function givePlacesBack(tx: Tx, ticket: { ticketId: string | null }, quantity: number) {
  if (ticket.ticketId && quantity > 0) await tx.eventTicket.updateMany({ where: { id: ticket.ticketId, sold: { gte: quantity } }, data: { sold: { decrement: quantity } } });
}

const cancelPass = (tx: Tx, registrationId: string) =>
  tx.pass.updateMany({ where: { subjectType: PASS_OF_TICKET, subjectId: registrationId, status: { in: ['VALID', 'CHECKED_IN'] } }, data: { status: 'CANCELLED' } });

/** Fully paid for what is valid now: the place is confirmed, as it is when a payment covers the price. */
async function confirmIfPaid(tx: Tx, ticket: LockedTicket): Promise<boolean> {
  if (ticket.status !== 'PENDING_PAYMENT' || freeMoney(ticket) < ticket.totalAmount) return false;
  await tx.eventRegistration.update({ where: { id: ticket.id }, data: { status: 'CONFIRMED' } });
  ticket.status = 'CONFIRMED';
  return true;
}

export interface Changed { owed: Owed | null; confirmed: boolean }

/* ------------------------------ Cancelling some ----------------------------- */

/** Why some of these tickets cannot be cancelled on their own, or null when they can. */
export function cancelSomeProblem(ticket: { status: string; checkedInCount: number; quantity: number; validQuantity: number | null }, passScanned: boolean, quantity?: number): string | null {
  const valid = validOf(ticket);
  if (isClosed(ticket)) return 'This ticket is already closed.';
  if (valid < 2) return 'Only one ticket is valid, so cancel the whole purchase instead.';
  if (passScanned) return 'The pass for these tickets has already been scanned at the door, and it covers all of them. The team cannot know how many people came in, so some of them cannot be cancelled on their own.';
  if (quantity !== undefined && quantity >= valid) return `Only ${valid} tickets are valid. Cancel the whole purchase instead.`;
  if (quantity !== undefined && valid - quantity < ticket.checkedInCount) return `${ticket.checkedInCount} of these tickets have already been used at the door, so at least that many have to stay valid.`;
  return null;
}

export const passScanned = async (db: Tx | typeof prisma, registrationId: string) =>
  (await db.pass.count({ where: { subjectType: PASS_OF_TICKET, subjectId: registrationId, OR: [{ checkedInAt: { not: null } }, { status: 'CHECKED_IN' }] } })) > 0;

/** Cancels `quantity` of the valid tickets; the rest stay as they are, at their share of the present value. */
export async function cancelSome(tx: Tx, ticket: LockedTicket, input: { quantity: number; value: number; reason: string; actorId: string }): Promise<Changed> {
  assertEventStands(ticket);
  const problem = cancelSomeProblem(ticket, await passScanned(tx, ticket.id), input.quantity);
  if (problem) throw ApiError.unprocessable(`${problem} Nothing has been saved.`, 'cannot_cancel_some');
  const valid = validOf(ticket);
  const [before, left] = [ticket.totalAmount, valid - input.quantity];
  const after = valueOfTickets(before, valid, left);
  if (after !== input.value) throw new ApiError(409, `The remaining tickets now cost ${money(ticket, after)}. Nothing has been saved. Check it, then confirm again.`, 'registration_changed');
  const owes = Math.max(0, freeMoney(ticket) - after);
  const change = await addAdjustment(tx, ticket, { kind: 'CANCEL_SOME', quantityBefore: valid, quantityAfter: left, valueBefore: before, valueAfter: after, amountOwed: owes, reason: input.reason, createdById: input.actorId });
  await tx.eventRegistration.update({ where: { id: ticket.id }, data: { validQuantity: left, currentValue: after } });
  Object.assign(ticket, { validQuantity: left, currentValue: after, totalAmount: after });
  await givePlacesBack(tx, ticket, input.quantity);
  const owed = await addOwed(tx, ticket, { amount: owes, cause: 'TICKETS_CANCELLED', reason: input.reason, sourceKey: `adjust:${change.id}`, actorId: input.actorId, adjustmentId: change.id });
  return { owed, confirmed: await confirmIfPaid(tx, ticket) };
}

/* ---------------------------- Closing all of them --------------------------- */

/**
 * Closes the whole purchase: no ticket is valid, the places and the pass go
 * back, and everything that was paying for it is owed. When the whole event is
 * cancelled nothing may be kept, so money kept earlier is owed again too.
 */
export async function closeTicket(tx: Tx, ticket: LockedTicket, input: { cause: 'TICKET_CANCELLED' | 'EVENT_CANCELLED'; reason: string | null; actorId: string }): Promise<Owed | null> {
  if (isClosed(ticket)) throw closedMeanwhile();
  const valid = validOf(ticket);
  const everything = input.cause === 'EVENT_CANCELLED';
  const owes = Math.max(0, freeMoney(ticket)) + (everything ? (ticket.refundDue?.amountRetained ?? 0) : 0);
  const change = await addAdjustment(tx, ticket, { kind: 'CANCEL_ALL', quantityBefore: valid, quantityAfter: 0, valueBefore: ticket.totalAmount, valueAfter: 0, amountOwed: owes, reason: input.reason, createdById: input.actorId });
  await tx.eventRegistration.update({ where: { id: ticket.id }, data: { status: 'CANCELLED', cancelledAt: change.createdAt, cancelledById: input.actorId, cancelReason: input.reason } });
  Object.assign(ticket, { status: 'CANCELLED', totalAmount: 0 });
  await givePlacesBack(tx, ticket, valid);
  await cancelPass(tx, ticket.id);
  return addOwed(tx, ticket, { amount: owes, cause: input.cause, reason: input.reason, sourceKey: `adjust:${change.id}`, actorId: input.actorId, adjustmentId: change.id });
}

/** A ticket of a cancelled event that was already closed: whatever is still held or was kept is owed. */
export async function releaseKept(tx: Tx, ticket: LockedTicket, input: { reason: string; actorId: string }): Promise<Owed | null> {
  const amount = Math.max(0, freeMoney(ticket)) + (ticket.refundDue?.amountRetained ?? 0);
  return addOwed(tx, ticket, { amount, cause: 'EVENT_CANCELLED', reason: input.reason, sourceKey: `event-cancelled:${ticket.id}`, actorId: input.actorId });
}

/** Requests to keep money on this ticket that nobody has decided yet are refused: nothing may be kept. */
export async function refuseOpenProposals(tx: Tx, ticket: LockedTicket, actorId: string) {
  if (!ticket.refundDue) return 0;
  const refused = await tx.refundDueEntry.updateMany({
    where: { refundDueId: ticket.refundDue.id, kind: 'REDUCTION', status: 'PROPOSED' },
    data: { status: 'REJECTED', decidedById: actorId, decidedAt: new Date(), decisionNote: 'The event was cancelled, so nothing may be kept.', sourceKey: null },
  });
  return refused.count;
}

/* ------------------------------ Price reduction ----------------------------- */

/** The most a price can come down by: only a fully paid price, so that a reduction never writes off a balance. */
export function reductionLimit(ticket: LockedTicket): number {
  if (isClosed(ticket)) throw ApiError.unprocessable('This ticket is closed, so everything that paid for it is already owed back.', 'registration_closed');
  if (freeMoney(ticket) < ticket.totalAmount) throw ApiError.unprocessable('This ticket is not fully paid yet. A price reduction returns money that was paid; it cannot take away what is still to pay.', 'not_fully_paid');
  return ticket.totalAmount;
}

/** All tickets stay valid and cost less from now on; the difference is owed back. */
export async function reducePrice(tx: Tx, ticket: LockedTicket, input: { amount: number; reason: string; actorId: string }): Promise<Owed> {
  assertEventStands(ticket);
  const limit = reductionLimit(ticket);
  if (input.amount > limit) throw ApiError.unprocessable(`Only ${money(ticket, limit)} pays for the valid tickets, so the price cannot come down by more than that. Nothing has been saved.`, 'invalid_amount');
  const [valid, before, after] = [validOf(ticket), ticket.totalAmount, ticket.totalAmount - input.amount];
  const change = await addAdjustment(tx, ticket, { kind: 'PRICE_REDUCTION', quantityBefore: valid, quantityAfter: valid, valueBefore: before, valueAfter: after, amountOwed: input.amount, reason: input.reason, createdById: input.actorId });
  await tx.eventRegistration.update({ where: { id: ticket.id }, data: { validQuantity: valid, currentValue: after } });
  Object.assign(ticket, { validQuantity: valid, currentValue: after, totalAmount: after });
  return (await addOwed(tx, ticket, { amount: input.amount, cause: 'PRICE_REDUCED', reason: input.reason, sourceKey: `adjust:${change.id}`, actorId: input.actorId, adjustmentId: change.id }))!;
}

/* --------------------------------- Reopening -------------------------------- */

export interface ReopenPlan {
  /** Tickets that become valid again, and what they cost: what stood just before this closing. */
  quantity: number;
  value: number;
  /** Owed (or, on older closings, still held) money that pays for them again. */
  uses: number;
  /** Money kept because of this closing: it pays for the tickets again. */
  keptBack: number;
  toPay: number;
  /** Owed money that is not needed stays owed. */
  staysOwed: number;
  /** Held on a purchase closed before debts were recorded: written down as owed first. */
  unrecorded: number;
  closingId: string | null;
}

/** What reopening would do now. Throws, saying why, when it is not possible. */
export async function reopenPlan(db: Tx | typeof prisma, ticket: LockedTicket): Promise<ReopenPlan> {
  const refuse = (message: string, code: string) => ApiError.unprocessable(`${message} Nothing has been saved.`, code);
  if (ticket.status === 'REFUNDED') throw refuse('This registration was refunded. Ask the person to register again.', 'invalid_transition');
  if (!isClosed(ticket)) throw new ApiError(409, 'This ticket is already open. Refresh to see it.', 'already_decided');
  if (eventIsCancelled(ticket.event)) throw refuse('The whole event was cancelled, so its tickets cannot be opened again.', 'event_cancelled');
  if (eventIsOver(ticket.event)) throw refuse('This event has already taken place.', 'event_over');
  if (!['PUBLISHED', 'SOLD_OUT'].includes(ticket.event.status)) throw refuse('This event is not published, so its tickets cannot be opened again.', 'event_not_published');
  const due = ticket.refundDue;
  if (due && due.amountRecorded > due.amountVerified) throw refuse('A refund on this ticket is waiting for its check. It has to be decided first.', 'refund_waiting');
  if (due && (await db.refundDueEntry.count({ where: { refundDueId: due.id, status: 'PROPOSED' } })) > 0) throw refuse('A request to keep money on this ticket is waiting for a second person. It has to be decided first.', 'proposal_waiting');

  // The newest change is the closing to undo, unless it closed before this history or by itself (an unpaid hold that ran out).
  const last = await db.registrationAdjustment.findFirst({ where: { registrationId: ticket.id }, orderBy: { sequence: 'desc' } });
  const closing = last?.kind === 'CANCEL_ALL' ? last : null;
  const value = ticket.currentValue ?? ticket.amountDue;
  const agreed = closing && due ? await db.refundDueEntry.aggregate({ where: { refundDueId: due.id, kind: 'REDUCTION', status: 'APPROVED', createdAt: { gte: closing.createdAt } }, _sum: { amount: true } }) : null;
  const keptBack = Math.min(value, due?.amountRetained ?? 0, agreed?._sum.amount ?? 0);
  const unrecorded = Math.max(0, freeMoney(ticket));
  const owed = (due ? due.amountDue - due.amountRecorded : 0) + unrecorded;
  const uses = Math.min(owed, value - keptBack);
  return { quantity: validOf(ticket), value, uses, keptBack, toPay: value - keptBack - uses, staysOwed: owed - uses, unrecorded, closingId: closing?.id ?? null };
}

export interface Agreement { reason: string; agreedHow: string; agreedOn: Date; agreementNote: string; actorId: string }

/**
 * Opens a closed purchase again, exactly as it stood before that closing. The
 * caller has locked the event, so its limits hold. `uses` is what staff read
 * out to the holder: if it is no longer that amount, nothing is saved.
 */
export async function reopen(tx: Tx, ticket: LockedTicket, input: Agreement & { uses: number }): Promise<Changed & { plan: ReopenPlan }> {
  const plan = await reopenPlan(tx, ticket);
  const used = plan.uses + plan.keptBack;
  if (used !== input.uses) throw new ApiError(409, `The money that would be used is now ${money(ticket, used)}. Nothing has been saved. Check it with the ticket holder, then confirm again.`, 'registration_changed');

  // The places are taken again under the same limits as a new registration.
  await releaseExpiredHolds(ticket.eventId, tx);
  if (!ticket.ticketId) throw new ApiError(409, 'The ticket type of this registration no longer exists. Ask the person to register again.', 'sold_out');
  const type = await tx.eventTicket.findUniqueOrThrow({ where: { id: ticket.ticketId } });
  const claimed = await tx.eventTicket.updateMany({
    where: { id: type.id, ...(type.capacity !== null ? { sold: { lte: type.capacity - plan.quantity } } : {}) },
    data: { sold: { increment: plan.quantity } },
  });
  if (claimed.count === 0) throw new ApiError(409, 'Its places have been taken by others since it was closed, so it cannot be opened again. Nothing has been saved.', 'sold_out');
  if (ticket.event.capacity !== null) {
    const sold = await tx.eventTicket.aggregate({ where: { eventId: ticket.eventId }, _sum: { sold: true } });
    if ((sold._sum.sold ?? 0) > ticket.event.capacity) throw new ApiError(409, 'The event is full, so this ticket cannot be opened again. Nothing has been saved.', 'sold_out');
  }

  const change = await addAdjustment(tx, ticket, {
    kind: 'REOPEN', quantityBefore: 0, quantityAfter: plan.quantity, valueBefore: 0, valueAfter: plan.value, amountUsed: used, reopensId: plan.closingId,
    reason: input.reason, agreedHow: input.agreedHow, agreedOn: input.agreedOn, agreementNote: input.agreementNote, createdById: input.actorId,
  });
  const owed = await addOwed(tx, ticket, { amount: plan.unrecorded, cause: 'OTHER', reason: 'Held since this ticket was closed', sourceKey: `held:${change.id}`, actorId: input.actorId, adjustmentId: change.id });
  await putBackOnTicket(tx, ticket, { owed: plan.uses, kept: plan.keptBack, reason: input.reason, actorId: input.actorId, adjustmentId: change.id });
  const status = plan.toPay === 0 ? 'CONFIRMED' : 'PENDING_PAYMENT';
  await tx.eventRegistration.update({ where: { id: ticket.id }, data: { status, cancelledAt: null, cancelledById: null, cancelReason: null } });
  Object.assign(ticket, { status, totalAmount: plan.value });
  return { owed, confirmed: status === 'CONFIRMED', plan };
}

function assertEventStands(ticket: LockedTicket) {
  if (eventIsCancelled(ticket.event)) throw ApiError.unprocessable('The whole event was cancelled. Finish the cancellation on the event page: it closes every ticket and returns all the money.', 'event_cancelled');
}

/* ------------------------------- What is shown ------------------------------ */

type WithDue = Parameters<typeof ticketFigures>[0] & { refundDue: Parameters<typeof ticketFigures>[1] };
export const figuresOf = (ticket: WithDue) => ticketFigures(ticket, ticket.refundDue);

/**
 * Whether the books say the same was received as the ticket does. Older hand
 * corrections can differ: staff are warned, and nothing is changed.
 */
export async function booksOf(tickets: (WithDue & { id: string })[]): Promise<Map<string, number>> {
  const sums = tickets.length
    ? await prisma.financeTransaction.groupBy({ by: ['registrationId'], where: { registrationId: { in: tickets.map((ticket) => ticket.id) }, type: 'INCOME', status: { not: 'CANCELLED' } }, _sum: { amount: true } })
    : [];
  const booked = new Map(sums.map((row) => [row.registrationId!, row._sum.amount ?? 0]));
  return new Map(tickets.map((ticket) => [ticket.id, booked.get(ticket.id) ?? 0]));
}

/* ---------------------------------- Notices --------------------------------- */

const SW = 'sw';
export const localeOf = async (userId: string) => ((await prisma.user.findUnique({ where: { id: userId }, select: { locale: true } }))?.locale === SW ? SW : 'en');

/** " TZS 50,000 is owed back to you." in the reader's language, or nothing. */
export const owedLine = (owed: Money | null, locale: 'en' | 'sw') =>
  owed && owed.amount > 0 ? ` ${moneyBackLines({ currency: owed.currency, owed: owed.amount, checking: 0, returned: 0, kept: 0, returnedAt: null } satisfies MoneyBack, locale)[0]}` : '';

type Line = { en: string; sw?: string };

/** One notice to the ticket's holder, in their language where that wording is approved. Never throws. */
export async function tellHolder(ticket: { userId: string | null; event: { title: string; slug: string } }, input: { line: Line; extra?: Line[]; owed?: Money | null; key: string; type?: 'TRIP_UPDATE' | 'BOOKING_CONFIRMED' | 'PAYMENT_CONFIRMED' }) {
  if (!ticket.userId) return;
  try {
    // A sentence without approved Swahili stays in English, with its amount beside it in English too.
    const locale = input.line.sw && (await localeOf(ticket.userId)) === SW ? SW : 'en';
    await notify({
      userId: ticket.userId,
      type: input.type ?? 'TRIP_UPDATE',
      title: ticket.event.title,
      body: `${input.line[locale]}${(input.extra ?? []).map((line) => ` ${line[locale] ?? line.en}`).join('')}${owedLine(input.owed ?? null, locale)}`,
      link: `/events/${ticket.event.slug}`,
      dedupeKey: input.key,
    });
  } catch (error) {
    console.error('[tickets] a ticket holder was not told:', error instanceof Error ? error.name : 'error');
  }
}

export const tellFinanceTicketOwed = (owed: Owed | null, reference: string) => tellFinanceOwed(owed, reference, notifyStaffNotPartners);

export { TICKET_LINES, lockTicket };
