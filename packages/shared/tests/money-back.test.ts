import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moneyBackLines, moneyBackOpen, type MoneyBack } from '../src/refunds';

const back = (over: Partial<MoneyBack> = {}): MoneyBack => ({ currency: 'TZS', owed: 0, checking: 0, returned: 0, kept: 0, returnedAt: null, ...over });

test('money is open while any of it is owed or being checked', () => {
  assert.equal(moneyBackOpen(back({ owed: 1 })), true);
  assert.equal(moneyBackOpen(back({ checking: 1, returned: 50 })), true);
  assert.equal(moneyBackOpen(back({ returned: 50, kept: 10 })), false);
});

test('nobody is told money was returned while none of it has been checked, in either language', () => {
  for (const locale of ['en', 'sw'] as const) {
    const waiting = moneyBackLines(back({ owed: 5_000, checking: 2_000 }), locale).join(' ');
    assert.match(waiting, /5,000/);
    assert.match(waiting, /2,000/);
    assert.doesNotMatch(waiting, /returned|refunded|imerudishwa|zimerudishwa/i);
    assert.deepEqual(moneyBackLines(back(), locale), []);
  }
});

test('a part returned names every amount, and the date only when one is known', () => {
  const lines = moneyBackLines(back({ currency: 'USD', returned: 25_050, owed: 1_000, kept: 500 }));
  const text = lines.join(' ');
  for (const amount of ['$250.50', '$10.00', '$5.00']) assert.ok(text.includes(amount), `${amount} in: ${text}`);
  assert.doesNotMatch(text, /null|Invalid/);
});
