import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { UPLOAD_RULES } from '../src/services/storage';
import { prisma } from './helpers';
import { DESK, type Desk, WHY, assertBooksAgree, audits, codes, figures, fresh, lines, notices, openDesk, uniq } from './moneyOwed';

/**
 * Money that comes in on a trip booking (repair 2, part A): what must prove it
 * (P-15), one transaction counting once however it is typed (P-21), paying too
 * much or too late (P-10), a refused receipt (P-20), and a payment that turns
 * out never to have arrived.
 */

let desk: Desk;
before(async () => {
  desk = await openDesk();
});
after(async () => {
  try {
    await assertBooksAgree();
  } finally {
    await desk.api.close();
  }
});

const sendReceipt = async (token: string, reference: string, over: Record<string, unknown> = {}) => {
  const r = await desk.api.request('POST', `/community/applications/${reference}/receipts`, { token, body: { amount: 40_000, methodName: 'M-Pesa', transactionRef: `RC${uniq()}`, acceptedTerms: true, ...over } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: r.body.reference } });
};
const decideReceipt = (staff: { token: string }, id: string, body: Record<string, unknown>) => desk.api.request('POST', `/cc/receipts/${id}/decision`, { token: staff.token, body });

describe('what a payment must carry', () => {
  test('bank, mobile money and card need the transaction reference; cash and other a written note; nothing is saved without', async () => {
    const { booking } = await desk.apply((await desk.departure()).id);
    const cases: [Record<string, unknown>, string][] = [
      [{ reference: undefined }, 'reference'],
      [{ reference: ' -- ' }, 'reference'],
      [{ method: 'BANK_TRANSFER', reference: undefined, note: DESK }, 'reference'],
      [{ method: 'CARD', reference: undefined }, 'reference'],
      [{ method: 'CASH', reference: undefined }, 'note'],
      [{ method: 'CASH', reference: undefined, note: 'ok' }, 'note'],
      [{ method: 'OTHER', reference: undefined }, 'note'],
    ];
    for (const [over, field] of cases) {
      const r = await desk.pay(desk.ann, booking.id, 10_000, over);
      assert.equal(r.status, 422, JSON.stringify(over));
      assert.ok(r.body.error.fields?.[field], `${JSON.stringify(over)} → ${JSON.stringify(r.body)}`);
    }
    assert.deepEqual([(await fresh(booking.id)).amountPaid, (await lines(booking.id, 'INCOME')).length], [0, 0]);
    assert.equal((await desk.pay(desk.ann, booking.id, 10_000, { method: 'CASH', reference: undefined, note: DESK })).status, 200);
    const entry = JSON.parse((await audits(booking.id)).at(-1)!.after!);
    assert.deepEqual([entry.note, entry.method, entry.amount], [DESK, 'CASH', 10_000]);
  });

  test('a receipt that names no transaction is approved only with the one staff found; one uploaded file proves one payment', async () => {
    const { member, booking } = await desk.apply((await desk.departure()).id);
    const file = { transactionRef: undefined, fileAssetId: `${UPLOAD_RULES.PAYMENT_RECEIPT.folder}/${member.id}/owed-${uniq()}`, fileFormat: 'jpg' };
    const first = await sendReceipt(member.token, booking.reference, file);
    assert.equal((await decideReceipt(desk.ann, first.id, { action: 'approve' })).body.error.code, 'reference_required');
    const typed = `TYPED${uniq()}`;
    assert.equal((await decideReceipt(desk.ann, first.id, { action: 'approve', transactionRef: typed })).status, 200);
    assert.equal((await prisma.paymentReceipt.findUniqueOrThrow({ where: { id: first.id } })).transactionRef, typed);
    const second = await prisma.paymentReceipt.create({ data: { reference: `RCP-${uniq().toUpperCase()}`, bookingId: booking.id, userId: member.id, amount: 40_000, currency: 'TZS', methodName: 'M-Pesa', fileAssetId: file.fileAssetId, fileFormat: 'jpg', status: 'SUBMITTED' } });
    const twice = await decideReceipt(desk.ben, second.id, { action: 'approve', transactionRef: `OTHER${uniq()}` });
    assert.deepEqual([twice.status, twice.body.error?.code], [409, 'receipt_file_used']);
    assert.equal((await fresh(booking.id)).amountPaid, 40_000);
  });

  test('two receipts with the same file approved at once: one counts', async () => {
    const { member, booking } = await desk.apply((await desk.departure()).id);
    const fileAssetId = `${UPLOAD_RULES.PAYMENT_RECEIPT.folder}/${member.id}/owed-${uniq()}`;
    const make = () => prisma.paymentReceipt.create({ data: { reference: `RCP-${uniq().toUpperCase()}`, bookingId: booking.id, userId: member.id, amount: 30_000, currency: 'TZS', methodName: 'M-Pesa', transactionRef: `F${uniq()}`, fileAssetId, fileFormat: 'jpg', status: 'SUBMITTED' } });
    const [a, b] = [await make(), await make()];
    const answers = await Promise.all([decideReceipt(desk.ann, a.id, { action: 'approve' }), decideReceipt(desk.ben, b.id, { action: 'approve' })]);
    assert.equal(answers.filter((r) => r.status === 200).length, 1, JSON.stringify(answers.map((r) => r.body)));
    assert.equal((await fresh(booking.id)).amountPaid, 30_000);
  });

  test('one transaction counts once however it is typed: dots, slashes, spaces, case, and keys stored before this rule', async () => {
    const { booking } = await desk.apply((await desk.departure({ price: 1_000_000 })).id);
    const other = await desk.apply((await desk.departure({ price: 1_000_000 })).id);
    const base = uniq().toUpperCase();
    assert.equal((await desk.pay(desk.ann, booking.id, 1_000, { reference: `QK.${base}` })).status, 200);
    for (const typed of [`QK${base}`, `qk ${base.toLowerCase()}`, `QK/${base}`, `(QK) ${base}.`, `QK_${base}`]) {
      const r = await desk.pay(desk.ben, other.booking.id, 1_000, { reference: typed });
      assert.equal(r.status, 409, `${typed} → ${r.status}`);
    }
    // A key as it was stored before: punctuation kept.
    const old = uniq().toUpperCase();
    await prisma.payment.create({ data: { bookingId: booking.id, method: 'MOBILE_MONEY', provider: 'manual', amount: 1, currency: 'TZS', status: 'SUCCEEDED', simulated: false, providerRef: `ZZ.${old}`, refKey: `MOBILE_MONEY:ZZ.${old}` } });
    assert.equal((await desk.pay(desk.ben, other.booking.id, 1_000, { reference: `ZZ${old}` })).status, 409);
    // The same for a refund's outgoing reference.
    const paid = await desk.paidBooking();
    assert.equal((await desk.refund(desk.ann, paid.booking.id, 1_000, { reference: `RF.${old}` })).status, 200);
    assert.equal((await desk.refund(desk.ann, paid.booking.id, 1_000, { reference: `RF ${old}` })).status, 409);
    // References that differ in a letter or a digit are different.
    assert.equal((await desk.pay(desk.ben, other.booking.id, 1_000, { reference: `QK${base}9` })).status, 200);
  });
});

