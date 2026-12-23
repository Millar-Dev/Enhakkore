import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { UPLOAD_RULES } from '../src/services/storage';
import { isRefKeyViolation, normalizeTransactionRef, paymentRefKey, withReferenceGuard } from '../src/services/paymentRefs';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/**
 * P-1: one bank or M-Pesa transaction must count as one payment.
 *
 * Before the fix (audit sec-final-payments "EXPLOIT" tests, reproduced in the
 * first two tests below on the old code): the same transaction reference could
 * be submitted on two bookings, or twice on one, and staff approving both
 * recorded two payments and two ledger income lines from one transfer.
 *
 * Now the reference is normalised (upper-case, spaces and dashes removed) and
 * keyed with the method under a unique index on Payment.refKey and on the
 * ledger line (FinanceTransaction.refKey, which also covers ticket payments).
 */

const isPostgres = /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? '');
let api: Api;
let owner: string;
let ownerReauth: string;
let tripId: string;
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  ownerReauth = step.body.reauthToken;
  tripId = (await prisma.trip.findUniqueOrThrow({ where: { slug: 'arusha-escape' } })).id;
});
after(async () => {
  await api.close();
});

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`.toLowerCase();
  const created = await api.request('POST', '/cc/people/staff', { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  return { id: created.body.id as string, token: await api.login(email, password) };
}

async function departure(capacity = 30) {
  const start = new Date(Date.now() + (60 + Math.floor(Math.random() * 300)) * 86_400_000);
  return prisma.tripDate.create({ data: { tripId, startDate: start, endDate: new Date(start.getTime() + 3 * 86_400_000), capacity, seatsBooked: 0, status: 'OPEN' } });
}

const apply = (token: string, departureId: string) =>
  api.request('POST', '/community/trips/apply', { token, body: { departureId, travellers: [{ fullName: 'P1 Ref Traveller' }], contactPhone: '+255 700 333 444' } });

const receipt = (token: string, ref: string, amount: number, transactionRef?: string, extra: Record<string, unknown> = {}) =>
  api.request('POST', `/community/applications/${ref}/receipts`, { token, body: { amount, methodName: 'M-Pesa', ...(transactionRef !== undefined ? { transactionRef } : {}), acceptedTerms: true, ...extra } });

const receiptId = async (reference: string) => (await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference } })).id;
const approve = async (token: string, reference: string, body: Record<string, unknown> = {}) =>
  api.request('POST', `/cc/receipts/${await receiptId(reference)}/decision`, { token, body: { action: 'approve', ...body } });

async function applied(prefix: string, dep: { id: string }) {
  const member = await api.register(prefix);
  const r = await apply(member.token, dep.id);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: r.body.reference } });
  return { member, booking };
}

const ledgerFor = (norm: string) => prisma.financeTransaction.count({ where: { refKey: { endsWith: `:${norm}` } } });
const paymentsFor = (norm: string) => prisma.payment.count({ where: { refKey: { endsWith: `:${norm}` } } });

describe('P-1: normalisation', () => {
  test('case, spaces and dashes do not make a different reference', () => {
    assert.equal(normalizeTransactionRef(' qx-12 ab–cd '), 'QX12ABCD');
    assert.equal(paymentRefKey('MOBILE_MONEY', 'qx 12-AB–cd'), 'MOBILE_MONEY:QX12ABCD');
    assert.equal(paymentRefKey('CASH', '  - '), null);
    assert.equal(paymentRefKey('CASH', undefined), null);
  });
});

describe('P-1: regression of the audit exploits (now refused)', () => {
  test('the SAME transaction reference on two bookings: second receipt is flagged, its approval is refused (one payment, one ledger line)', async () => {
    const dep = await departure();
    const a = await applied('p1refA', dep);
    const b = await applied('p1refB', dep);
    const tx = `MPESA${uniq()}`;
    const sa = await receipt(a.member.token, a.booking.reference, 5000, tx);
    const sb = await receipt(b.member.token, b.booking.reference, 5000, tx.toLowerCase());
    assert.equal(sa.status, 201);
    assert.equal(sa.body.duplicateReference, false);
    assert.equal(sb.status, 201, 'a second open receipt with the same reference is accepted…');
    assert.equal(sb.body.duplicateReference, true, '…but flagged');
    const da = await approve(owner, sa.body.reference);
    assert.equal(da.status, 200, JSON.stringify(da.body));
    const db = await approve(owner, sb.body.reference);
    assert.equal(db.status, 409, JSON.stringify(db.body));
    assert.equal(db.body.error.code, 'reference_used');
    assert.equal(db.body.error.message, 'This transaction reference has already been used for a payment.');
    assert.equal(await paymentsFor(tx), 1);
    assert.equal(await ledgerFor(tx), 1);
    assert.equal(await prisma.financeTransaction.count({ where: { reference: { in: [tx, tx.toLowerCase()] } } }), 1);
    const bookingB = await prisma.booking.findUniqueOrThrow({ where: { id: b.booking.id } });
    assert.equal(bookingB.amountPaid, 0, 'nothing counted on the second booking');
    assert.equal(await prisma.payment.count({ where: { bookingId: b.booking.id } }), 0);
    assert.equal((await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: sb.body.reference } })).status, 'SUBMITTED', 'the duplicate stays open for the team to reject');
  });

  test('the same transaction reference twice on ONE booking: counted once', async () => {
    const dep = await departure();
    const m = await applied('p1refSame', dep);
    const tx = `MPESA${uniq()}`;
    const s1 = await receipt(m.member.token, m.booking.reference, 2000, tx);
    const s2 = await receipt(m.member.token, m.booking.reference, 2000, `${tx.slice(0, 4)} ${tx.slice(4)}`);
    assert.equal(s1.status, 201);
    assert.equal(s2.status, 201);
    assert.equal(s2.body.duplicateReference, true);
    assert.equal((await approve(owner, s1.body.reference)).status, 200);
    const d2 = await approve(owner, s2.body.reference);
    assert.equal(d2.status, 409);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { id: m.booking.id } });
    assert.equal(booking.amountPaid, 2000, 'one bank transaction counted once');
    assert.equal(await ledgerFor(tx), 1);
  });
});

describe('P-1: submission, manual payments and tickets', () => {
  test('a receipt quoting a reference already on an approved payment is refused at submission, whatever the spacing or case', async () => {
    const dep = await departure();
    const a = await applied('p1refSub', dep);
    const b = await applied('p1refSub2', dep);
    const tx = `QX${uniq()}`;
    const sa = await receipt(a.member.token, a.booking.reference, 1000, tx);
    assert.equal((await approve(owner, sa.body.reference)).status, 200);
    for (const variant of [tx, tx.toLowerCase(), `${tx.slice(0, 3)}-${tx.slice(3)}`, ` ${tx.slice(0, 2)} ${tx.slice(2)} `]) {
      const again = await receipt(b.member.token, b.booking.reference, 1000, variant);
      assert.equal(again.status, 409, `${variant}: ${JSON.stringify(again.body)}`);
      assert.equal(again.body.error.code, 'reference_used');
      assert.match(again.body.error.message, /already been used for a payment/);
    }
    assert.equal(await prisma.paymentReceipt.count({ where: { bookingId: b.booking.id } }), 0);
  });

  test('a manual trip payment re-using a receipt reference (other method, other spacing) is refused and rolled back', async () => {
    const dep = await departure();
    const a = await applied('p1refMan', dep);
    const b = await applied('p1refMan2', dep);
    const tx = `BK${uniq()}`;
    const sa = await receipt(a.member.token, a.booking.reference, 1000, tx);
    assert.equal((await approve(owner, sa.body.reference)).status, 200);
    const before = await prisma.financeTransaction.count();
    const dup = await api.request('POST', `/cc/applications/${b.booking.id}/payments`, { token: owner, body: { amount: 10, method: 'BANK_TRANSFER', reference: tx.toLowerCase().replace(/(..)/, '$1 ') } });
    assert.equal(dup.status, 409, JSON.stringify(dup.body));
    assert.equal(dup.body.error.code, 'reference_used');
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: b.booking.id } })).amountPaid, 0);
    assert.equal(await prisma.financeTransaction.count(), before, 'no ledger line written');
    // Two manual payments on one booking with the same reference: the second is refused.
    const ref2 = `CASH${uniq()}`;
    const p1 = await api.request('POST', `/cc/applications/${b.booking.id}/payments`, { token: owner, body: { amount: 10, method: 'CASH', note: 'Paid by the traveller at the office desk.', reference: ref2, confirmWhenPaid: false } });
    assert.equal(p1.status, 200, JSON.stringify(p1.body));
    const p2 = await api.request('POST', `/cc/applications/${b.booking.id}/payments`, { token: owner, body: { amount: 10, method: 'CASH', note: 'Paid by the traveller at the office desk.', reference: ref2, confirmWhenPaid: false } });
    assert.equal(p2.status, 409);
    const payment = await prisma.payment.findFirstOrThrow({ where: { bookingId: b.booking.id } });
    assert.equal(payment.refKey, `CASH:${ref2}`);
  });

  test('ticket payments: a reference used on a trip, or on another ticket, is refused (key on the ledger line)', async () => {
    const host = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } });
    const slug = `p1ref-evt-${uniq().toLowerCase()}`;
    const event = await prisma.event.create({ data: { slug, title: 'P1 ref event', description: 'x', startsAt: new Date(Date.now() + 9 * 86_400_000), status: 'PUBLISHED', managerId: host.id, registrationMode: 'ENHAKKORE', capacity: 50 } });
    const ticket = await prisma.eventTicket.create({ data: { eventId: event.id, name: 'Paid', price: 1000, currency: 'TZS', active: true, capacity: 50 } });
    const registrations: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const m = await api.register(`p1reftk${i}`);
      const r = await api.request('POST', `/community/events/${slug}/register`, { token: m.token, body: { ticketId: ticket.id, quantity: 1, name: `Ref Buyer ${i}`, phone: `+2557130${String(10000 + i)}` } });
      assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
      registrations.push((await prisma.eventRegistration.findFirstOrThrow({ where: { eventId: event.id, userId: m.id } })).id);
    }
    // A reference already used on a trip receipt.
    const dep = await departure();
    const a = await applied('p1refTk', dep);
    const tripRef = `TT${uniq()}`;
    const sa = await receipt(a.member.token, a.booking.reference, 1000, tripRef);
    assert.equal((await approve(owner, sa.body.reference)).status, 200);
    const cross = await api.request('POST', `/cc/registrations/${registrations[0]}/payments`, { token: owner, body: { amount: 1000, method: 'MOBILE_MONEY', reference: tripRef } });
    assert.equal(cross.status, 409, JSON.stringify(cross.body));
    // Ticket vs ticket.
    const tkRef = `TK-${uniq()}`;
    const first = await api.request('POST', `/cc/registrations/${registrations[1]}/payments`, { token: owner, body: { amount: 1000, method: 'MOBILE_MONEY', reference: tkRef } });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const line = await prisma.financeTransaction.findFirstOrThrow({ where: { registrationId: registrations[1] } });
    assert.equal(line.refKey, `MOBILE_MONEY:${tkRef.replace('-', '')}`);
    const second = await api.request('POST', `/cc/registrations/${registrations[2]}/payments`, { token: owner, body: { amount: 1000, method: 'MOBILE_MONEY', reference: tkRef.toLowerCase() } });
    assert.equal(second.status, 409);
    const reg2 = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: registrations[2] } });
    assert.equal(reg2.amountPaid, 0);
    assert.equal(reg2.status, 'PENDING_PAYMENT');
    assert.equal(await prisma.financeTransaction.count({ where: { registrationId: registrations[2] } }), 0);
    // And a trip receipt quoting a ticket's reference is refused at submission.
    const b = await applied('p1refTk2', dep);
    const back = await receipt(b.member.token, b.booking.reference, 1000, tkRef);
    assert.equal(back.status, 409);
  });

  test('a payment recorded before the key existed (refKey NULL) still blocks the same reference', async () => {
    const dep = await departure();
    const a = await applied('p1refLegacy', dep);
    const legacyRef = `LEGACY${uniq()}`;
    await prisma.payment.create({ data: { bookingId: a.booking.id, method: 'MOBILE_MONEY', provider: 'manual', providerRef: legacyRef, amount: 10, currency: a.booking.currency, status: 'SUCCEEDED', simulated: false } });
    const b = await applied('p1refLegacy2', dep);
    const r = await receipt(b.member.token, b.booking.reference, 1000, `${legacyRef.slice(0, 3)} ${legacyRef.slice(3)}`.toLowerCase());
    assert.equal(r.status, 409, JSON.stringify(r.body));
  });
});

describe('P-1: admin view', () => {
  test('the receipts list marks a duplicate reference and points to the other receipt, then to the payment once approved', async () => {
    const dep = await departure();
    const a = await applied('p1refAdm', dep);
    const b = await applied('p1refAdm2', dep);
    const tx = `ADM${uniq()}`;
    const sa = await receipt(a.member.token, a.booking.reference, 1000, tx);
    const sb = await receipt(b.member.token, b.booking.reference, 1000, `${tx.toLowerCase()}`);
    const list = await api.request('GET', `/cc/receipts?pageSize=100&status=SUBMITTED`, { token: owner });
    assert.equal(list.status, 200);
    const rowA = list.body.items.find((row: any) => row.reference === sa.body.reference);
    const rowB = list.body.items.find((row: any) => row.reference === sb.body.reference);
    assert.equal(rowA.duplicateOf.kind, 'receipt');
    assert.equal(rowA.duplicateOf.reference, sb.body.reference);
    assert.equal(rowB.duplicateOf.kind, 'receipt');
    assert.equal(rowB.duplicateOf.reference, sa.body.reference);
    assert.equal(rowB.duplicateOf.bookingReference, a.booking.reference);
    assert.equal((await approve(owner, sa.body.reference)).status, 200);
    const single = await api.request('GET', `/cc/receipts?reference=${sb.body.reference}`, { token: owner });
    assert.equal(single.body.items.length, 1);
    assert.equal(single.body.items[0].duplicateOf.kind, 'payment');
    assert.equal(single.body.items[0].duplicateOf.bookingReference, a.booking.reference);
    assert.equal(single.body.items[0].duplicateOf.receiptReference, sa.body.reference);
    const approvedA = await api.request('GET', `/cc/receipts?reference=${sa.body.reference}`, { token: owner });
    assert.equal(approvedA.body.items[0].duplicateOf?.kind, 'receipt', 'its own payment does not count; the other open receipt does');
    // A unique reference has no badge.
    const c = await applied('p1refAdm3', dep);
    const sc = await receipt(c.member.token, c.booking.reference, 1000, `UNIQ${uniq()}`);
    const lone = await api.request('GET', `/cc/receipts?reference=${sc.body.reference}`, { token: owner });
    assert.equal(lone.body.items[0].duplicateOf, null);
  });

  test('members and staff without bookings.edit cannot approve; a member cannot read the receipts list', async () => {
    const dep = await departure();
    const a = await applied('p1refAuth', dep);
    const sa = await receipt(a.member.token, a.booking.reference, 1000, `AUTH${uniq()}`);
    const viewer = await staffWith('p1ref-view', ['bookings.view']);
    assert.ok([401, 403].includes((await approve(a.member.token, sa.body.reference)).status));
    assert.equal((await approve(viewer.token, sa.body.reference)).status, 403);
    assert.ok([401, 403].includes((await api.request('GET', '/cc/receipts', { token: a.member.token })).status));
    const manual = await api.request('POST', `/cc/applications/${a.booking.id}/payments`, { token: viewer.token, body: { amount: 10, method: 'CASH', note: 'Paid by the traveller at the office desk.', reference: 'X1' } });
    assert.equal(manual.status, 403);
  });
});

describe('P-1: legitimate use', () => {
  test('a valid receipt, a file-only receipt (its reference typed by staff) and repeated reference-less manual payments all still work', async () => {
    const dep = await departure();
    const a = await applied('p1refOk', dep);
    const ok = await receipt(a.member.token, a.booking.reference, 1000, `OK${uniq()}`);
    assert.equal(ok.status, 201);
    assert.equal((await approve(owner, ok.body.reference)).status, 200);
    const file = await receipt(a.member.token, a.booking.reference, 1000, undefined, { fileAssetId: `${UPLOAD_RULES.PAYMENT_RECEIPT.folder}/${a.member.id}/p1-${uniq()}`, fileFormat: 'jpg' });
    assert.equal(file.status, 201, JSON.stringify(file.body));
    assert.equal(file.body.duplicateReference, false);
    // Repair 2 (P-15): whoever approves a receipt that names no transaction types the one they checked it against.
    const bare = await approve(owner, file.body.reference);
    assert.deepEqual([bare.status, bare.body.error?.code], [422, 'reference_required']);
    const typed = `FILE${uniq()}`;
    const row = await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: file.body.reference } });
    const checked = await api.request('POST', `/cc/receipts/${row.id}/decision`, { token: owner, body: { action: 'approve', transactionRef: typed } });
    assert.equal(checked.status, 200, JSON.stringify(checked.body));
    const payments = await prisma.payment.findMany({ where: { bookingId: a.booking.id }, orderBy: { createdAt: 'asc' } });
    assert.equal(payments.length, 2);
    assert.ok(payments[0]!.refKey);
    assert.equal(payments[1]!.providerRef, typed);
    assert.ok(payments[1]!.refKey);
    for (let i = 0; i < 2; i += 1) {
      const r = await api.request('POST', `/cc/applications/${a.booking.id}/payments`, { token: owner, body: { amount: 1, method: 'CASH', note: 'Paid by the traveller at the office desk.', confirmWhenPaid: false } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    assert.equal(await prisma.payment.count({ where: { bookingId: a.booking.id } }), 4);
  });
});

describe('P-1: concurrency', () => {
  test('the unique index itself refuses a second key and rolls the whole money transaction back (no total change, no ledger line)', async () => {
    const dep = await departure();
    const a = await applied('p1refIdx', dep);
    const key = `MOBILE_MONEY:IDX${uniq()}`;
    await prisma.payment.create({ data: { bookingId: a.booking.id, method: 'MOBILE_MONEY', provider: 'manual', amount: 1, currency: a.booking.currency, status: 'SUCCEEDED', simulated: false, refKey: key } });
    const linesBefore = await prisma.financeTransaction.count({ where: { bookingId: a.booking.id } });
    let caught: unknown;
    try {
      // Written the way the routes write money, but without the friendly pre-check.
      await withReferenceGuard(() =>
        prisma.$transaction(async (tx) => {
          await tx.booking.update({ where: { id: a.booking.id }, data: { amountPaid: { increment: 500 } } });
          await tx.financeTransaction.create({ data: { type: 'INCOME', date: new Date(), amount: 500, currency: a.booking.currency, category: 'TRIP_BOOKING', bookingId: a.booking.id, refKey: `${key}-LEDGER` } });
          await tx.payment.create({ data: { bookingId: a.booking.id, method: 'MOBILE_MONEY', provider: 'manual', amount: 500, currency: a.booking.currency, status: 'SUCCEEDED', simulated: false, refKey: key } });
        }),
      );
    } catch (error) {
      caught = error;
    }
    assert.equal((caught as { status?: number })?.status, 409);
    assert.equal((caught as { code?: string })?.code, 'reference_used');
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: a.booking.id } })).amountPaid, 0);
    assert.equal(await prisma.financeTransaction.count({ where: { bookingId: a.booking.id } }), linesBefore);
    // Several NULL keys are allowed (rows from before the key, gateway payments).
    await prisma.payment.create({ data: { bookingId: a.booking.id, method: 'MOCK', amount: 1, currency: a.booking.currency } });
    await prisma.payment.create({ data: { bookingId: a.booking.id, method: 'MOCK', amount: 1, currency: a.booking.currency } });
    assert.equal(isRefKeyViolation({ code: 'P2002', meta: { target: ['refKey'] } }), true);
    assert.equal(isRefKeyViolation({ code: 'P2002', meta: { target: ['slug'] } }), false);
  });

  test(`two staff approving two receipts with the same reference at the same moment → exactly one payment and one ledger line (${isPostgres ? 'PostgreSQL' : 'SQLite'})`, async () => {
    const staffA = await staffWith('p1ref-ca', ['bookings.view', 'bookings.edit']);
    const staffB = await staffWith('p1ref-cb', ['bookings.view', 'bookings.edit']);
    const rounds = isPostgres ? 8 : 3;
    for (let round = 0; round < rounds; round += 1) {
      const dep = await departure();
      const a = await applied(`p1refRaceA${round}`, dep);
      const b = await applied(`p1refRaceB${round}`, dep);
      const tx = `RACE${uniq()}`;
      const sa = await receipt(a.member.token, a.booking.reference, 3000, tx);
      const sb = await receipt(b.member.token, b.booking.reference, 3000, tx.toLowerCase());
      assert.equal(sa.status, 201);
      assert.equal(sb.status, 201);
      const [ia, ib] = [await receiptId(sa.body.reference), await receiptId(sb.body.reference)];
      const results = await Promise.all([
        api.request('POST', `/cc/receipts/${ia}/decision`, { token: staffA.token, body: { action: 'approve' } }),
        api.request('POST', `/cc/receipts/${ib}/decision`, { token: staffB.token, body: { action: 'approve', method: 'BANK_TRANSFER' } }),
        api.request('POST', `/cc/receipts/${ib}/decision`, { token: owner, body: { action: 'approve' } }),
      ]);
      const statuses = results.map((r) => r.status);
      console.log(`[p1-payment-refs] round ${round}: ${statuses.join(',')} codes=${results.map((r) => r.body?.error?.code ?? '-').join(',')}`);
      assert.equal(statuses.filter((s) => s === 200).length, 1, statuses.join(','));
      assert.ok(statuses.every((s) => [200, 409, 503].includes(s)), statuses.join(','));
      assert.equal(await paymentsFor(tx), 1);
      assert.equal(await ledgerFor(tx), 1);
      const paid = (await prisma.booking.findMany({ where: { id: { in: [a.booking.id, b.booking.id] } } })).reduce((sum, row) => sum + row.amountPaid, 0);
      assert.equal(paid, 3000, 'one transaction, one amount counted');
      const lines = await prisma.financeTransaction.count({ where: { bookingId: { in: [a.booking.id, b.booking.id] } } });
      assert.equal(lines, 1);
    }
  });
});
