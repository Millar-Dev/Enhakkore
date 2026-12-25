import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/**
 * Amounts and deposits, end to end (repair 1).
 *
 * Receipts carry amounts in minor units (cents). The website and the app used
 * to send the number as typed, so "250" dollars was recorded as $2.50, and
 * nothing in the request said which currency was meant. Trip deposits were
 * stored as typed too ("100" dollars became $1.00), and a deposit set in
 * shillings was applied as if it were in the booking's own currency.
 *
 * What must hold:
 *  - an amount in a currency with cents is accepted only together with that
 *    currency; one without it (an older app or an open old page) is refused
 *    with a clear message and nothing is saved; shilling requests are unchanged;
 *  - a deposit applies only to bookings in the trip's own currency. Otherwise
 *    the full price is due before the place is confirmed, nothing is
 *    converted, and confirming earlier needs bookings.confirm_unpaid and is
 *    always in the audit trail.
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const REASON = 'Agreed with the partner: balance on arrival';
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  ownerReauth = step.body.reauthToken;
});
after(async () => {
  await api.close();
});

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  return { id: created.body.id as string, token: await api.login(email, password) };
}

/** A trip of its own (so nothing here touches the seeded one), with one open departure. */
async function trip(input: { currency: string; basePrice: number; deposit: number | null; tiers?: { label: string; amount: number; currency: string }[] }) {
  const model = await prisma.trip.findUniqueOrThrow({ where: { slug: 'arusha-escape' } });
  const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = model;
  void _id; void _c; void _u;
  const made = await prisma.trip.create({
    data: { ...copy, slug: `money-${uniq()}`, title: 'Money test trip', currency: input.currency, basePrice: input.basePrice, depositAmount: input.deposit, priceTiers: JSON.stringify(input.tiers ?? []) },
  });
  const start = new Date(Date.now() + 90 * 86_400_000);
  const departure = await prisma.tripDate.create({ data: { tripId: made.id, startDate: start, endDate: new Date(start.getTime() + 3 * 86_400_000), capacity: 30, seatsBooked: 0, status: 'OPEN' } });
  return { ...made, departureId: departure.id };
}

