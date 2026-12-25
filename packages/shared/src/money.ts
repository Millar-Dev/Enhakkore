import { formatInZone, isValidTimeZone } from './time';

/**
 * Money primitives.
 *
 * Every monetary value on the platform is stored as an INTEGER in the currency's
 * minor unit (TZS has 0 decimals, USD/EUR have 2). Never use floats for money.
 *
 * The currency registry is deliberately open-ended: Enhakkore starts in Tanzania
 * but the architecture must not hard-code TZS. Adding a market means adding a row
 * here plus an FX rate source — nothing else in the codebase changes.
 */

export interface CurrencyDefinition {
  /** ISO 4217 code. */
  code: string;
  /** Short symbol used in dense UI (cards, tables). */
  symbol: string;
  /** Number of decimal places in the minor unit. */
  decimals: number;
  /** Human label used in pickers. */
  label: string;
  /** BCP 47 locale used for Intl formatting. */
  locale: string;
}

export const CURRENCIES: Record<string, CurrencyDefinition> = {
  TZS: { code: 'TZS', symbol: 'TZS', decimals: 0, label: 'Tanzanian Shilling', locale: 'en-TZ' },
  KES: { code: 'KES', symbol: 'KSh', decimals: 2, label: 'Kenyan Shilling', locale: 'en-KE' },
  UGX: { code: 'UGX', symbol: 'USh', decimals: 0, label: 'Ugandan Shilling', locale: 'en-UG' },
  RWF: { code: 'RWF', symbol: 'FRw', decimals: 0, label: 'Rwandan Franc', locale: 'en-RW' },
  ZAR: { code: 'ZAR', symbol: 'R', decimals: 2, label: 'South African Rand', locale: 'en-ZA' },
  USD: { code: 'USD', symbol: '$', decimals: 2, label: 'US Dollar', locale: 'en-US' },
  EUR: { code: 'EUR', symbol: '€', decimals: 2, label: 'Euro', locale: 'en-IE' },
  AED: { code: 'AED', symbol: 'AED', decimals: 2, label: 'UAE Dirham', locale: 'en-AE' },
  GBP: { code: 'GBP', symbol: '£', decimals: 2, label: 'British Pound', locale: 'en-GB' },
  NGN: { code: 'NGN', symbol: '₦', decimals: 2, label: 'Nigerian Naira', locale: 'en-NG' },
};

/**
 * The currencies an administrator can price things in. Order is the order the
 * picker shows. Amounts in different currencies are never added together.
 */
export const SUPPORTED_CURRENCIES = ['TZS', 'USD', 'EUR', 'GBP', 'KES', 'NGN', 'UGX', 'RWF', 'ZAR', 'AED'] as const;

export const DEFAULT_CURRENCY = 'TZS';

export interface Money {
  /** Integer amount in the currency's minor unit. */
  amount: number;
  currency: string;
}

export function money(amount: number, currency: string = DEFAULT_CURRENCY): Money {
  return { amount: Math.round(amount), currency };
}

/**
 * The definition for a currency code. An unknown code is described honestly as
 * itself with two decimals — never silently treated as another currency, which
 * would misstate every amount in it.
 */
export function currencyDef(code: string): CurrencyDefinition {
  const known = CURRENCIES[code];
  if (known) return known;
  const safe = (code || DEFAULT_CURRENCY).toUpperCase().slice(0, 3);
  return { code: safe, symbol: safe, decimals: 2, label: safe, locale: 'en' };
}

/** Convert a human-entered major-unit value ("450000", "12.50") to minor units. */
export function toMinor(value: number, currency: string = DEFAULT_CURRENCY): number {
  const { decimals } = currencyDef(currency);
  return Math.round(value * 10 ** decimals);
}

/** Convert stored minor units back to a major-unit number. */
export function toMajor(amount: number, currency: string = DEFAULT_CURRENCY): number {
  const { decimals } = currencyDef(currency);
  return amount / 10 ** decimals;
}

/* -------------------------- Amounts typed by people -------------------------- */

/** Why a typed amount was refused. */
export type MoneyInputProblem = 'empty' | 'invalid' | 'decimals' | 'zero' | 'too_large';
export type MoneyInputResult = { ok: true; minor: number } | { ok: false; problem: MoneyInputProblem };

/** The largest amount any form accepts, in minor units (the API's own limits may be lower). */
const MAX_TYPED_MINOR = 1_000_000_000_000;

/**
 * What a person typed as an amount of `currency`, in its minor units. The one
 * rule for the website, the app and the staff pages.
 *
 * Commas or spaces may separate thousands, in exact groups of three. A dot is
 * the decimal point in currencies with cents (at most two places), and a
 * thousands separator in shillings, which have none. Anything that could mean
 * two different amounts ("250,50", "1.250" dollars, "250.50" shillings) is
 * refused so the person can correct it. Worked out from the digits, never in
 * floating point.
 */
export function parseMoneyInput(text: string, currency: string): MoneyInputResult {
  const no = (problem: MoneyInputProblem): MoneyInputResult => ({ ok: false, problem });
  // The no-break spaces some keyboards and copied text put between thousands.
  const value = text.replace(/[\u00a0\u2009\u202f]/g, ' ').trim();
  if (!value) return no('empty');
  const { decimals } = currencyDef(currency);
  const accepted =
    decimals === 0
      ? /^(\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?: \d{3})+|\d{1,3}(?:\.\d{3})+)$/.exec(value)
      : /^(\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?: \d{3})+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!accepted) return no(/^\d[\d, ]*\.\d+$/.test(value) ? 'decimals' : 'invalid');
  const digits = (accepted[1]!.replace(/\D/g, '') + (accepted[2] ?? '').padEnd(decimals, '0')).replace(/^0+/, '');
  if (!digits) return no('zero');
  if (digits.length > 13 || Number(digits) > MAX_TYPED_MINOR) return no('too_large');
  return { ok: true, minor: Number(digits) };
}

