import { canSendReceipt, hasPendingReceipt, parseAmount, receiptProblem, stepReached, suggestedAmount } from '../src/features/bookings/receipt';

describe('stepReached', () => {
  it('fills the progress bar up to the current step', () => {
    expect(stepReached('APPLIED', 'APPLIED')).toBe(true);
    expect(stepReached('APPLIED', 'PENDING_PAYMENT')).toBe(false);
    expect(stepReached('CONFIRMED', 'PENDING_PAYMENT')).toBe(true);
    expect(stepReached('COMPLETED', 'CONFIRMED')).toBe(true);
    expect(stepReached('DECLINED', 'APPLIED')).toBe(false);
  });
});

describe('canSendReceipt', () => {
  it('only while the booking is open and money is owed', () => {
    expect(canSendReceipt('PENDING_PAYMENT', { outstanding: 100 })).toBe(true);
    expect(canSendReceipt('CONFIRMED', { outstanding: 0 })).toBe(false);
    expect(canSendReceipt('CANCELLED', { outstanding: 100 })).toBe(false);
  });
});

describe('suggestedAmount', () => {
  it('suggests the deposit first, then the balance', () => {
    expect(suggestedAmount({ depositOutstanding: 50000, outstanding: 200000 })).toBe(50000);
    expect(suggestedAmount({ depositOutstanding: 0, outstanding: 150000 })).toBe(150000);
    expect(suggestedAmount({ depositOutstanding: null, outstanding: 150000 })).toBe(150000);
  });
});

describe('parseAmount', () => {
  it('accepts whole amounts with separators and refuses the rest', () => {
    expect(parseAmount('150,000')).toBe(150000);
    expect(parseAmount(' 150 000 ')).toBe(150000);
    expect(parseAmount('0')).toBeNull();
    expect(parseAmount('-5')).toBeNull();
    expect(parseAmount('12abc')).toBeNull();
    expect(parseAmount('')).toBeNull();
  });
});

describe('receiptProblem', () => {
  const ok = { amount: '50000', methodName: 'M-Pesa', transactionRef: 'QWE123', fileAssetId: null, acceptedTerms: true };
  it('passes a complete form, with either a photo or a transaction ID', () => {
    expect(receiptProblem(ok)).toBeNull();
    expect(receiptProblem({ ...ok, transactionRef: '', fileAssetId: 'enhakkore/member-receipts/x' })).toBeNull();
  });
  it('names the first problem, in the API order', () => {
    expect(receiptProblem({ ...ok, amount: 'x' })).toBe('bookings.pay.problem.amount');
    expect(receiptProblem({ ...ok, methodName: '' })).toBe('bookings.pay.problem.method');
    expect(receiptProblem({ ...ok, transactionRef: '  ' })).toBe('bookings.pay.problem.proof');
    expect(receiptProblem({ ...ok, acceptedTerms: false })).toBe('bookings.pay.problem.terms');
  });
});

describe('hasPendingReceipt', () => {
  it('spots receipts still waiting for the team', () => {
    expect(hasPendingReceipt([{ status: 'APPROVED' }, { status: 'UNDER_VERIFICATION' }])).toBe(true);
    expect(hasPendingReceipt([{ status: 'REJECTED' }])).toBe(false);
  });
});
