import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, DEMO_PASSWORD, type Api, prisma, startApi, invitationLinkFor } from './helpers';

/**
 * A receipt decision that has been saved is never answered with an error.
 *
 * Approving a receipt records the money in one transaction (receipt APPROVED,
 * one manual payment, one ledger line, the amount paid). The steps after it —
 * confirming the place, telling the traveller, reading the result back — used
 * to run unguarded, so a database race there (SQLite's writer lock, a
 * PostgreSQL timeout) answered 503 "busy, try again" for an approval that was
 * already saved, and the retry then said "already approved".
 *
 * These tests make those steps fail on purpose (the database delegate is
 * swapped for one call), and check that: the answer says the decision is saved
 * and names what did not finish; money is recorded exactly once; a retry is
 * answered "already decided" and records nothing more; simultaneous decisions
 * by several staff members still save exactly one. Also: a decision whose own
 * commit went through while its answer was lost is reported to that staff
 * member as theirs and saved (never "someone else decided"), its follow-up
 * steps still run, and a notice is never sent twice.
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  ownerReauth = step.body.reauthToken;
});
after(async () => api.close());

const asOwner = (method: string, p: string, body?: unknown) => api.request(method, p, { token: owner, body, headers: { 'X-Reauth': ownerReauth } });

async function departure() {
  const row = await prisma.tripDate.findFirst({
    where: { trip: { slug: 'arusha-escape', status: 'PUBLISHED' }, startDate: { gt: new Date(Date.now() + 86_400_000) }, status: { notIn: ['CLOSED', 'DEPARTED'] } },
    orderBy: { startDate: 'asc' },
    include: { trip: true },
  });
  assert.ok(row, 'bookable departure');
  await prisma.tripDate.update({ where: { id: row.id }, data: { seatsBooked: Math.max(0, row.capacity - 5), status: 'OPEN', bookingDeadline: null } });
  return row;
}

/** A traveller with an application and a receipt for `amount` (default: the full price, so the place is due). */
async function receiptFor(prefix: string, amount?: number) {
  const dep = await departure();
  const traveller = await api.register(`${prefix}-${uniq()}`.slice(0, 18));
  const applied = await api.request('POST', '/community/trips/apply', {
    token: traveller.token,
    body: { departureId: dep.id, travellers: [{ fullName: 'Saved Decision Traveller' }], contactPhone: '+255 700 111 222' },
  });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: applied.body.reference } });
  const rc = await api.request('POST', `/community/applications/${booking.reference}/receipts`, {
    token: traveller.token,
    body: { amount: amount ?? booking.totalAmount, methodName: 'M-Pesa', transactionRef: `TX${uniq()}`, acceptedTerms: true },
  });
  assert.equal(rc.status, 201, JSON.stringify(rc.body));
  const receipt = await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: rc.body.reference } });
  return { booking, receipt, travellerId: booking.userId };
}

async function staffWith(prefix: string) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(['bookings.view', 'bookings.edit']) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await asOwner('POST', '/cc/people/staff', { email, name: `Staff ${prefix}`, roleId: role.id });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  return { id: created.body.id as string, token: await api.login(email, password) };
}

/** The money side of a booking: what must be recorded exactly once, or not at all. */
async function money(bookingId: string) {
  const booking = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
  return {
    paid: booking.amountPaid,
    manual: await prisma.payment.count({ where: { bookingId, provider: 'manual' } }),
    ledger: await prisma.financeTransaction.count({ where: { bookingId, type: 'INCOME' } }),
    status: booking.status,
  };
}

/** What a busy database looks like to Prisma (SQLite's writer lock surfaces as a socket timeout). */
const busy = () => Object.assign(new Error('Socket timeout (the database failed to respond to a query within the configured timeout).'), { code: 'P1008' });

/**
 * Runs `work` while `delegate[method]` fails with "busy" for the calls `when`
 * picks out (all of them, or only the first `times`), then puts it back.
 */