async function apply(prefix: string, departureId: string, options: { tier?: string; travellers?: number } = {}) {
  const member = await api.register(prefix);
  const r = await api.request('POST', '/community/trips/apply', {
    token: member.token,
    body: { departureId, priceTier: options.tier ?? null, travellers: Array.from({ length: options.travellers ?? 1 }, (_, i) => ({ fullName: `Sample Traveller ${i + 1}` })), contactPhone: '+255 700 333 777' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { member, booking: await prisma.booking.findUniqueOrThrow({ where: { reference: r.body.reference } }) };
}

const sendReceipt = (token: string, reference: string, body: Record<string, unknown>) =>
  api.request('POST', `/community/applications/${reference}/receipts`, { token, body: { methodName: 'M-Pesa', transactionRef: `TX${uniq()}`, acceptedTerms: true, ...body } });
const receiptOf = (reference: string) => prisma.paymentReceipt.findUniqueOrThrow({ where: { reference } });
const decide = (id: string, body: Record<string, unknown>, token = owner) => api.request('POST', `/cc/receipts/${id}/decision`, { token, body });
const fresh = (id: string) => prisma.booking.findUniqueOrThrow({ where: { id } });
const summaryOf = async (token: string, reference: string) => (await api.request('GET', `/community/applications/${reference}/payment`, { token })).body.summary;

describe('receipts: the amount and its currency', () => {
  test('a full dollar payment is recorded as dollars from receipt to books, and confirms the place', async () => {
    const t = await trip({ currency: 'USD', basePrice: 25_000, deposit: 5_000 });
    const { member, booking } = await apply('usdfull', t.departureId);
    assert.equal(booking.totalAmount, 25_000, '$250.00');
    // What the corrected forms send for "250" typed on a dollar booking.
    const sent = await sendReceipt(member.token, booking.reference, { amount: 25_000, currency: 'USD' });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const receipt = await receiptOf(sent.body.reference);
    assert.deepEqual([receipt.amount, receipt.currency], [25_000, 'USD']);
    const ok = await decide(receipt.id, { action: 'approve', amount: 25_000, currency: 'USD', method: 'MOBILE_MONEY' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const after = await fresh(booking.id);
    assert.deepEqual([after.amountPaid, after.currency, after.status], [25_000, 'USD', 'CONFIRMED']);
    const payment = await prisma.payment.findFirstOrThrow({ where: { bookingId: booking.id } });
    assert.deepEqual([payment.amount, payment.currency], [25_000, 'USD']);
    const line = await prisma.financeTransaction.findFirstOrThrow({ where: { bookingId: booking.id, type: 'INCOME' } });
    assert.deepEqual([line.amount, line.currency, line.status], [25_000, 'USD', 'PENDING']);
  });

  test('an older app sending a dollar amount without a currency is refused, and nothing is saved', async () => {
    const t = await trip({ currency: 'USD', basePrice: 25_000, deposit: null });
    const { member, booking } = await apply('usdold', t.departureId);
    // The old forms sent "250" as typed: 250 cents, $2.50.
    const old = await sendReceipt(member.token, booking.reference, { amount: 250 });
    assert.equal(old.status, 422, JSON.stringify(old.body));
    assert.equal(old.body.error.code, 'currency_required');
    assert.match(old.body.error.message, /update the app|refresh/i);
    assert.match(old.body.error.message, /nothing (was|has been) saved/i);
    assert.equal(await prisma.paymentReceipt.count({ where: { bookingId: booking.id } }), 0);
    assert.equal((await fresh(booking.id)).paymentStatus, 'AWAITING_PAYMENT');
  });

  test('an older app sending shillings without a currency works exactly as before', async () => {
    const t = await trip({ currency: 'TZS', basePrice: 270_000, deposit: 50_000 });
    const { member, booking } = await apply('tzsold', t.departureId);
    const sent = await sendReceipt(member.token, booking.reference, { amount: 50_000 });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const receipt = await receiptOf(sent.body.reference);
    assert.deepEqual([receipt.amount, receipt.currency], [50_000, 'TZS']);
    // The old staff page also sent no currency for shillings.
    assert.equal((await decide(receipt.id, { action: 'approve', amount: 50_000 })).status, 200);
    const after = await fresh(booking.id);
    assert.deepEqual([after.amountPaid, after.status], [50_000, 'CONFIRMED'], 'the shilling deposit still confirms');
  });

  test('a receipt in a currency other than the booking’s is refused, never converted', async () => {
    const usd = await trip({ currency: 'USD', basePrice: 25_000, deposit: null });
    const a = await apply('mism1', usd.departureId);
    const wrong = await sendReceipt(a.member.token, a.booking.reference, { amount: 650_000, currency: 'TZS' });
    assert.equal(wrong.status, 422, JSON.stringify(wrong.body));
    assert.equal(wrong.body.error.code, 'currency_mismatch');
    const tzs = await trip({ currency: 'TZS', basePrice: 270_000, deposit: null });
    const b = await apply('mism2', tzs.departureId);
    const wrong2 = await sendReceipt(b.member.token, b.booking.reference, { amount: 10_000, currency: 'USD' });
    assert.equal(wrong2.status, 422, JSON.stringify(wrong2.body));
    assert.equal(wrong2.body.error.code, 'currency_mismatch');
    assert.equal(await prisma.paymentReceipt.count({ where: { bookingId: { in: [a.booking.id, b.booking.id] } } }), 0);
  });

  test('staff correcting a dollar amount must send its currency too; the wrong one is refused and nothing is recorded', async () => {
    const t = await trip({ currency: 'USD', basePrice: 25_000, deposit: null });
    const { member, booking } = await apply('usdstaff', t.departureId);
    // A receipt saved by the old form: $2.50 for a $250 payment. It stays as it is until staff correct it.
    const receipt = await prisma.paymentReceipt.create({ data: { reference: `RCP-${uniq().toUpperCase()}`, bookingId: booking.id, userId: member.id, amount: 250, currency: 'USD', methodName: 'M-Pesa', transactionRef: `TX${uniq()}` } });
    const bare = await decide(receipt.id, { action: 'approve', amount: 250 });
    assert.equal(bare.status, 422, JSON.stringify(bare.body));
    assert.equal(bare.body.error.code, 'currency_required');
    const wrong = await decide(receipt.id, { action: 'approve', amount: 250, currency: 'TZS' });
    assert.equal(wrong.status, 422);
    assert.equal(wrong.body.error.code, 'currency_mismatch');
    const untouched = await receiptOf(receipt.reference);
    assert.deepEqual([untouched.status, untouched.amount], ['SUBMITTED', 250]);
    assert.equal((await fresh(booking.id)).amountPaid, 0);
    const right = await decide(receipt.id, { action: 'approve', amount: 25_000, currency: 'usd' });
    assert.equal(right.status, 200, JSON.stringify(right.body));
    assert.equal((await fresh(booking.id)).amountPaid, 25_000);
  });

  test('a payment recorded by staff in dollars keeps its cents; more decimals than the currency has are refused', async () => {
    const t = await trip({ currency: 'USD', basePrice: 25_050, deposit: null });
    const { booking } = await apply('usdcents', t.departureId);
    const url = `/cc/applications/${booking.id}/payments`;
    const bad = await api.request('POST', url, { token: owner, body: { amount: 250.505, currency: 'USD', method: 'CASH', note: 'Paid by the traveller at the office desk.' } });
    assert.equal(bad.status, 422);
    const ok = await api.request('POST', url, { token: owner, body: { amount: 250.5, currency: 'USD', method: 'BANK_TRANSFER', reference: `BK${uniq()}` } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual([ok.body.amountPaid, ok.body.status], [25_050, 'CONFIRMED']);
  });
});

describe('the deposit typed by an administrator', () => {
  test('is stored in the trip’s currency like the price: 100 dollars is $100.00, 50.50 keeps its cents, shillings are unchanged', async () => {
    const usd = await trip({ currency: 'USD', basePrice: 25_000, deposit: null });
    const save = (id: string, body: Record<string, unknown>) => api.request('PATCH', `/cc/r/trips/${id}`, { token: owner, body });
    const whole = await save(usd.id, { depositAmount: 100, basePrice: 250 });
    assert.equal(whole.status, 200, JSON.stringify(whole.body));
    let row = await prisma.trip.findUniqueOrThrow({ where: { id: usd.id } });
    assert.deepEqual([row.depositAmount, row.basePrice], [10_000, 25_000]);
    assert.equal((await save(usd.id, { depositAmount: 50.5 })).status, 200);
    row = await prisma.trip.findUniqueOrThrow({ where: { id: usd.id } });
    assert.equal(row.depositAmount, 5_050);
    // The form shows what was typed, so saving it again changes nothing.
    const form = await api.request('GET', `/cc/r/trips/${usd.id}`, { token: owner });
    assert.equal(form.body.values.depositAmount, 50.5);

    const tzs = await trip({ currency: 'TZS', basePrice: 270_000, deposit: null });
    assert.equal((await save(tzs.id, { depositAmount: 5_000 })).status, 200);
    assert.equal((await prisma.trip.findUniqueOrThrow({ where: { id: tzs.id } })).depositAmount, 5_000);
    // Leaving it empty still means "no deposit".
    assert.equal((await save(tzs.id, { depositAmount: '' })).status, 200);
    assert.equal((await prisma.trip.findUniqueOrThrow({ where: { id: tzs.id } })).depositAmount, null);
  });

  test('ambiguous or impossible amounts are refused with a reason instead of being guessed', async () => {
    const usd = await trip({ currency: 'USD', basePrice: 25_000, deposit: 5_000 });
    const tzs = await trip({ currency: 'TZS', basePrice: 270_000, deposit: 5_000 });
    const cases: [string, unknown][] = [[usd.id, '250,50'], [usd.id, '1.250'], [usd.id, 'abc'], [usd.id, -5], [usd.id, 10.005], [tzs.id, 5000.5], [tzs.id, '5000.50']];
    for (const [id, value] of cases) {
      const r = await api.request('PATCH', `/cc/r/trips/${id}`, { token: owner, body: { depositAmount: value } });
      assert.equal(r.status, 422, `${value} → ${r.status}`);
      assert.ok(r.body.error.fields.depositAmount, `${value}: the field is named`);
    }
    assert.equal((await prisma.trip.findUniqueOrThrow({ where: { id: usd.id } })).depositAmount, 5_000);
    assert.equal((await prisma.trip.findUniqueOrThrow({ where: { id: tzs.id } })).depositAmount, 5_000);
    // Written the usual ways, it is accepted.
    for (const [id, value, stored] of [[usd.id, '1,250.50', 125_050], [tzs.id, '150 000', 150_000], [tzs.id, '150,000', 150_000]] as const) {
      const r = await api.request('PATCH', `/cc/r/trips/${id}`, { token: owner, body: { depositAmount: value } });
      assert.equal(r.status, 200, `${value} → ${JSON.stringify(r.body)}`);
      assert.equal((await prisma.trip.findUniqueOrThrow({ where: { id } })).depositAmount, stored);
    }
  });

  test('a dollar deposit on a dollar trip confirms the place once it is covered, and not before', async () => {
    const t = await trip({ currency: 'USD', basePrice: 25_000, deposit: 5_000 });
    const { member, booking } = await apply('usddep', t.departureId, { travellers: 2 });
    const summary = await summaryOf(member.token, booking.reference);
    assert.deepEqual([summary.total, summary.deposit, summary.depositOutstanding, summary.currency], [50_000, 10_000, 10_000, 'USD']);
    const url = `/cc/applications/${booking.id}/payments`;
    const part = await api.request('POST', url, { token: owner, body: { amount: 99.99, currency: 'USD', method: 'CASH', note: 'Paid by the traveller at the office desk.' } });
    assert.equal(part.body.status, 'APPLIED', JSON.stringify(part.body).slice(0, 200));
    const rest = await api.request('POST', url, { token: owner, body: { amount: 0.01, currency: 'USD', method: 'CASH', note: 'Paid by the traveller at the office desk.' } });
    assert.equal(rest.body.status, 'CONFIRMED');
  });
});

describe('a booking in another currency than the trip’s deposit', () => {
  // The trip is priced in shillings with a 5,000-shilling deposit; the visitor price is $250.
  const mixed = () => trip({ currency: 'TZS', basePrice: 270_000, deposit: 5_000, tiers: [{ label: 'International visitor', amount: 25_000, currency: 'USD' }] });

  test('has no deposit: the full price is due, in every place it is shown', async () => {
    const t = await mixed();
    const { member, booking } = await apply('mixsum', t.departureId, { tier: 'International visitor' });
    assert.equal(booking.currency, 'USD');
    const summary = await summaryOf(member.token, booking.reference);
    // The old rule read 5,000 shillings as 5,000 cents: a $50.00 "deposit" nobody set.
    assert.deepEqual([summary.deposit, summary.depositOutstanding, summary.outstanding, summary.fullPaymentRequired], [null, null, 25_000, true]);
    const page = await api.request('GET', `/community/applications/${booking.reference}`, { token: member.token });
    assert.equal(page.body.paymentSummary.deposit, null);
    assert.equal(page.body.paymentSummary.fullPaymentRequired, true);
    // "My payments" lists approved bookings; there the whole price is due, not a deposit.
    await prisma.booking.update({ where: { id: booking.id }, data: { status: 'PENDING_PAYMENT' } });
    const pays = await api.request('GET', '/account/payments', { token: member.token });
    assert.equal(pays.status, 200, JSON.stringify(pays.body));
    const due = pays.body.due.find((row: any) => row.bookingReference === booking.reference);
    assert.deepEqual([due.kind, due.amount, due.currency], ['Balance due', 25_000, 'USD']);
    const sent = await sendReceipt(member.token, booking.reference, { amount: 5_000, currency: 'USD' });
    assert.equal(sent.status, 201);
    const staff = await api.request('GET', `/cc/receipts?reference=${sent.body.reference}`, { token: owner });
    assert.equal(staff.body.items[0].booking.summary.deposit, null);
  });

  test('approving a part payment records it but does not confirm; the rest of the price does', async () => {
    const t = await mixed();
    const { member, booking } = await apply('mixrcpt', t.departureId, { tier: 'International visitor' });
    const first = await sendReceipt(member.token, booking.reference, { amount: 5_000, currency: 'USD' });
    const one = await decide((await receiptOf(first.body.reference)).id, { action: 'approve', amount: 5_000, currency: 'USD' });
    assert.equal(one.status, 200, JSON.stringify(one.body));
    let now = await fresh(booking.id);
    assert.deepEqual([now.amountPaid, now.status], [5_000, 'APPLIED'], '$50 of $250 must not confirm');
    const second = await sendReceipt(member.token, booking.reference, { amount: 20_000, currency: 'USD' });
    assert.equal((await decide((await receiptOf(second.body.reference)).id, { action: 'approve' })).status, 200);
    now = await fresh(booking.id);
    assert.deepEqual([now.amountPaid, now.status], [25_000, 'CONFIRMED']);
  });

  test('a payment recorded by staff follows the same rule', async () => {
    const t = await mixed();
    const { booking } = await apply('mixstaff', t.departureId, { tier: 'International visitor' });
    const url = `/cc/applications/${booking.id}/payments`;
    const part = await api.request('POST', url, { token: owner, body: { amount: 50, currency: 'USD', method: 'CASH', note: 'Paid by the traveller at the office desk.' } });
    assert.deepEqual([part.status, part.body.status], [200, 'APPLIED']);
    const rest = await api.request('POST', url, { token: owner, body: { amount: 200, currency: 'USD', method: 'CASH', note: 'Paid by the traveller at the office desk.' } });
    assert.deepEqual([rest.status, rest.body.status], [200, 'CONFIRMED']);
  });

  test('confirming before the full price is paid needs the special permission, and is always in the audit trail', async () => {
    const t = await mixed();
    const { booking } = await apply('mixover', t.departureId, { tier: 'International visitor' });
    const pay = await api.request('POST', `/cc/applications/${booking.id}/payments`, { token: owner, body: { amount: 50, currency: 'USD', method: 'CASH', note: 'Paid by the traveller at the office desk.' } });
    assert.equal(pay.status, 200);
    const confirm = (token: string) => api.request('POST', `/cc/applications/${booking.id}/decision`, { token, body: { action: 'confirm', reason: REASON } });

    const clerk = await staffWith('mix-clerk', ['bookings.view', 'bookings.edit']);
    const refused = await confirm(clerk.token);
    assert.equal(refused.status, 403, JSON.stringify(refused.body));
    assert.equal(refused.body.error.code, 'confirm_unpaid_forbidden');
    assert.equal((await fresh(booking.id)).status, 'APPLIED');

    const lead = await staffWith('mix-lead', ['bookings.view', 'bookings.edit', 'bookings.confirm_unpaid']);
    const before = Date.now();
    const ok = await confirm(lead.token);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await fresh(booking.id)).status, 'CONFIRMED');
    const entries = await prisma.auditLog.findMany({ where: { entityType: 'applications', entityId: booking.id, actorId: lead.id } });
    assert.equal(entries.length, 1, 'one entry for one override');
    const entry = entries[0]!;
    assert.equal(entry.sensitive, true);
    assert.match(entry.actorName ?? '', /Staff mix-lead/);
    assert.match(entry.summary, /^Confirmed application .* WITHOUT FULL PAYMENT$/);
    assert.ok(entry.createdAt.getTime() >= before - 1000 && entry.createdAt.getTime() <= Date.now() + 1000, 'when');
    assert.deepEqual(JSON.parse(entry.before!), { status: 'APPLIED', amountPaid: 5_000, due: 25_000, currency: 'USD', depositCurrency: 'TZS' });
    const detail = JSON.parse(entry.after!);
    assert.deepEqual([detail.status, detail.reason, detail.confirmedWithoutPayment], ['CONFIRMED', REASON, true]);
  });
});
