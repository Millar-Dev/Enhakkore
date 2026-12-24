import type { FieldDef, ResourceDef } from '@enhakkore/shared';

/**
 * Repair 4 part B, B4: a partner may not tell customers to pay them directly.
 *
 * A sentence is refused when it has payment wording (English or Swahili) and, in the same sentence, a phone
 * number or an account, till or payment number. Numbers alone are not refused: prices, times, dates, plot and
 * room numbers, and a business's own phone number for questions all stay. Only partner saves are checked;
 * the team's are logged as before. Words inside pictures cannot be read here (no image service is used).
 */

/** Payment wording, matched on whole words after lower-casing. Mobile-money names are matched with or without spaces or dashes. */
const PAYMENT_WORDS = [
  // English
  'pay', 'pays', 'paying', 'paid', 'payment', 'payments', 'paybill', 'pay bill', 'till', 'till number', 'send money', 'deposit', 'deposits',
  'send to', 'send it to', 'transfer', 'bank transfer', 'account', 'acc', 'a/c', 'acct', 'account number', 'bank', 'mobile money', 'wire',
  // Mobile money and banks used in Tanzania and nearby
  'm-pesa', 'mpesa', 'm pesa', 'tigo pesa', 'tigopesa', 'mixx', 'mixx by yas', 'airtel money', 'halopesa', 'halo pesa', 't-pesa', 'tpesa',
  'ezypesa', 'ezy pesa', 'crdb', 'nmb', 'nbc', 'selcom', 'lipa', 'lipa namba', 'lipa number',
  // Swahili
  'malipo', 'lipia', 'kulipa', 'ulipe', 'mlipe', 'tuma pesa', 'tuma kwa', 'tuma hela', 'tuma fedha', 'weka pesa', 'akaunti', 'namba ya malipo', 'wakala', 'benki',
];

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/[ -]/g, '[\\s-]?');
const PAYMENT_RE = new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${PAYMENT_WORDS.map(escape).join('|')})(?=$|[^\\p{L}\\p{N}])`, 'iu');

/** A run of digits that may be split by spaces, dashes or dots, with an optional leading +. (Commas end it: 10,000 is a price.) */
const NUMBER_RE = /\+?\d(?:[\d\s.-]*\d)?/g;
const CURRENCY_BEFORE = /(?:tzs|tsh|tshs|sh|shs|ksh|kes|ugx|usd|us\$|\$|eur|€|gbp|£|shilingi|dola)\.?\s*$/i;
const CURRENCY_AFTER = /^\s*(?:\/=|\/-|tzs|tsh|tshs|shs?|ksh|kes|ugx|usd|dollars?|eur|gbp|shillings?|shilingi|dola|%|k\b|m\b)/i;

/** True when this number reads as a phone number or an account, till or payment number. */
function isPaymentNumber(text: string, start: number, raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 5) return false;
  const before = text.slice(Math.max(0, start - 8), start);
  const after = text.slice(start + raw.length, start + raw.length + 12);
  // Prices: thousands written with spaces or dots (50 000, 1.500.000), or beside a currency. A phone starts with 0 or +.
  if (/^[1-9]\d{0,2}(?:[ .]\d{3})+$/.test(raw.trim())) return false;
  if (CURRENCY_BEFORE.test(before) || CURRENCY_AFTER.test(after)) return false;
  // Years and year ranges (2026, 2026-2027) and dates written with dots or dashes.
  if (/^(?:19|20)\d{2}(?:\s*-\s*(?:19|20)\d{2})?$/.test(raw.trim())) return false;
  if (/^\d{1,2}[.-]\d{1,2}[.-](?:19|20)\d{2}$/.test(raw.trim())) return false;
  return true;
}

/**
 * Sentences: split at question and exclamation marks, semicolons and new lines, and at a full stop that ends the
 * text or is followed by a capital letter. "acc. 0150…" and "0755.123.456" stay whole.
 */
function sentences(text: string): string[] {
  return text.split(/[!?;]+|\.(?=\s+\p{Lu})|\.\s*$|\n+/u).filter((part) => part.trim());
}

/** Whether this text tells people to pay to a number. */
export function hasPaymentInstruction(text: string): boolean {
  for (const sentence of sentences(text)) {
    if (!PAYMENT_RE.test(sentence)) continue;
    for (const match of sentence.matchAll(NUMBER_RE)) {
      if (isPaymentNumber(sentence, match.index ?? 0, match[0])) return true;
    }
  }
  return false;
}

/** Field types whose values are the business's own contact or links: never checked. */
const NOT_CHECKED = new Set(['url', 'phone', 'email', 'image', 'gallery', 'video', 'currency', 'money', 'number', 'integer', 'boolean', 'date', 'datetime', 'select', 'multiselect', 'tags', 'country', 'city', 'category', 'place', 'user', 'ref', 'color', 'timezone']);
const NEVER_CHECKED = new Set(['slug', 'id']);

/** The partner-written resources whose public text is checked. */
export const CHECKED_RESOURCES = new Set(['events', 'experiences', 'places']);

function stringsIn(value: unknown, out: string[]): void {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => stringsIn(item, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((item) => stringsIn(item, out));
}

function flagged(field: FieldDef, value: unknown): boolean {
  // Private fields (team-only contacts and notes) are never shown to customers, so they are not checked.
  if (NOT_CHECKED.has(field.type) || NEVER_CHECKED.has(field.name) || field.private) return false;
  const texts: string[] = [];
  stringsIn(value, texts);
  return texts.some(hasPaymentInstruction);
}

const ADVICE: Record<string, string> = {
  places: 'Remove the payment details. Customers pay only with the details Enhakkore gives them. Put your number in the Phone or WhatsApp field instead.',
  default: 'Remove the payment details. Customers pay only with the details Enhakkore gives them after they register.',
};

/**
 * The fields of a partner's save that carry payment instructions, as field → message
 * (`tickets.2.name` for a line of a list). Empty when there are none.
 */
export function paymentInstructionsIn(resource: ResourceDef, input: Record<string, unknown>): Record<string, string> {
  if (!CHECKED_RESOURCES.has(resource.key)) return {};
  const message = ADVICE[resource.key] ?? ADVICE.default!;
  const found: Record<string, string> = {};
  for (const field of resource.fields) {
    if (!(field.name in input)) continue;
    const value = input[field.name];
    if (field.type === 'repeater' && Array.isArray(value) && field.fields) {
      value.forEach((row, index) => {
        if (!row || typeof row !== 'object') return;
        for (const sub of field.fields!) {
          if (sub.name in (row as Record<string, unknown>) && flagged(sub, (row as Record<string, unknown>)[sub.name])) found[`${field.name}.${index}.${sub.name}`] = message;
        }
      });
    } else if (flagged(field, value)) {
      found[field.name] = message;
    }
  }
  return found;
}