async function failing<T>(delegate: object, method: string, when: (args: any) => boolean, times: number | 'always', work: () => Promise<T>) {
  const target = delegate as Record<string, (...args: unknown[]) => unknown>;
  const original = target[method]!;
  let failed = 0;
  target[method] = (...args: unknown[]) => {
    if (when(args[0]) && (times === 'always' || failed < times)) {
      failed += 1;
      return Promise.reject(busy());
    }
    return original.apply(delegate, args);
  };
  try {
    const result = await work();
    return { result, failed };
  } finally {
    target[method] = original;
  }
}

/**
 * Runs `work` while the first `times` calls to `delegate[method]` really happen
 * and are then answered with "busy", as when a commit goes through but its
 * answer is lost. `before` (optional) runs ahead of each such call.
 */
async function savedButLost<T>(delegate: object, method: string, times: number, work: () => Promise<T>, when: (args: any) => boolean = () => true) {
  const target = delegate as Record<string, (...args: unknown[]) => unknown>;
  const original = target[method]!;
  let lost = 0;
  target[method] = async (...args: unknown[]) => {
    const value = await original.apply(delegate, args);
    if (when(args[0]) && lost < times) {
      lost += 1;
      throw busy();
    }
    return value;
  };
  try {
    const result = await work();
    return { result, lost };
  } finally {
    target[method] = original;
  }
}

const decide = (receiptId: string, body: Record<string, unknown>, token?: string) =>
  token ? api.request('POST', `/cc/receipts/${receiptId}/decision`, { token, body }) : asOwner('POST', `/cc/receipts/${receiptId}/decision`, body);

