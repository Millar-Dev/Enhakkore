import { formatMoney } from './money';

/**
 * Money owed back on a trip booking or a ticket purchase: the one place its state is worked out,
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
  TICKET_CANCELLED: 'Ticket cancelled',
  TICKETS_CANCELLED: 'Some tickets cancelled',
  EVENT_CANCELLED: 'Event cancelled',
  PRICE_REDUCED: 'Price reduced',
  TICKET_REOPENED: 'Put back onto the reopened ticket, as the holder agreed',
  STILL_TO_PAY: 'Counted towards tickets that were no longer fully paid',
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

/* --------------------------------- Tickets --------------------------------- */

/** One ticket purchase as stored. `quantity` and `amountDue` are what was bought; they never change. */
export interface TicketPurchase {
  status: string;
  quantity: number;
  amountDue: number;
  validQuantity?: number | null;
  currentValue?: number | null;
  /** Money held for it now. */
  amountPaid: number;
}

/** The seven figures of a ticket purchase, and the two that split "returned" and "received". */
export interface TicketFigures {
  originalQuantity: number;
  originalPrice: number;
  validQuantity: number;
  currentValue: number;
  received: number;
  /** Checked by a second person. */
  returned: number;
  /** Recorded as sent, not checked yet: never shown as returned. */
  checking: number;
  retained: number;
  owed: number;
  toPay: number;
  /** The part of what was received that pays for the valid tickets. */
  paying: number;
}

export const TICKET_CLOSED = ['CANCELLED', 'REFUNDED'];

/**
 * Received = paying for valid tickets + still owed + returned or being checked
 * + retained. Every shilling is in exactly one of them.
 */
export function ticketFigures(ticket: TicketPurchase, due?: (MoneyOwed & { amountRetained: number }) | null): TicketFigures {
  const closed = TICKET_CLOSED.includes(ticket.status);
  const currentValue = closed ? 0 : (ticket.currentValue ?? ticket.amountDue);
  const owed = due ? due.amountDue - due.amountRecorded : 0;
  const retained = due?.amountRetained ?? 0;
  const paying = ticket.amountPaid - owed - retained;
  return {
    originalQuantity: ticket.quantity,
    originalPrice: ticket.amountDue,
    validQuantity: closed ? 0 : (ticket.validQuantity ?? ticket.quantity),
    currentValue,
    received: ticket.amountPaid + (due?.amountRecorded ?? 0),
    returned: due?.amountVerified ?? 0,
    checking: due ? due.amountRecorded - due.amountVerified : 0,
    retained,
    owed,
    toPay: Math.max(0, currentValue - paying),
    paying,
  };
}

/** What `quantity` tickets cost when `valid` of them cost `value` together: rounded down, in the holder's favour. */
export const valueOfTickets = (value: number, valid: number, quantity: number) => (quantity >= valid ? value : Math.floor((value * quantity) / valid));

export const AGREED_HOW = ['WHATSAPP', 'PHONE', 'EMAIL', 'IN_PERSON'] as const;
export const AGREED_HOW_LABELS: Record<(typeof AGREED_HOW)[number], string> = { WHATSAPP: 'WhatsApp', PHONE: 'Phone call', EMAIL: 'Email', IN_PERSON: 'In person' };

export const TICKET_CHANGE_LABELS: Record<string, string> = { CANCEL_SOME: 'Some tickets cancelled', CANCEL_ALL: 'Whole purchase closed', REOPEN: 'Reopened', PRICE_REDUCTION: 'Price reduced' };

/** The sentences ticket holders read, in the two languages the owner has approved word for word. */
export const TICKET_LINES = {
  cancelled: { en: 'Your ticket was cancelled.', sw: 'Tiketi yako imeghairiwa.' },
  eventCancelled: { en: 'This event was cancelled. Your ticket is no longer valid.', sw: 'Tukio hili limeghairiwa. Tiketi yako haitumiki tena.' },
  reopenedUsed: {
    en: 'Your ticket is open again. As you agreed, your money that we had to return to you has been used to pay for this ticket.',
    sw: 'Tiketi yako imefunguliwa tena. Kama ulivyokubali, pesa zako tulizopaswa kukurudishia zimetumika kulipia tiketi hii.',
  },
  priceReduced: { en: 'The price of your ticket was reduced.', sw: 'Bei ya tiketi imepunguzwa.' },
  usePhone: { en: 'The team will use the phone number on your ticket.', sw: 'Timu itatumia namba ya simu iliyo kwenye tiketi yako.' },
} as const;