/** A stored amount as a person would type it, for filling in a form: "250", "250.50", "150000". */
export function moneyInputValue(minor: number, currency: string): string {
  const { decimals } = currencyDef(currency);
  const digits = String(Math.round(minor)).padStart(decimals + 1, '0');
  if (decimals === 0) return digits;
  const cents = digits.slice(-decimals);
  return /^0+$/.test(cents) ? digits.slice(0, -decimals) : `${digits.slice(0, -decimals)}.${cents}`;
}

/** What to tell someone whose amount was refused (English; the app has its own translations). */
export function moneyInputHelp(problem: MoneyInputProblem, currency: string): string {
  const def = currencyDef(currency);
  if (problem === 'zero') return 'Enter an amount above zero.';
  if (problem === 'too_large') return 'That amount is larger than can be recorded here.';
  if (def.decimals === 0) {
    return problem === 'decimals' ? `${def.code} has no cents. Enter whole numbers, for example 150,000.` : 'Enter the amount in whole numbers, for example 150,000.';
  }
  return problem === 'decimals' ? 'Use a dot for cents, with one or two decimals, for example 250 or 250.50.' : 'Enter the amount, for example 250 or 250.50.';
}

/* ------------------------------- Trip deposits ------------------------------- */

interface DepositTerms {
  /** The trip's deposit per person, minor units of `depositCurrency`. */
  depositPerPerson: number | null | undefined;
  /** The trip's own currency, which its deposit is set in. */
  depositCurrency: string;
  /** The booking's currency: the price the traveller chose. */
  currency: string;
}

/** True when a trip asks for a deposit but this booking is in another currency, so the full price is due instead. */
export function fullPaymentRequired(terms: DepositTerms): boolean {
  return !!terms.depositPerPerson && terms.depositCurrency !== terms.currency;
}

/**
 * The deposit due on a booking, in the booking's own currency, or null when
 * the full price is due before the place is confirmed: no deposit is set, or
 * it is set in another currency. Amounts are never converted between currencies.
 */
export function bookingDeposit(terms: DepositTerms & { travellers: number; total: number }): number | null {
  if (!terms.depositPerPerson || fullPaymentRequired(terms)) return null;
  return Math.min(terms.depositPerPerson * terms.travellers, terms.total);
}

export interface FormatMoneyOptions {
  /** Render 10,800,000 as "10.8M". Used in stat tiles and dense cards. */
  compact?: boolean;
  /** Hide the currency code/symbol entirely. */
  bare?: boolean;
}

/**
 * Format money for display. Kept dependency-free and deterministic so the same
 * string is produced on the server and in the browser (no hydration mismatch).
 */
export function formatMoney(input: Money, options: FormatMoneyOptions = {}): string {
  const def = currencyDef(input.currency);
  const major = toMajor(input.amount, input.currency);

  let body: string;
  if (options.compact && Math.abs(major) >= 1_000_000) {
    body = `${trimZeros((major / 1_000_000).toFixed(1))}M`;
  } else if (options.compact && Math.abs(major) >= 10_000) {
    body = `${trimZeros((major / 1_000).toFixed(0))}K`;
  } else {
    body = groupDigits(major.toFixed(def.decimals));
  }

  if (options.bare) return body;
  // Symbol-before for Western currencies, code-before for African shillings —
  // matches how prices are actually written in each market.
  return def.decimals === 2 && def.symbol.length <= 2 ? `${def.symbol}${body}` : `${def.symbol} ${body}`;
}

function groupDigits(value: string): string {
  const [whole, fraction] = value.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? `${grouped}.${fraction}` : grouped;
}

function trimZeros(value: string): string {
  return value.replace(/\.0+$/, '');
}

/** Percentage of a goal reached, clamped to 0–100 and rounded to a whole number. */
export function progressPercent(raised: number, goal: number): number {
  if (goal <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((raised / goal) * 100)));
}

/**
 * Repair 4 part B, B4: the customer safety line shown wherever someone registers or books and may pay.
 * English only: a Swahili version needs the owner's approval first, so Swahili screens show this line too.
 */
export const PAYMENT_SAFETY_LINE = 'Pay only with the payment details Enhakkore gives you after you register. Never send money to a number in a description or picture.';

/**
 * Repair 5 (P-5): the payment deadline of a held paid ticket, in the event's own time zone, with the
 * time computed by the server: "Pay by HH:MM (zone)." Owner decision (option C): Swahili screens show
 * only this part, as no Swahili wording is approved; English screens add PAY_BY_RELEASE_SENTENCE.
 */
export function payByDeadline(holdExpiresAt: string | Date, zone: string): string {
  const at = new Date(holdExpiresAt);
  if (Number.isNaN(at.getTime())) return '';
  const timeZone = isValidTimeZone(zone) ? zone : 'UTC';
  let name = timeZone;
  try {
    name = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'long' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? timeZone;
  } catch {
    // Older engines without zone names: the zone's own id is still exact.
  }
  return `Pay by ${formatInZone(at, timeZone, 'time')} (${name}).`;
}

/** The approved English sentence that follows the deadline on English screens. */
export const PAY_BY_RELEASE_SENTENCE = 'Tickets not paid for by then are released.';

/** The complete approved English line: the deadline, then PAY_BY_RELEASE_SENTENCE. */
export function payByLine(holdExpiresAt: string | Date, zone: string): string {
  const deadline = payByDeadline(holdExpiresAt, zone);
  return deadline ? `${deadline} ${PAY_BY_RELEASE_SENTENCE}` : '';
}