describe('paying too much, or too late', () => {
  test('more than is due is refused until staff confirm it really arrived; then the price is paid and the rest is owed back', async () => {
    const { member, booking } = await desk.apply((await desk.departure()).id);
    const reference = `BIG${uniq()}`;
    const no = await desk.pay(desk.ann, booking.id, 130_000, { reference });
    assert.equal(no.status, 422);
    assert.match(no.body.error.message, /30,000 more than is still due/);
    assert.equal((await fresh(booking.id)).amountPaid, 0);
    const yes = await desk.pay(desk.ann, booking.id, 130_000, { reference, confirmOwedBack: true });
    assert.equal(yes.status, 200, JSON.stringify(yes.body));
    const after = await fresh(booking.id);
    assert.deepEqual([after.status, after.amountPaid, after.refundDue!.amountDue, after.refundDue!.entries[0]!.cause], ['CONFIRMED', 130_000, 30_000, 'OVERPAYMENT']);
    assert.equal(yes.body.outstanding, 0);
    const [line] = await lines(booking.id, 'INCOME');
    assert.deepEqual([line!.amount, line!.status], [130_000, 'PENDING'], 'the books have what really arrived');
    const entry = JSON.parse((await audits(booking.id)).find((row) => row.summary.startsWith('Recorded payment'))!.after!);
    assert.deepEqual([entry.owedBack, entry.confirmedByStaff], [30_000, true]);
    assert.match((await notices(booking.userId)).at(-1)!.body, /30,000 is owed back to you/);
    const seen = await desk.seenBy(member.token, booking.reference);
    assert.deepEqual([seen.page.status, seen.page.moneyBack.owed], ['CONFIRMED', 30_000]);
    // Sending it back leaves the booking paid and confirmed.
    assert.equal((await desk.refund(desk.ann, booking.id, 30_000)).status, 200);
    assert.equal((await desk.verify(desk.ben, (await lines(booking.id))[0]!.id)).status, 200);
    assert.deepEqual(await figures(booking.id), { held: 100_000, due: 30_000, recorded: 30_000, verified: 30_000, kept: 0, done: true });
    assert.equal((await fresh(booking.id)).status, 'CONFIRMED');
    // Cancelled later: only what is still held is owed.
    await desk.decide(desk.ann, booking.id, 'cancel');
    assert.deepEqual(await figures(booking.id), { held: 100_000, due: 130_000, recorded: 30_000, verified: 30_000, kept: 0, done: false });
  });

  test('a receipt for too much, and one for a booking that has closed, follow the same rule; a closed booking stays closed', async () => {
    const { member, booking } = await desk.apply((await desk.departure()).id);
    const big = await sendReceipt(member.token, booking.reference, { amount: 90_000 });
    const late = await sendReceipt(member.token, booking.reference, { amount: 50_000 });
    assert.equal((await decideReceipt(desk.ann, big.id, { action: 'approve', amount: 120_000, currency: 'TZS' })).status, 422);
    const r = await decideReceipt(desk.ann, big.id, { action: 'approve', amount: 120_000, currency: 'TZS', confirmOwedBack: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([(await fresh(booking.id)).status, (await figures(booking.id)).due], ['CONFIRMED', 20_000]);
    await desk.decide(desk.ann, booking.id, 'cancel');
    const refused = await decideReceipt(desk.ben, late.id, { action: 'approve' });
    assert.deepEqual([refused.status, refused.body.error?.code], [422, 'owed_back_confirm']);
    const taken = await decideReceipt(desk.ben, late.id, { action: 'approve', confirmOwedBack: true });
    assert.equal(taken.status, 200, JSON.stringify(taken.body));
    const after = await fresh(booking.id);
    assert.deepEqual([after.status, after.paymentStatus, after.departure.seatsBooked], ['CANCELLED', 'CANCELLED', 0]);
    assert.deepEqual(await figures(booking.id), { held: 170_000, due: 170_000, recorded: 0, verified: 0, kept: 0, done: false });
    assert.match((await notices(booking.userId)).at(-1)!.body, /after this booking was closed\. .*50,000 is owed back to you/);
  });

  test('a finished trip can still be paid off; four payments of the whole price at once count one, or say so', async () => {
    const { booking } = await desk.apply((await desk.departure({ deposit: 20_000 })).id);
    await desk.pay(desk.ann, booking.id, 20_000);
    assert.equal((await desk.decide(desk.ann, booking.id, 'complete')).status, 200);
    const answers = await Promise.all([1, 2, 3, 4].map((n) => desk.pay(n % 2 ? desk.ann : desk.ben, booking.id, 80_000)));
    assert.equal(answers.filter((r) => r.status === 200).length, 1, codes(answers).join());
    const after = await fresh(booking.id);
    assert.deepEqual([after.status, after.amountPaid, after.refundDue], ['COMPLETED', 100_000, null]);
    // Two people confirming the same extra money at once: each confirmed what they saw, so one is asked again.
    const extra = await Promise.all([desk.ann, desk.ben, desk.ann].map((who) => desk.pay(who, booking.id, 10_000, { confirmOwedBack: true })));
    assert.equal(extra.filter((r) => r.status === 200).length, 1, codes(extra).join());
    assert.equal((await figures(booking.id)).due, 10_000);
  });
});

describe('a refused receipt, and a payment that never arrived', () => {
  test('refusing one receipt does not mark a paid booking, or one with another receipt waiting, as rejected (P-20)', async () => {
    const { member, booking } = await desk.apply((await desk.departure({ deposit: 40_000 })).id);
    const [a, b, c] = [await sendReceipt(member.token, booking.reference), await sendReceipt(member.token, booking.reference), await sendReceipt(member.token, booking.reference)];
    const status = async () => (await fresh(booking.id)).paymentStatus;
    await decideReceipt(desk.ann, a.id, { action: 'reject', note: WHY });
    assert.equal(await status(), 'RECEIPT_SUBMITTED');
    await decideReceipt(desk.ann, b.id, { action: 'approve' });
    await decideReceipt(desk.ann, c.id, { action: 'reject', note: WHY });
    assert.deepEqual([await status(), (await fresh(booking.id)).status], ['APPROVED', 'CONFIRMED']);
    const lone = await desk.apply((await desk.departure()).id);
    const only = await sendReceipt(lone.member.token, lone.booking.reference);
    await decideReceipt(desk.ann, only.id, { action: 'reject', note: WHY });
    assert.equal((await fresh(lone.booking.id)).paymentStatus, 'REJECTED');
    // Refused after the booking closed: the closed booking keeps its status.
    const shut = await desk.apply((await desk.departure()).id);
    const waiting = await sendReceipt(shut.member.token, shut.booking.reference);
    await desk.decide(desk.ann, shut.booking.id, 'cancel');
    await decideReceipt(desk.ann, waiting.id, { action: 'reject', note: WHY });
    assert.equal((await fresh(shut.booking.id)).paymentStatus, 'CANCELLED');
  });

  test('not received: a second person says so with a reason; the paid total and the debt go down, the records stay, the place is not taken away', async () => {
    const { member, booking } = await desk.apply((await desk.departure()).id);
    const receipt = await sendReceipt(member.token, booking.reference, { amount: 100_000 });
    assert.equal((await decideReceipt(desk.ann, receipt.id, { action: 'approve' })).status, 200);
    const line = (await lines(booking.id, 'INCOME'))[0]!;
    assert.equal((await desk.notReceived(desk.ann, line.id)).body.error.code, 'maker_checker');
    const few = await desk.staffWith('owed-few', ['bookings.view', 'bookings.edit', 'finance.view', 'finance.create']);
    assert.equal((await desk.notReceived(few, line.id)).status, 403);
    assert.equal((await desk.notReceived(desk.ben, line.id, '')).status, 422);
    const answers = await Promise.all([desk.notReceived(desk.ben, line.id), desk.verify(desk.ben, line.id), desk.notReceived(desk.ben, line.id)]);
    assert.equal(answers.filter((r) => r.status === 200).length, 1, codes(answers).join());
    const row = (await lines(booking.id, 'INCOME'))[0]!;
    if (row.status === 'VERIFIED') {
      assert.equal((await fresh(booking.id)).amountPaid, 100_000);
      return;
    }
    const after = await fresh(booking.id);
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: line.paymentId! } });
    assert.deepEqual([after.status, after.amountPaid, row.status, row.amount, payment.status, payment.failureCode], ['CONFIRMED', 0, 'CANCELLED', 100_000, 'FAILED', 'NOT_RECEIVED']);
    assert.equal((await prisma.paymentReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, 'REJECTED');
    const told = (await notices(booking.userId)).at(-1)!;
    assert.match(told.title, /^Payment not found/);
  });

  test('not received on a cancelled booking: the debt goes down by it, with a correction entry; refused once money has been sent back against it', async () => {
    const { booking } = await desk.paidBooking({ paid: 60_000 });
    await desk.pay(desk.ann, booking.id, 40_000);
    await desk.decide(desk.ann, booking.id, 'cancel');
    const [first, second] = await lines(booking.id, 'INCOME');
    assert.equal((await desk.notReceived(desk.ben, second!.id)).status, 200);
    assert.deepEqual(await figures(booking.id), { held: 60_000, due: 60_000, recorded: 0, verified: 0, kept: 0, done: false });
    const correction = (await fresh(booking.id)).refundDue!.entries.at(-1)!;
    assert.deepEqual([correction.kind, correction.amount, correction.createdById, correction.reason], ['CORRECTION', 40_000, desk.ben.id, WHY]);
    await desk.refund(desk.ann, booking.id, 10_000);
    assert.equal((await desk.notReceived(desk.ben, first!.id)).body.error.code, 'already_refunded');
    assert.equal((await figures(booking.id)).due, 60_000);
  });
});
