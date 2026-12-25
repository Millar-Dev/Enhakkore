import assert from 'node:assert/strict';
import { test } from 'node:test';
import { payByLine } from '../src';

test('Repair 5 (P-5): the pay-by line shows the server deadline in the event time zone', () => {
  // 11:05 UTC is 14:05 in Dar es Salaam (UTC+3, no daylight saving).
  assert.equal(payByLine('2026-12-25T11:05:00.000Z', 'Africa/Dar_es_Salaam'), 'Pay by 14:05 (East Africa Time). Tickets not paid for by then are released.');
  assert.equal(payByLine('not a date', 'Africa/Dar_es_Salaam'), '');
});
