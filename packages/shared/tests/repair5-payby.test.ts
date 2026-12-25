import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PAY_BY_RELEASE_SENTENCE, payByDeadline, payByLine } from '../src';

test('Repair 5 (P-5): the pay-by line shows the server deadline in the event time zone', () => {
  // 11:05 UTC is 14:05 in Dar es Salaam (UTC+3, no daylight saving).
  assert.equal(payByLine('2026-12-25T11:05:00.000Z', 'Africa/Dar_es_Salaam'), 'Pay by 14:05 (East Africa Time). Tickets not paid for by then are released.');
  assert.equal(payByLine('not a date', 'Africa/Dar_es_Salaam'), '');
});

test('Repair 5 (option C): the deadline alone, for Swahili screens; the full line keeps the approved sentence', () => {
  assert.equal(payByDeadline('2026-12-25T11:05:00.000Z', 'Africa/Dar_es_Salaam'), 'Pay by 14:05 (East Africa Time).');
  assert.equal(payByDeadline('not a date', 'Africa/Dar_es_Salaam'), '');
  assert.equal(PAY_BY_RELEASE_SENTENCE, 'Tickets not paid for by then are released.');
  assert.equal(payByLine('2026-12-25T11:05:00.000Z', 'Africa/Dar_es_Salaam'), `${payByDeadline('2026-12-25T11:05:00.000Z', 'Africa/Dar_es_Salaam')} ${PAY_BY_RELEASE_SENTENCE}`);
});