describe('a saved receipt decision is never answered with an error', () => {
  test('approval saved, then telling the traveller keeps failing: 200 "saved", the notice is named, money is recorded once, and a retry records nothing more', async () => {
    const { booking, receipt, travellerId } = await receiptFor('sd-notice');
    const { result: res, failed } = await failing(prisma.notification, 'create', (a) => a?.data?.userId === travellerId, 'always', () => decide(receipt.id, { action: 'approve' }));
    assert.ok(failed >= 1, 'the notice was attempted and failed');
    assert.equal(res.status, 200, `a saved approval is not an error: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.saved, true);
    assert.equal(res.body.status, 'APPROVED');
    assert.deepEqual(res.body.unfinished, ['notify_traveller']);
    assert.equal(res.body.booking.status, 'CONFIRMED', 'the place was still confirmed');

    const once = await money(booking.id);
    assert.deepEqual(once, { paid: booking.totalAmount, manual: 1, ledger: 1, status: 'CONFIRMED' });
    assert.equal((await prisma.paymentReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, 'APPROVED');

    // The staff member never saw the answer (say it was lost) and tries again; a colleague tries to reject.
    const retry = await decide(receipt.id, { action: 'approve' });
    assert.equal(retry.status, 422, JSON.stringify(retry.body));
    assert.match(retry.body.error.message, /already approved/i);
    const colleague = await staffWith('sd-colleague');
    const reject = await decide(receipt.id, { action: 'reject', note: 'late' }, colleague.token);
    assert.equal(reject.status, 422, JSON.stringify(reject.body));
    assert.deepEqual(await money(booking.id), once, 'retries record no second payment, ledger line or amount');
  });

  test('a brief database race after the save is ridden out: 200 with nothing unfinished, and the traveller is told once', async () => {
    const { booking, receipt, travellerId } = await receiptFor('sd-brief');
    const { result: res, failed } = await failing(prisma.notification, 'create', (a) => a?.data?.userId === travellerId, 2, () => decide(receipt.id, { action: 'approve' }));
    assert.equal(failed, 2);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.unfinished, []);
    assert.equal(await prisma.notification.count({ where: { userId: travellerId, type: 'BOOKING_CONFIRMED' } }), 1);
    assert.deepEqual(await money(booking.id), { paid: booking.totalAmount, manual: 1, ledger: 1, status: 'CONFIRMED' });
  });

  test('confirming the place fails after the payment is saved: 200 "saved" naming the place, the payment counts once, the traveller is told the payment was verified, and staff can confirm under Applications', async () => {
    const { booking, receipt, travellerId } = await receiptFor('sd-place');
    // confirmBooking reads the booking with its trip and departure; the plain read-back is left alone.
    const { result: res } = await failing(prisma.booking, 'findUniqueOrThrow', (a) => !!a?.include, 'always', () => decide(receipt.id, { action: 'approve' }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.saved, true);
    assert.deepEqual(res.body.unfinished, ['confirm_place']);
    const saved = await money(booking.id);
    assert.equal(saved.paid, booking.totalAmount);
    assert.equal(saved.manual, 1);
    assert.equal(saved.ledger, 1);
    assert.notEqual(saved.status, 'CONFIRMED', 'not confirmed yet: that is what the answer says');
    assert.equal(await prisma.notification.count({ where: { userId: travellerId, type: 'PAYMENT_CONFIRMED', title: { startsWith: 'Payment verified' } } }), 1);
    assert.equal(await prisma.notification.count({ where: { userId: travellerId, type: 'BOOKING_CONFIRMED' } }), 0, 'never told a place is confirmed when it is not');

    // The way to finish it that the admin page points to.
    const confirm = await asOwner('POST', `/cc/applications/${booking.id}/decision`, { action: 'confirm' });
    assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
    assert.deepEqual(await money(booking.id), { ...saved, status: 'CONFIRMED' }, 'confirming moves no money');
  });

  test('reading the result back fails: 200 with the saved status, not an error', async () => {
    const { booking, receipt } = await receiptFor('sd-readback');
    const { result: res, failed } = await failing(prisma.paymentReceipt, 'findUniqueOrThrow', () => true, 'always', () => decide(receipt.id, { action: 'approve' }));
    assert.ok(failed >= 1);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.status, 'APPROVED');
    assert.equal(res.body.saved, true);
    assert.equal(res.body.booking.amountPaid, booking.totalAmount);
    assert.equal(res.body.booking.status, 'CONFIRMED', 'the fallback answer shows the place as confirmed, as it is');
    assert.deepEqual(await money(booking.id), { paid: booking.totalAmount, manual: 1, ledger: 1, status: 'CONFIRMED' });
  });

  test('reading the booking back fails after the save: 200 "saved", staff are asked to check the place (not told to confirm it), money once', async () => {
    const { booking, receipt } = await receiptFor('sd-bookread');
    // The plain read-back (no include); confirmBooking's own read has an include and is never reached.
    const { result: res, failed } = await failing(prisma.booking, 'findUniqueOrThrow', (a) => !a?.include, 'always', () => decide(receipt.id, { action: 'approve' }));
    assert.ok(failed >= 1);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.saved, true);
    assert.equal(res.body.status, 'APPROVED');
    assert.deepEqual(res.body.unfinished, ['check_place', 'notify_traveller']);
    const saved = await money(booking.id);
    assert.deepEqual([saved.paid, saved.manual, saved.ledger], [booking.totalAmount, 1, 1]);
  });

  test('the booking is closed between the save and confirming the place: 200 "saved" naming booking_closed, money once, the traveller told only that the payment was verified', async () => {
    const { booking, receipt, travellerId } = await receiptFor('sd-closed');
    const target = prisma.booking as unknown as Record<string, (...args: unknown[]) => unknown>;
    const original = target.findUniqueOrThrow!;
    let closed = 0;
    target.findUniqueOrThrow = async (...args: unknown[]) => {
      // confirmBooking's read (with include): someone cancels the booking just before it.
      if ((args[0] as { include?: unknown })?.include && closed === 0) {
        closed += 1;
        await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED' } });
      }
      return original.apply(prisma.booking, args);
    };
    let res;
    try {
      res = await decide(receipt.id, { action: 'approve' });
    } finally {
      target.findUniqueOrThrow = original;
    }
    assert.equal(closed, 1);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.saved, true);
    assert.deepEqual(res.body.unfinished, ['booking_closed']);
    const after = await money(booking.id);
    assert.deepEqual(after, { paid: booking.totalAmount, manual: 1, ledger: 1, status: 'CANCELLED' }, 'never revived; money recorded once');
    assert.equal(await prisma.notification.count({ where: { userId: travellerId, type: 'BOOKING_CONFIRMED' } }), 0);
    assert.equal(await prisma.notification.count({ where: { userId: travellerId, type: 'PAYMENT_CONFIRMED', title: { startsWith: 'Payment verified' } } }), 1);
  });

  test('the approval itself commits but its answer is lost (database timeout): the staff member is told it is theirs and saved, never "someone else decided"; the place is confirmed and the traveller told once; money once', async () => {
    const { booking, receipt, travellerId } = await receiptFor('sd-lost');
    // The first transaction of the request is the decision itself (confirmBooking's comes later).
    const { result: res, lost } = await savedButLost(prisma, '$transaction', 1, () => decide(receipt.id, { action: 'approve' }));
    assert.equal(lost, 1, 'the commit went through and its answer was lost');
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'already_decided', 'same code as before');
    assert.match(res.body.error.message, /You have already approved this receipt: it is saved/);
    assert.doesNotMatch(res.body.error.message, /Someone/);
    assert.deepEqual(await money(booking.id), { paid: booking.totalAmount, manual: 1, ledger: 1, status: 'CONFIRMED' }, 'follow-ups ran; money once');
    assert.equal(await prisma.notification.count({ where: { userId: travellerId, type: 'BOOKING_CONFIRMED' } }), 1);
    const entry = await prisma.auditLog.findFirst({ where: { entityType: 'receipts', entityId: receipt.id }, orderBy: { createdAt: 'desc' } });
    assert.ok(entry, 'the decision is in the audit log');
    assert.match(entry!.after ?? '', /savedUnclear/);
  });

  test('a notice whose save went through but whose answer was lost is not sent twice when retried', async () => {
    const { booking, receipt, travellerId } = await receiptFor('sd-dupe');
    const { result: res, lost } = await savedButLost(prisma.notification, 'create', 1, () => decide(receipt.id, { action: 'approve' }), (a) => a?.data?.userId === travellerId);
    assert.equal(lost, 1);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.unfinished, []);
    assert.equal(await prisma.notification.count({ where: { userId: travellerId, OR: [{ title: { startsWith: 'Place confirmed' } }, { title: { startsWith: 'Payment verified' } }] } }), 1, 'one notice, not two');
    assert.deepEqual(await money(booking.id), { paid: booking.totalAmount, manual: 1, ledger: 1, status: 'CONFIRMED' });
  });

  test('rejection saved, then the notice fails: 200 "saved", receipt rejected, nothing recorded as paid', async () => {
    const { booking, receipt, travellerId } = await receiptFor('sd-reject');
    const { result: res } = await failing(prisma.notification, 'create', (a) => a?.data?.userId === travellerId, 'always', () => decide(receipt.id, { action: 'reject', note: 'No money arrived.' }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.status, 'REJECTED');
    assert.deepEqual(res.body.unfinished, ['notify_traveller']);
    assert.equal((await prisma.paymentReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, 'REJECTED');
    assert.deepEqual(await money(booking.id), { paid: 0, manual: 0, ledger: 0, status: booking.status });
  });

  test('simultaneous decisions by three staff members, with the database busy after the save: exactly one is saved and it answers 200; no one is told to retry a saved decision; money counted once', async () => {
    const { booking, receipt, travellerId } = await receiptFor('sd-race');
    const [a, b] = [await staffWith('sd-race-a'), await staffWith('sd-race-b')];
    const plan: [string | undefined, Record<string, unknown>][] = [
      [undefined, { action: 'approve' }],
      [a.token, { action: 'approve' }],
      [b.token, { action: 'reject', note: 'no' }],
      [undefined, { action: 'reject', note: 'no' }],
      [a.token, { action: 'approve' }],
      [b.token, { action: 'approve' }],
      [undefined, { action: 'approve' }],
      [a.token, { action: 'reject', note: 'no' }],
      [b.token, { action: 'approve' }],
    ];
    const { result: answers } = await failing(prisma.notification, 'create', (x) => x?.data?.userId === travellerId, 'always', () => Promise.all(plan.map(([token, body]) => decide(receipt.id, body, token))));
    const statuses = answers.map((r) => r.status).join(',');
    const saved = answers.filter((r) => r.status === 200);
    assert.equal(saved.length, 1, `exactly one decision answers 200: ${statuses}`);
    assert.ok(answers.every((r) => r.status === 200 || r.status === 409 || r.status === 422), `the others are "already decided" or "being decided", never 5xx: ${statuses}`);
    assert.equal(saved[0]!.body.saved, true);

    const final = (await prisma.paymentReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status;
    assert.equal(saved[0]!.body.status, final, 'the 200 is the decision that was saved');
    const after = await money(booking.id);
    if (final === 'APPROVED') assert.deepEqual([after.paid, after.manual, after.ledger], [booking.totalAmount, 1, 1]);
    else assert.deepEqual([after.paid, after.manual, after.ledger], [0, 0, 0]);
  });

  test('a colleague decides first and the database is briefly busy when the loser re-reads the receipt: the loser gets 409 "already decided", never 503; one decision, money once', async () => {
    const { booking, receipt } = await receiptFor('sd-reread');
    const [a, b] = [await staffWith('sd-reread-a'), await staffWith('sd-reread-b')];
    // Staff B opens the receipt while it is still open; before B's decision runs, staff A approves it.
    const target = prisma.paymentReceipt as unknown as Record<string, (...args: unknown[]) => unknown>;
    const original = target.findUnique!;
    let held = false;
    let first: Awaited<ReturnType<typeof decide>> | undefined;
    target.findUnique = async (...args: unknown[]) => {
      const value = await original.apply(prisma.paymentReceipt, args);
      if (!held && (args[0] as { include?: unknown })?.include) {
        held = true;
        first = await decide(receipt.id, { action: 'approve' }, a.token);
      }
      return value;
    };
    let late: Awaited<ReturnType<typeof decide>>;
    try {
      // B's decision then loses, and its re-read of the receipt meets one busy answer.
      ({ result: late } = await failing(prisma.paymentReceipt, 'findUnique', (x) => Boolean(x?.select?.reviewedById), 1, () => decide(receipt.id, { action: 'reject', note: 'no' }, b.token)));
    } finally {
      target.findUnique = original;
    }
    assert.equal(first?.status, 200, `the colleague's approval is saved: ${JSON.stringify(first?.body)}`);
    assert.equal(late.status, 409, `the loser is told "already decided", not "busy": ${late.status} ${JSON.stringify(late.body)}`);
    assert.equal(late.body.error?.code, 'already_decided');
    assert.equal((await prisma.paymentReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, 'APPROVED');
    assert.deepEqual(await money(booking.id), { paid: booking.totalAmount, manual: 1, ledger: 1, status: 'CONFIRMED' });
  });

  test('the database is briefly busy when the receipt is first opened: the decision still goes through once, not 503', async () => {
    const { booking, receipt } = await receiptFor('sd-open');
    const { result: res, failed } = await failing(prisma.paymentReceipt, 'findUnique', (x) => Boolean(x?.include), 1, () => decide(receipt.id, { action: 'approve' }));
    assert.equal(failed, 1, 'the first read met one busy answer');
    assert.equal(res.status, 200, `${res.status} ${JSON.stringify(res.body)}`);
    assert.deepEqual(await money(booking.id), { paid: booking.totalAmount, manual: 1, ledger: 1, status: 'CONFIRMED' });
  });

  test('when nothing fails, an approval below the deposit behaves exactly as before: recorded once, place not confirmed, traveller told the balance', async () => {
    const deposit = await departure();
    const amount = Math.max(1, Math.floor((deposit.trip.depositAmount ?? 1000) / 2));
    const { booking, receipt, travellerId } = await receiptFor('sd-part', amount);
    const res = await decide(receipt.id, { action: 'approve' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.booking.amountPaid, amount);
    assert.deepEqual(await money(booking.id), { paid: amount, manual: 1, ledger: 1, status: booking.status });
    const notice = await prisma.notification.findFirstOrThrow({ where: { userId: travellerId, type: 'PAYMENT_CONFIRMED', title: { startsWith: 'Payment verified' } } });
    assert.match(notice.body, /^Remaining balance: /);
    // New in the answer (the only difference from before): nothing left unfinished.
    assert.deepEqual(res.body.unfinished, []);
  });
});
