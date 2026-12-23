import type { PaymentReceiptRow, TripPaymentSummary } from '@enhakkore/api-client';
import { currencyDef, parseMoneyInput } from '@enhakkore/shared';

/**
 * A trip booking and its payment, as on the website's application page:
 * the traveller pays by one of the team's published methods, then reports the
 * payment with a receipt or the transaction ID. A receipt is evidence for the
 * team, never proof by itself: the place is confirmed only once a person has
 * checked the money arrived. Nothing here decides that; it only checks the
 * form before it is sent, with the same rules the API applies.
 */

export const APPLICATION_STEPS = ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'] as const;

/** Whether the booking has reached a step of the progress bar. */
export function stepReached(status: string, step: (typeof APPLICATION_STEPS)[number]): boolean {
  if (status === 'COMPLETED') return true;
  const at = APPLICATION_STEPS.indexOf(status as (typeof APPLICATION_STEPS)[number]);
  return at >= APPLICATION_STEPS.indexOf(step);
}

/** A receipt can be sent while the booking is open and money is still owed. */
export function canSendReceipt(status: string, summary: Pick<TripPaymentSummary, 'outstanding'>): boolean {
  return ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'].includes(status) && summary.outstanding > 0;
}

/** The deposit while it is still owed, otherwise the remaining balance. */
export function suggestedAmount(summary: Pick<TripPaymentSummary, 'depositOutstanding' | 'outstanding'>): number {
  return summary.depositOutstanding && summary.depositOutstanding > 0 ? summary.depositOutstanding : summary.outstanding;
}

/** What was typed as an amount of `currency`, in its minor units ("250.50" dollars → 25050), or null when it is not clear. */
export function parseAmount(text: string, currency: string): number | null {
  const typed = parseMoneyInput(text, currency);
  return typed.ok ? typed.minor : null;
}

export function hasPendingReceipt(receipts: Pick<PaymentReceiptRow, 'status'>[]): boolean {
  return receipts.some((r) => r.status === 'SUBMITTED' || r.status === 'UNDER_VERIFICATION');
}

export interface ReceiptForm {
  amount: string;
  methodName: string;
  transactionRef: string;
  fileAssetId: string | null;
  acceptedTerms: boolean;
}

/** The first thing stopping the form from being sent, as a translation key, or null. */
export function receiptProblem(form: ReceiptForm, currency: string): string | null {
  if (parseAmount(form.amount, currency) === null) return currencyDef(currency).decimals ? 'bookings.pay.problem.amountWithCents' : 'bookings.pay.problem.amount';
  if (form.methodName.trim().length < 2) return 'bookings.pay.problem.method';
  if (!form.fileAssetId && !form.transactionRef.trim()) return 'bookings.pay.problem.proof';
  if (!form.acceptedTerms) return 'bookings.pay.problem.terms';
  return null;
}
