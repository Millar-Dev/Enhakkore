import type { Prisma } from '@prisma/client';
import { parseList } from '../lib/json';
import { prisma } from '../lib/prisma';
import { notify } from './notifications';
import { scheduler } from './quietScheduler';

/**
 * Unpaid holds on paid event tickets (audit M-13).
 *
 * A paid registration holds its tickets while the person pays by transfer and
 * the team checks the money. A hold nobody has paid anything towards expires
 * after EVENT_HOLD_MINUTES: it stops counting against the ticket and event
 * limits and against the one-unpaid-hold-per-person rule, and is released
 * (status CANCELLED, tickets returned) the next time the event is registered
 * for or read, and on time by the timed job below (repair 5, P-5), which also
 * tells the buyer, once, that the hold ended.
 */
export const EVENT_HOLD_MINUTES = 30;

/** Largest number of tickets one signed-out guest may hold unpaid: the per-order maximum, and never more than half a ticket's limit (rounded up). No longer applied to registrations: paid tickets now need an account (M-13); kept for callers that size guest orders. */
export const MAX_TICKETS_PER_ORDER = 20;

export function guestHoldLimit(ticketCapacity: number | null): number {
  if (ticketCapacity === null) return MAX_TICKETS_PER_ORDER;
  return Math.max(1, Math.min(MAX_TICKETS_PER_ORDER, Math.ceil(ticketCapacity / 2)));
}

/** The default country code applied to numbers written in national form (0712…). Enhakkore operates from Tanzania. */
const DEFAULT_COUNTRY_CODE = '255';

/**
 * One canonical form for a phone number, so the same number written as
 * `+255 712 000 999`, `+255-712-000-999`, `255712000999`, `00255712000999` or
 * `0712 000 999` is recognised as one person: digits only, an international
 * `00` prefix dropped, and a national leading 0 (or a bare 9-digit national
 * number) given the default country code. Returned as `+<digits>`.
 */
export function normalizePhone(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = DEFAULT_COUNTRY_CODE + digits.replace(/^0+/, '');
  else if (digits.length === 9) digits = DEFAULT_COUNTRY_CODE + digits;
  return `+${digits}`;
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  const value = raw?.trim().toLowerCase();
  return value ? value : null;
}

function holdCutoff(now = Date.now()) {
  return new Date(now - EVENT_HOLD_MINUTES * 60_000);
}

/** A purchase opened again gets a new hold: its time runs from the reopening. */
const reopenedSince = () => ({ kind: 'REOPEN', createdAt: { gte: holdCutoff() } });

/**
 * Repair 5 (P-5): when an unpaid hold ends, worked out by the server from the
 * same rule that releases it. Null when the hold never lapses (something was
 * paid, nothing is owed, or the registration is no longer waiting for payment).
 * `reopenedAt`: the latest time the team opened the purchase again, if any.
 */
export function holdExpiresAt(reg: { status: string; amountDue: number; amountPaid: number; createdAt: Date }, reopenedAt?: Date | null): Date | null {
  if (reg.status !== 'PENDING_PAYMENT' || reg.amountDue <= 0 || reg.amountPaid > 0) return null;
  const from = reopenedAt && reopenedAt > reg.createdAt ? reopenedAt : reg.createdAt;
  return new Date(from.getTime() + EVENT_HOLD_MINUTES * 60_000);
}

/**
 * Registrations that ever had a payment recorded (an income line), even one later
 * marked "not received". Their amount paid can be back at 0, but they are no longer
 * an unpaid hold: the team decides what happens to them, never the 30-minute timer.
 */
async function everRecordedPayment(ids: string[], db: Prisma.TransactionClient | typeof prisma = prisma): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const lines = await db.financeTransaction.findMany({ where: { registrationId: { in: ids }, type: 'INCOME' }, select: { registrationId: true } });
  return new Set(lines.map((line) => line.registrationId!).filter(Boolean));
}

/** Where-clause for unpaid holds that have expired. */
function expiredHoldWhere(eventId?: string): Prisma.EventRegistrationWhereInput {
  return {
    ...(eventId ? { eventId } : {}),
    status: 'PENDING_PAYMENT',
    amountDue: { gt: 0 },
    amountPaid: 0,
    createdAt: { lt: holdCutoff() },
    adjustments: { none: reopenedSince() },
  };
}

/** Where-clause for unpaid holds that still count (paid ones partly, or not yet expired). */
export function liveHoldWhere(eventId: string): Prisma.EventRegistrationWhereInput {
  return {
    eventId,
    status: 'PENDING_PAYMENT',
    OR: [{ amountPaid: { gt: 0 } }, { amountDue: 0 }, { createdAt: { gte: holdCutoff() } }, { adjustments: { some: reopenedSince() } }],
  };
}

/** How to pay for event tickets: the enabled payment methods that cover events. */
export async function eventPaymentMethods() {
  const methods = await prisma.paymentMethod.findMany({ where: { status: 'ENABLED' }, orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }] });
  return methods
    .filter((method) => parseList(method.scopes).includes('EVENTS'))
    .map((method) => ({ name: method.name, provider: method.provider, accountName: method.accountName, accountNumber: method.accountNumber, instructions: method.instructions }));
}

/** The note written on a hold when it lapses; also how a lapsed hold is recognised. */
const EXPIRED_NOTE = `[Hold expired: not paid within ${EVENT_HOLD_MINUTES} minutes]`;

