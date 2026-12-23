import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as shared from '../src';

/**
 * One rule for turning what a person types into the stored amount, used by the
 * website, the app and the staff pages. Before it, the member forms sent the
 * number as typed ("250" dollars became 250 cents) and the app dropped every
 * dot and comma, so "250.50" became 25050 of whatever was being counted.
 * Anything that could be read two ways is refused, never guessed.
 */
const parse = (text: string, currency: string) => {
  const result = shared.parseMoneyInput(text, currency);
  return result.ok ? result.minor : result.problem;
};

describe('typing an amount in a currency with cents', () => {
  test('whole numbers and one or two decimals', () => {
    for (const [text, cents] of [['250', 25_000], ['250.5', 25_050], ['250.50', 25_050], ['0.99', 99], ['0.01', 1], [' 250 ', 25_000], ['0250', 25_000]] as const) {
      assert.equal(parse(text, 'USD'), cents, text);
    }
    assert.equal(parse('19.99', 'EUR'), 1_999);
    assert.equal(parse('1.15', 'GBP'), 115, 'worked out from the digits: 1.15 × 100 is 114.99… in floating point');
    assert.equal(parse('8.29', 'KES'), 829);
  });

  test('commas or spaces between thousands', () => {
    for (const [text, cents] of [['1,250', 125_000], ['1,250.50', 125_050], ['1 250.50', 125_050], ['1\u00a0250', 125_000], ['12,345,678.90', 1_234_567_890]] as const) {
      assert.equal(parse(text, 'USD'), cents, text);
    }
  });

  test('anything that could mean two amounts is refused', () => {
    for (const text of ['250,50', '1.250', '1.250,50', '1,25', '12,50', '1,2345', '1,250,50', '1 250,50', '1, 250', '1,250 500', '10.005', '.50', '250.', '1.2.3']) {
      assert.equal(typeof parse(text, 'USD'), 'string', `${text} must not be read as an amount`);
    }
  });
});

describe('typing an amount in shillings', () => {
  test('whole numbers, with commas, spaces or dots between thousands', () => {
    for (const [text, amount] of [['150000', 150_000], ['150,000', 150_000], ['150 000', 150_000], ['150.000', 150_000], ['1,250,000', 1_250_000], ['1.250.000', 1_250_000], ['5', 5]] as const) {
      assert.equal(parse(text, 'TZS'), amount, text);
    }
  });

  test('cents do not exist: 250.50 and 150.00 are refused, not turned into 25050 or 15000', () => {
    for (const text of ['250.50', '150.00', '150,00', '1,250.50', '1.250,000', '15,0000']) assert.equal(typeof parse(text, 'TZS'), 'string', text);
    assert.equal(parse('250.50', 'TZS'), 'decimals');
  });
});

describe('what is never an amount', () => {
  test('empty, zero, negative, words, symbols and absurd sizes, each with its reason', () => {
    for (const currency of ['USD', 'TZS']) {
      assert.equal(parse('', currency), 'empty');
      assert.equal(parse('   ', currency), 'empty');
      assert.equal(parse('0', currency), 'zero');
      for (const text of ['-5', '12abc', 'abc', '$250', 'TZS 5000', '1e5', '٣٠٠', '+5', '5%', "1'000", '1_000']) assert.equal(typeof parse(text, currency), 'string', text);
      assert.equal(parse('99999999999999999999', currency), 'too_large');
    }
    assert.equal(parse('0.00', 'USD'), 'zero');
  });

  test('every refusal has a sentence that says what to type in that currency', () => {
    for (const problem of ['empty', 'invalid', 'decimals', 'zero', 'too_large'] as const) {
      assert.match(shared.moneyInputHelp(problem, 'USD'), /250 or 250\.50|larger|above zero/, problem);
      assert.match(shared.moneyInputHelp(problem, 'TZS'), /150,000|150000|larger|above zero/, problem);
    }
  });
});

describe('filling a form in from a stored amount', () => {
  test('shows what a person would type, and reading it back gives the same amount', () => {
    assert.equal(shared.moneyInputValue(25_000, 'USD'), '250');
    assert.equal(shared.moneyInputValue(25_050, 'USD'), '250.50');
    assert.equal(shared.moneyInputValue(5, 'USD'), '0.05');
    assert.equal(shared.moneyInputValue(150_000, 'TZS'), '150000');
    for (const currency of shared.SUPPORTED_CURRENCIES) {
      for (const amount of [1, 5, 10, 99, 100, 101, 1_999, 25_050, 114_999_999, 999_999_999_999]) {
        assert.equal(parse(shared.moneyInputValue(amount, currency), currency), amount, `${amount} ${currency}`);
      }
    }
  });
});

describe('the deposit due on a booking', () => {
  const trip = { depositPerPerson: 5_000, depositCurrency: 'TZS' };
  test('per traveller, never more than the price', () => {
    assert.equal(shared.bookingDeposit({ ...trip, travellers: 2, total: 540_000, currency: 'TZS' }), 10_000);
    assert.equal(shared.bookingDeposit({ ...trip, travellers: 3, total: 9_000, currency: 'TZS' }), 9_000);
    assert.equal(shared.bookingDeposit({ ...trip, depositPerPerson: null, travellers: 2, total: 540_000, currency: 'TZS' }), null);
    assert.equal(shared.bookingDeposit({ ...trip, depositPerPerson: 0, travellers: 2, total: 540_000, currency: 'TZS' }), null);
  });
  test('none when the booking is in another currency: the full price is due and nothing is converted', () => {
    assert.equal(shared.bookingDeposit({ ...trip, travellers: 1, total: 25_000, currency: 'USD' }), null);
    assert.equal(shared.fullPaymentRequired({ ...trip, currency: 'USD' }), true);
    assert.equal(shared.fullPaymentRequired({ ...trip, currency: 'TZS' }), false);
    assert.equal(shared.fullPaymentRequired({ ...trip, depositPerPerson: null, currency: 'USD' }), false, 'no deposit set: nothing to explain');
  });
});

describe('proof that a refund was sent', () => {
  test('a reference for bank, mobile money and card; a written note for cash and anything else', () => {
    for (const method of ['MOBILE_MONEY', 'BANK_TRANSFER', 'CARD']) {
      assert.equal(shared.refundEvidenceProblem({ method, reference: 'QGH7X2K9', note: '' }), null);
      assert.equal(shared.refundEvidenceProblem({ method, reference: '', note: 'I sent it this morning, honest' })?.field, 'reference');
      assert.equal(shared.refundEvidenceProblem({ method, reference: ' - - ', note: '' })?.field, 'reference');
    }
    for (const method of ['CASH', 'OTHER']) {
      assert.equal(shared.refundEvidenceProblem({ method, reference: '', note: 'Handed over at the office' }), null);
      assert.equal(shared.refundEvidenceProblem({ method, reference: 'QGH7X2K9', note: ' ' })?.field, 'note');
    }
    assert.equal(shared.refundEvidenceProblem({ method: '', reference: 'QGH7X2K9', note: 'Handed over at the office' })?.field, 'method');
  });
});