/** "TZS 50,000 is still to pay." */
export const stillToPayLine = (amount: string, locale: 'en' | 'sw' = 'en') => (locale === 'sw' ? `Bado unatakiwa kulipa ${amount}.` : `${amount} is still to pay.`);

/** How many tickets of a purchase still count. The approved Swahili is for two or more; one stays in English. */
const validOfLine = (valid: number, bought: number, locale: 'en' | 'sw') =>
  locale === 'sw' && valid > 1 ? `Tiketi ${valid} kati ya ${bought} ulizonunua bado zinatumika.` : `${valid} of your ${bought} tickets ${valid === 1 ? 'is' : 'are'} valid.`;

/** Before someone deletes their account: what they stay entitled to. */
export const stillOwedLine = (amount: string, locale: 'en' | 'sw' = 'en') =>
  locale === 'sw'
    ? `Enhakkore bado inapaswa kukurudishia ${amount}. Hata ukifuta akaunti yako, bado unastahili kurudishiwa pesa hizi.`
    : `Enhakkore still has to return ${amount} to you. Even if you delete your account, you are still entitled to this money.`;

/**
 * Paid places that deleting an account does not cancel. The approved Swahili
 * speaks of one ticket or one trip; any other number stays in English until
 * its wording is approved.
 */
export function paidStillLine(tickets: number, trips: number, locale: 'en' | 'sw' = 'en'): string | null {
  if (locale === 'sw' && tickets <= 1 && trips <= 1) {
    const one = (what: string) => `Bado una ${what} 1 uliyolipia. Kufuta akaunti yako hakuighairi ${what} hiyo.`;
    return [tickets === 1 ? one('tiketi') : '', trips === 1 ? one('safari') : ''].filter(Boolean).join(' ') || null;
  }
  const parts = [tickets > 0 ? `${tickets} paid ticket${tickets === 1 ? '' : 's'}` : '', trips > 0 ? `${trips} paid trip${trips === 1 ? '' : 's'}` : ''].filter(Boolean);
  return parts.length === 0 ? null : `You still have ${parts.join(' and ')}. Deleting your account does not cancel ${tickets + trips === 1 ? 'it' : 'them'}.`;
}

/** What the holder of a ticket is shown about it. The team's own notes and reasons are never in here. */
export interface HolderTicket {
  reference: string;
  status: string;
  closed: boolean;
  /** The whole event was cancelled, with the message its ticket holders were sent. */
  eventCancelled: boolean;
  eventMessage: string | null;
  validQuantity: number;
  originalQuantity: number;
  currentValue: number;
  toPay: number;
  currency: string;
  /** Opened again with money that was owed back, as the holder agreed. */
  reopenedWithOwedMoney: boolean;
  moneyBack: MoneyBack | null;
}

/** The holder's sentences about one ticket, most important first. Empty when it stands as it was bought. */
export function holderTicketLines(ticket: HolderTicket, locale: 'en' | 'sw' = 'en'): string[] {
  const lines: string[] = [];
  if (ticket.eventCancelled) lines.push(TICKET_LINES.eventCancelled[locale], ...(ticket.eventMessage ? [ticket.eventMessage] : []));
  else if (ticket.closed) lines.push(TICKET_LINES.cancelled[locale]);
  else {
    if (ticket.reopenedWithOwedMoney) lines.push(TICKET_LINES.reopenedUsed[locale]);
    if (ticket.validQuantity < ticket.originalQuantity) lines.push(validOfLine(ticket.validQuantity, ticket.originalQuantity, locale));
    if (ticket.toPay > 0 && (ticket.reopenedWithOwedMoney || ticket.validQuantity < ticket.originalQuantity)) lines.push(stillToPayLine(formatMoney({ amount: ticket.toPay, currency: ticket.currency }), locale));
  }
  return [...lines, ...(ticket.moneyBack ? moneyBackLines(ticket.moneyBack, locale) : [])];
}
