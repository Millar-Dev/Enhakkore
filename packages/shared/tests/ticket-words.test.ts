import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TICKET_LINES, holderTicketLines, paidStillLine, type HolderTicket } from '../src/refunds';

/** The Swahili the owner approved on 23 December 2026, word for word. Whatever it does not cover stays in English. */
const ticket = (over: Partial<HolderTicket>): HolderTicket => ({
  reference: 'ENH-SAMPLE', status: 'CONFIRMED', closed: false, eventCancelled: false, eventMessage: null, validQuantity: 3, originalQuantity: 3,
  currentValue: 60_000, toPay: 0, currency: 'TZS', reopenedWithOwedMoney: false, moneyBack: null, ...over,
});

test('some tickets cancelled, and what is still to pay', () => {
  const two = ticket({ validQuantity: 2, toPay: 20_000 });
  assert.deepEqual(holderTicketLines(two, 'sw'), ['Tiketi 2 kati ya 3 ulizonunua bado zinatumika.', 'Bado unatakiwa kulipa TZS 20,000.']);
  assert.deepEqual(holderTicketLines(two), ['2 of your 3 tickets are valid.', 'TZS 20,000 is still to pay.']);
  assert.deepEqual(holderTicketLines(ticket({ validQuantity: 1 }), 'sw'), ['1 of your 3 tickets is valid.'], 'one ticket has no approved Swahili');
});

test('paid places before an account is deleted', () => {
  const [trip, own] = ['Bado una safari 1 uliyolipia. Kufuta akaunti yako hakuighairi safari hiyo.', 'Bado una tiketi 1 uliyolipia. Kufuta akaunti yako hakuighairi tiketi hiyo.'];
  assert.equal(paidStillLine(0, 1, 'sw'), trip);
  assert.equal(paidStillLine(1, 0, 'sw'), own);
  assert.equal(paidStillLine(1, 1, 'sw'), `${own} ${trip}`);
  assert.equal(paidStillLine(0, 0, 'sw'), null);
  assert.equal(paidStillLine(2, 1, 'sw'), 'You still have 2 paid tickets and 1 paid trip. Deleting your account does not cancel them.', 'more than one has no approved Swahili');
  assert.equal(paidStillLine(0, 1), 'You still have 1 paid trip. Deleting your account does not cancel it.');
});

test('a reduced price', () => {
  assert.equal(TICKET_LINES.priceReduced.sw, 'Bei ya tiketi imepunguzwa.');
});
