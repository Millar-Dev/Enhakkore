import crypto from 'node:crypto';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

/**
 * Synthetic historical payments for the reference-backfill dry run
 * (scripts/payment-ref-backfill-dryrun.ts). Every row is written the way the
 * code wrote it BEFORE migration 20261215113927_payment_reference_keys:
 * refKey / refNorm NULL. Needs a seeded database (a trip, a departure, an
 * event and a traveller account).
 *
 * Used by tests/p1-backfill-dryrun.test.ts (on the throwaway test database)
 * and, run directly, to build the private fixture copy under prisma/recon/.
 * It writes, so it refuses any database that is not a test or recon file.
 */

export type ExpectedClass = 'reliably_matched' | 'duplicate' | 'ambiguous' | 'not_keyable';

export interface FixtureCase {
  name: string;
  /** Historical (unkeyed) rows of the case. */
  ids: string[];
  /** Rows that already hold a key (written after the migration); shown, never proposed. */
  keyedIds?: string[];
  expected: ExpectedClass;
  duplicateKind?: string;
  /** A reason prefix the group must carry. */
  reason?: string;
}

/** Names, emails and phones used by the fixture: they must never appear in the dry-run output. */
export const FIXTURE_PII = { attendeeName: 'Zebedee Fixturename', attendeePhone: '+255799000111', attendeeEmail: 'zebedee.fixture@example.test', staffNote: 'staff-note-zebedee' };

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const code = (n: number) => Array.from(crypto.randomBytes(n), (b) => ALPHABET[b % ALPHABET.length]).join('');