/**
 * Releases expired unpaid holds (for one event, or every event): each moves to
 * CANCELLED with a conditional update and gives its tickets back once, so two
 * readers releasing at the same time cannot return the same tickets twice.
 * Pass a transaction to release inside it. Returns how many were released.
 *
 * Repair 5 (P-5): when the release committed here (no transaction passed), the
 * buyers are told at once. Inside a caller's transaction nothing is sent (it
 * may still roll back); the timed job tells those buyers a minute later.
 */
export async function releaseExpiredHolds(eventId?: string, db?: Prisma.TransactionClient): Promise<number> {
  const client = db ?? prisma;
  const candidates = await client.eventRegistration.findMany({ where: expiredHoldWhere(eventId), select: { id: true, ticketId: true, quantity: true, validQuantity: true, notes: true }, take: 500 });
  const paidOnce = await everRecordedPayment(candidates.map((hold) => hold.id), client);
  const expired = candidates.filter((hold) => !paidOnce.has(hold.id));
  const released: string[] = [];
  for (const hold of expired) {
    const release = async (tx: Prisma.TransactionClient) => {
      if ((await everRecordedPayment([hold.id], tx)).size) return false;
      const moved = await tx.eventRegistration.updateMany({
        where: { id: hold.id, status: 'PENDING_PAYMENT', amountPaid: 0 },
        data: { status: 'CANCELLED', notes: `${hold.notes ? `${hold.notes}\n` : ''}${EXPIRED_NOTE}`.slice(0, 1000) },
      });
      if (moved.count === 0) return false;
      const places = hold.validQuantity ?? hold.quantity;
      if (hold.ticketId) await tx.eventTicket.updateMany({ where: { id: hold.ticketId, sold: { gte: places } }, data: { sold: { decrement: places } } });
      return true;
    };
    if (await (db ? release(db) : prisma.$transaction(release))) released.push(hold.id);
  }
  if (!db && released.length) await tellBuyersHoldEnded(released).catch((error) => console.error('[event-holds] notify', error));
  return released.length;
}

/** How far back the timed job looks for lapsed holds whose buyer has not been told yet. */
const TELL_WINDOW_MS = 24 * 3600_000;

/**
 * Repair 5 (P-5): tells each buyer whose hold lapsed, exactly once (the
 * notification's dedupe key is the registration), in the owner's approved
 * English wording. Without ids, it looks for lapsed holds of the last day.
 */
export async function tellBuyersHoldEnded(ids?: string[]): Promise<number> {
  const rows = await prisma.eventRegistration.findMany({
    where: ids
      ? { id: { in: ids }, userId: { not: null } }
      : { status: 'CANCELLED', userId: { not: null }, notes: { contains: '[Hold expired:' }, updatedAt: { gte: new Date(Date.now() - TELL_WINDOW_MS) } },
    select: { id: true, userId: true, event: { select: { title: true, slug: true } } },
    take: 500,
  });
  if (rows.length === 0) return 0;
  const keys = rows.map((row) => `hold-expired:${row.id}`);
  const told = new Set((await prisma.notification.findMany({ where: { dedupeKey: { in: keys } }, select: { dedupeKey: true } })).map((n) => n.dedupeKey));
  let sent = 0;
  for (const row of rows) {
    const dedupeKey = `hold-expired:${row.id}`;
    if (told.has(dedupeKey)) continue;
    const created = await notify({
      userId: row.userId!,
      type: 'REGISTRATION_CONFIRMED',
      title: row.event.title,
      body: `Your ticket hold for ${row.event.title} ended because payment was not received within ${EVENT_HOLD_MINUTES} minutes. The ticket has been released.`,
      link: `/events/${row.event.slug}`,
      dedupeKey,
    });
    if (created) sent += 1;
  }
  return sent;
}

/**
 * Repair 5 (P-5): when the next unpaid hold lapses, so the quiet scheduler
 * wakes the database only then. A hold already past its time is due now.
 */
export async function nextHoldDue(): Promise<Date | null> {
  const [oldestRows, reopenRows] = await Promise.all([
    prisma.eventRegistration.findMany({
      where: { status: 'PENDING_PAYMENT', amountDue: { gt: 0 }, amountPaid: 0, adjustments: { none: reopenedSince() } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, createdAt: true },
      take: 50,
    }),
    prisma.registrationAdjustment.findMany({
      where: { ...reopenedSince(), registration: { status: 'PENDING_PAYMENT', amountDue: { gt: 0 }, amountPaid: 0 } },
      orderBy: { createdAt: 'asc' },
      select: { registrationId: true, createdAt: true },
      take: 50,
    }),
  ]);
  // A registration whose payment was later marked "not received" never lapses by
  // itself, so it must not keep waking the job (and the database) either.
  const paidOnce = await everRecordedPayment([...oldestRows.map((row) => row.id), ...reopenRows.map((row) => row.registrationId)]);
  const oldest = oldestRows.find((row) => !paidOnce.has(row.id));
  const reopen = reopenRows.find((row) => !paidOnce.has(row.registrationId));
  const times = [oldest?.createdAt, reopen?.createdAt].filter((d): d is Date => !!d).map((d) => d.getTime() + EVENT_HOLD_MINUTES * 60_000);
  return times.length ? new Date(Math.min(...times)) : null;
}

/** One run of the timed job: release what has lapsed, then tell anyone not yet told. */
export async function runHoldExpiry() {
  await releaseExpiredHolds();
  await tellBuyersHoldEnded();
}

let started = false;
/** Repair 5 (P-5): holds end on time, not only when someone next opens the event. */
export function startHoldExpiry() {
  if (started) return;
  started = true;
  scheduler.register({ name: 'event-holds', everyMs: 60_000, run: runHoldExpiry, nextDue: () => nextHoldDue() });
}
