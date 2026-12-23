import { formatMoney } from './money';

/**
 * Money owed back on a trip booking: the one place its state is worked out,
 * for the API, the website and the app. Nothing here is stored; it is read off
 * the amounts, so what is shown can never disagree with the figures.
 */

/** Staff-only reminder: a debt older than this is shown as overdue. Nothing else happens. */
export const REFUND_DUE_DAYS = 14;

/** Amounts are integer minor units of one currency; 0 <= verified <= recorded <= due. */
export interface MoneyOwed {
  amountDue: number;
  amountRecorded: number;
  amountVerified: number;
}

export type RefundDueState = 'DUE' | 'CHECKING' | 'PARTLY_RETURNED' | 'REJECTED' | 'OVERDUE' | 'RETURNED' | 'NOTHING_OWED';

export const REFUND_DUE_STATE_LABELS: Record<RefundDueState, string> = {
  DUE: 'Refund due',
  CHECKING: 'Waiting for check',
  PARTLY_RETURNED: 'Partly returned',
  REJECTED: 'Attempt rejected',
  OVERDUE: 'Overdue',
  RETURNED: 'Returned',
  NOTHING_OWED: 'Closed, nothing owed',
};

export const REFUND_CAUSE_LABELS: Record<string, string> = {
  WITHDRAWN: 'The traveller withdrew',
  DECLINED: 'Application declined',
  CANCELLED_BY_TEAM: 'Booking cancelled by the team',
  DEPARTURE_CANCELLED: 'Departure cancelled',
  TRAVELLER_LEFT: 'A traveller was removed',
  OVERPAYMENT: 'Paid more than was due',
  LATE_PAYMENT: 'Paid after the booking closed',
  AFTER_TRIP: 'Given back after the trip',
  OTHER: 'Added by the team',
  RETAINED: 'Kept under the cancellation terms',
  NOT_RECEIVED: 'A payment turned out not to have arrived',
};

/** What is still to be sent, what is waiting for its second check, and what has truly gone back. */
export const refundFigures = (owed: MoneyOwed) => ({
  toSend: Math.max(0, owed.amountDue - owed.amountRecorded),
  checking: Math.max(0, owed.amountRecorded - owed.amountVerified),
  returned: owed.amountVerified,
  /** Not finished until this is zero. */
  open: Math.max(0, owed.amountDue - owed.amountVerified),
});

/** Every label that applies (they combine), most urgent first. */
export function refundDueStates(owed: MoneyOwed & { dueBy?: string | Date | null; rejectedAt?: string | Date | null }, now: number = Date.now()): RefundDueState[] {
  const { toSend, checking, returned, open } = refundFigures(owed);
  if (open === 0) return [returned > 0 ? 'RETURNED' : 'NOTHING_OWED'];
  const states: RefundDueState[] = [];
  if (owed.dueBy && new Date(owed.dueBy).getTime() < now) states.push('OVERDUE');
  if (owed.rejectedAt && toSend > 0) states.push('REJECTED');
  if (toSend > 0) states.push('DUE');
  if (checking > 0) states.push('CHECKING');
  if (returned > 0) states.push('PARTLY_RETURNED');
  return states;
}

/** What a traveller is told about money coming back to them. No staff names, reasons or dates due. */
export interface MoneyBack {
  currency: string;
  /** Still to be sent. */
  owed: number;
  /** Recorded by the team, not yet checked by a second person. */
  checking: number;
  /** Checked: it has gone back. */
  returned: number;
  /** Kept under the trip's cancellation terms, after two people agreed to it. */
  kept: number;
  /** When the last of it was checked, once nothing is left. */
  returnedAt: string | null;
}

/** True while any of it is still to be sent or checked: the booking is not "refunded" yet. */
export const moneyBackOpen = (back: Pick<MoneyBack, 'owed' | 'checking'> | null | undefined): boolean => !!back && (back.owed > 0 || back.checking > 0);

const day = (value: string, locale: 'en' | 'sw') => new Date(value).toLocaleDateString(locale === 'sw' ? 'sw-TZ' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' });

/** The traveller's sentences, each true on its own. Empty when nothing was ever owed. */
export function moneyBackLines(back: MoneyBack, locale: 'en' | 'sw' = 'en'): string[] {
  const money = (amount: number) => formatMoney({ amount, currency: back.currency });
  const sw = locale === 'sw';
  const kept = back.kept > 0 ? [sw ? `${money(back.kept)} zimebaki kwa mujibu wa masharti ya kughairi.` : `${money(back.kept)} is kept under the cancellation terms.`] : [];
  if (!moneyBackOpen(back)) {
    if (back.returned <= 0) return kept;
    if (!back.returnedAt) return [sw ? `${money(back.returned)} zimerudishwa.` : `${money(back.returned)} returned.`, ...kept];
    return [sw ? `${money(back.returned)} zimerudishwa tarehe ${day(back.returnedAt, 'sw')}.` : `${money(back.returned)} returned on ${day(back.returnedAt, 'en')}.`, ...kept];
  }
  const lines: string[] = [];
  if (back.returned > 0) lines.push(sw ? `${money(back.returned)} zimerudishwa.` : `${money(back.returned)} returned.`);
  if (back.checking > 0) lines.push(sw ? `Marejesho ya ${money(back.checking)} yamehifadhiwa na yanasubiri uhakiki.` : `A refund of ${money(back.checking)} has been recorded and is being checked.`);
  if (back.owed > 0) {
    if (back.returned > 0 || back.checking > 0) lines.push(sw ? `Bado ${money(back.owed)} utarudishiwa.` : `${money(back.owed)} still to come.`);
    else lines.push(sw ? `Unastahili kurudishiwa ${money(back.owed)}.` : `${money(back.owed)} is owed back to you.`);
  }
  return [...lines, ...kept];
}