export async function buildBackfillFixture(db: PrismaClient, tag = code(5)): Promise<{ tag: string; cases: FixtureCase[] }> {
  const trip = await db.trip.findFirstOrThrow({ where: { slug: 'arusha-escape' }, select: { id: true } });
  const departure = await db.tripDate.findFirstOrThrow({ where: { tripId: trip.id }, select: { id: true } });
  const traveller = await db.user.findFirstOrThrow({ where: { email: 'grace@traveller.demo' }, select: { id: true } });
  const staff = await db.user.findFirstOrThrow({ where: { email: 'admin@enhakkore.com' }, select: { id: true } });
  const event = await db.event.findFirstOrThrow({ select: { id: true } });
  let n = 0;

  const booking = async (status = 'CONFIRMED') =>
    (
      await db.booking.create({
        data: { reference: `FX-${tag}-${String(++n).padStart(2, '0')}`, tripId: trip.id, tripDateId: departure.id, userId: traveller.id, status, channel: 'APPLICATION', tripAmount: 500_000, totalAmount: 500_000, currency: 'TZS' },
        select: { id: true },
      })
    ).id;
  const registration = async (status = 'CONFIRMED') =>
    (
      await db.eventRegistration.create({
        data: { reference: `FXR-${tag}-${String(++n).padStart(2, '0')}`, eventId: event.id, name: FIXTURE_PII.attendeeName, phone: FIXTURE_PII.attendeePhone, email: FIXTURE_PII.attendeeEmail, amountDue: 100_000, status, currency: 'TZS' },
        select: { id: true },
      })
    ).id;
  const payment = async (bookingId: string, ref: string | null, amount: number, extra: { method?: string; status?: string; note?: string; refKey?: string; provider?: string; refundedAt?: Date } = {}) =>
    (
      await db.payment.create({
        data: {
          bookingId, method: extra.method ?? 'MOBILE_MONEY', provider: extra.provider ?? 'manual', providerRef: ref, amount, currency: 'TZS', status: extra.status ?? 'SUCCEEDED',
          simulated: extra.provider === 'mock', recordedById: staff.id, note: extra.note ?? null, refKey: extra.refKey ?? null, settledAt: new Date(), refundedAt: extra.refundedAt ?? null,
        },
        select: { id: true },
      })
    ).id;
  const line = async (input: { amount: number; ref: string | null; method?: string | null; status?: string; bookingId?: string; registrationId?: string; paymentId?: string; refKey?: string; type?: string }) =>
    (
      await db.financeTransaction.create({
        data: {
          type: input.type ?? 'INCOME', date: new Date(), amount: input.amount, currency: 'TZS', division: input.registrationId ? 'EVENTS' : 'TRAVEL', category: input.registrationId ? 'TICKET_SALES' : 'TRIP_BOOKING',
          relatedType: input.registrationId ? 'EVENT' : 'TRIP_DEPARTURE', relatedId: input.registrationId ? event.id : departure.id, paymentMethod: input.method === undefined ? 'MOBILE_MONEY' : input.method,
          reference: input.ref, counterparty: FIXTURE_PII.attendeeName, notes: FIXTURE_PII.staffNote, status: input.status ?? 'VERIFIED', bookingId: input.bookingId ?? null,
          registrationId: input.registrationId ?? null, paymentId: input.paymentId ?? null, refKey: input.refKey ?? null, createdById: staff.id,
        },
        select: { id: true },
      })
    ).id;
  const receipt = async (bookingId: string, ref: string, amount: number, status: string, reference = `RCP-${code(6)}`) =>
    (
      await db.paymentReceipt.create({
        data: { reference, bookingId, userId: traveller.id, amount, currency: 'TZS', methodName: 'M-Pesa', payerPhone: FIXTURE_PII.attendeePhone, transactionRef: ref, status },
        select: { id: true, reference: true },
      })
    );
  /** A trip payment as the receipt-approval route wrote it: payment + ledger line (+ receipt). */
  const tripPayment = async (bookingId: string, ref: string, amount: number, extra: { method?: string; status?: string; withLine?: boolean; lineStatus?: string; receiptAmount?: number; refundedAt?: Date } = {}) => {
    const ids: string[] = [];
    let note: string | undefined;
    if (extra.receiptAmount !== undefined) {
      const r = await receipt(bookingId, ref, extra.receiptAmount, 'APPROVED');
      ids.push(r.id);
      note = `Receipt ${r.reference} · ${FIXTURE_PII.staffNote}`;
    }
    const p = await payment(bookingId, ref, amount, { method: extra.method, status: extra.status, note, refundedAt: extra.refundedAt });
    ids.push(p);
    if (extra.withLine !== false) ids.push(await line({ amount, ref, method: extra.method ?? 'MOBILE_MONEY', bookingId, paymentId: p, status: extra.lineStatus ?? 'PENDING' }));
    return ids;
  };

  const cases: FixtureCase[] = [];

  // (a) one transaction: receipt approved → payment → ledger line; plus the
  // member's earlier REJECTED receipt with the same reference (a resubmission).
  {
    const b = await booking();
    const ref = `QK${tag}CLN1`;
    const earlier = await receipt(b, ref, 100_000, 'REJECTED');
    cases.push({ name: 'clean single (trip, receipt + payment + line + rejected resubmission)', ids: [earlier.id, ...(await tripPayment(b, ref, 100_000, { receiptAmount: 100_000 }))], expected: 'reliably_matched' });
  }
  // (a) ticket payment: ledger line only (no Payment row for tickets).
  {
    const r = await registration();
    cases.push({ name: 'clean single (ticket ledger line)', ids: [await line({ amount: 100_000, ref: `BT ${tag} TIX-01`, method: 'BANK_TRANSFER', registrationId: r })], expected: 'reliably_matched' });
  }
  // (a) receipt with a reference that never became a payment.
  {
    const b = await booking('APPLIED');
    cases.push({ name: 'receipt only (submitted, not yet decided)', ids: [(await receipt(b, `QK${tag}RCP1`, 40_000, 'SUBMITTED')).id], expected: 'reliably_matched' });
  }
  // (a) a refunded payment on its own keeps a key (as the current code does), so the reference stays blocked.
  {
    const b = await booking('REFUNDED');
    cases.push({ name: 'single refunded payment', ids: await tripPayment(b, `QK${tag}RFS1`, 60_000, { status: 'REFUNDED', refundedAt: new Date() }), expected: 'reliably_matched' });
  }
  // (b) exact duplicate: same booking, same amount, entered twice.
  {
    const b = await booking();
    const ref = `QK${tag}DUP1`;
    cases.push({ name: 'exact duplicate', ids: [...(await tripPayment(b, ref, 50_000)), ...(await tripPayment(b, ref, 50_000))], expected: 'duplicate', duplicateKind: 'same_target_same_amount' });
  }
  // (b) one transfer split across two bookings (today refused by P-1).
  {
    const ref = `QK${tag}SPL1`;
    cases.push({ name: 'split across two bookings', ids: [...(await tripPayment(await booking(), ref, 30_000)), ...(await tripPayment(await booking(), ref, 20_000))], expected: 'duplicate', duplicateKind: 'different_targets' });
  }
  // (b) a refunded payment whose reference was then used again on another booking.
  {
    const ref = `QK${tag}RFD1`;
    const first = await tripPayment(await booking('REFUNDED'), ref, 45_000, { status: 'REFUNDED', refundedAt: new Date() });
    cases.push({ name: 'refund involved', ids: [...first, ...(await tripPayment(await booking(), ref, 45_000))], expected: 'duplicate', duplicateKind: 'refund_or_cancel_involved' });
  }
  // (b) a cancelled ticket line and a live one with the same reference.
  {
    const ref = `BT${tag}CXL1`;
    const cancelled = await line({ amount: 25_000, ref, method: 'BANK_TRANSFER', status: 'CANCELLED', registrationId: await registration('CANCELLED') });
    const live = await line({ amount: 25_000, ref, method: 'BANK_TRANSFER', status: 'VERIFIED', registrationId: await registration() });
    cases.push({ name: 'cancelled line involved', ids: [cancelled, live], expected: 'duplicate', duplicateKind: 'refund_or_cancel_involved' });
  }
  // (b) a legacy row whose reference is already keyed on a newer payment.
  {
    const ref = `QK${tag}KEY1`;
    const legacy = await tripPayment(await booking(), ref, 35_000);
    const b = await booking();
    const keyedPayment = await payment(b, ref, 35_000, { refKey: `MOBILE_MONEY:${ref}` });
    const keyedLine = await line({ amount: 35_000, ref, bookingId: b, paymentId: keyedPayment, refKey: `MOBILE_MONEY:${ref}`, status: 'PENDING' });
    cases.push({ name: 'collides with an already-keyed payment', ids: legacy, keyedIds: [keyedPayment, keyedLine], expected: 'duplicate', duplicateKind: 'different_targets' });
  }
  // (c) junk references.
  {
    const b = await booking();
    const p = await payment(b, 'N/A', 15_000);
    const l = await line({ amount: 15_000, ref: 'N/A', bookingId: b, paymentId: p, status: 'PENDING' });
    cases.push({ name: 'junk reference "N/A" (payment + line)', ids: [p, l], expected: 'ambiguous', reason: 'junk_reference' });
    cases.push({ name: 'junk reference "cash" (ticket line)', ids: [await line({ amount: 10_000, ref: 'cash', method: 'CASH', registrationId: await registration() })], expected: 'ambiguous', reason: 'junk_reference' });
    cases.push({ name: 'too-short reference "A1" (ticket line)', ids: [await line({ amount: 10_000, ref: 'A1', method: 'CASH', registrationId: await registration() })], expected: 'ambiguous', reason: 'junk_reference' });
  }
  // (c) normalisation collision: raw text differs only by spaces/dashes.
  {
    cases.push({
      name: 'spacing-only collision',
      ids: [...(await tripPayment(await booking(), `QK7 ${tag} 77`, 22_000)), ...(await tripPayment(await booking(), `QK7-${tag}-77`, 22_000))],
      expected: 'ambiguous',
      reason: 'normalisation_collision',
    });
  }
  // (c) the same reference recorded as mobile money on a trip and as a bank transfer on a ticket.
  {
    const ref = `XM${tag}0001`;
    const trip = await tripPayment(await booking(), ref, 18_000);
    const ticket = await line({ amount: 18_000, ref, method: 'BANK_TRANSFER', registrationId: await registration() });
    cases.push({ name: 'cross-method collision', ids: [...trip, ticket], expected: 'ambiguous', reason: 'method_mismatch' });
  }
  // (c) receipt said 75,000; the payment recorded 70,000.
  {
    cases.push({ name: 'amount mismatch receipt vs payment', ids: await tripPayment(await booking(), `QK${tag}AMT1`, 70_000, { receiptAmount: 75_000 }), expected: 'ambiguous', reason: 'amount_mismatch' });
  }
  // (c) a manual payment with no ledger line.
  {
    cases.push({ name: 'missing link (payment without ledger line)', ids: await tripPayment(await booking(), `QK${tag}MIS1`, 12_000, { withLine: false }), expected: 'ambiguous', reason: 'missing_link' });
  }
  // (x) staff gave no reference: the API generated PAY-xxxxxxxx; the ledger line has none.
  {
    const b = await booking();
    const p = await payment(b, `PAY-${code(8)}`, 9_000);
    const l = await line({ amount: 9_000, ref: null, bookingId: b, paymentId: p, status: 'PENDING' });
    cases.push({ name: 'system-generated reference', ids: [p, l], expected: 'not_keyable' });
  }
  // (x) a simulated gateway payment.
  {
    cases.push({ name: 'simulated gateway payment', ids: [await payment(await booking(), `SIM-${tag}0001`, 8_000, { method: 'MOCK', provider: 'mock' })], expected: 'not_keyable' });
  }
  return { tag, cases };
}

/** Builds the fixture into a private recon database: `npx tsx tests/p1-backfill-fixture.ts file:/abs/.../prisma/recon/fixture.db` */
if (require.main === module) {
  const url = process.argv[2] ?? '';
  const file = url.replace(/^file:/, '');
  if (!url.startsWith('file:') || !path.isAbsolute(file) || !/\/prisma\/recon\/[^/]+\.db$/.test(file)) {
    console.error('Refusing: give an absolute file: URL under apps/api/prisma/recon/ (this writes synthetic rows).');
    process.exit(2);
  }
  const db = new PrismaClient({ datasources: { db: { url } } });
  buildBackfillFixture(db)
    .then(({ tag, cases }) => {
      console.log(JSON.stringify({ tag, cases }, null, 2));
    })
    .finally(() => db.$disconnect());
}
