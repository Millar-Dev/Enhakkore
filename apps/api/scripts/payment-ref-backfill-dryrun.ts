/**
 * P-1 follow-up: historical transaction-reference backfill — DRY RUN ONLY.
 *
 *   npx tsx scripts/payment-ref-backfill-dryrun.ts --dry-run \
 *     --database-url <url> [--out <directory>]
 *
 * Reads every historical payment, ledger income line and payment receipt that
 * has no reference key yet (Payment.refKey, FinanceTransaction.refKey,
 * PaymentReceipt.refNorm all NULL — rows written before migration
 * 20261215113927_payment_reference_keys), and sorts them into:
 *
 *   (a) reliably matched — one real transaction per normalised reference, with
 *       consistent method, amount, currency and booking/receipt links. These
 *       WOULD receive the key in a later, owner-approved apply step.
 *   (b) duplicates       — the same normalised reference on more than one money
 *       record (payment, or ledger line not belonging to that payment).
 *   (c) ambiguous        — junk/empty references, normalisation collisions,
 *       method/amount/currency mismatches, missing links.
 *   (x) not keyable      — rows the current code would never key either
 *       (gateway/simulated payments, references the system generated itself).
 *
 * NOTHING IS WRITTEN. The script refuses to run without --dry-run, uses only
 * findMany/count through a client that throws on any other operation, and
 * prints only record IDs, references and amounts (never names, emails, phones
 * or free-text notes). Duplicates and ambiguous rows are never proposed for a
 * key: they go to a human review list.
 *
 * It does not load apps/api/.env: the database URL must be given explicitly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

/* ------------------------------------------------------------------------- */
/* Rules shared with src/services/paymentRefs.ts (kept identical; a test     */
/* asserts parity). Duplicated so this script never imports src/env, which   */
/* would load a .env file.                                                    */
/* ------------------------------------------------------------------------- */

export const RECORD_METHODS = ['MOBILE_MONEY', 'BANK_TRANSFER', 'CASH', 'CARD', 'OTHER'] as const;

export function normalizeRef(reference: string | null | undefined): string | null {
  if (!reference) return null;
  const norm = reference.toUpperCase().replace(/[\s\-‐-―−]+/g, '');
  return norm ? norm : null;
}

export function refKeyFor(method: string, reference: string | null | undefined): string | null {
  const norm = normalizeRef(reference);
  return norm ? `${method.toUpperCase()}:${norm}` : null;
}

/** Placeholder words staff type when there is no real transaction ID. */
const JUNK_WORDS = new Set([
  'NA', 'N/A', 'NONE', 'NIL', 'NULL', 'CASH', 'TBD', 'TBC', 'PENDING', 'UNKNOWN', 'TEST', 'REF', 'REFERENCE',
  'NOREF', 'NOREFERENCE', 'NO', 'XXX', 'XXXX', 'PAID', 'PAYMENT', 'MPESA', 'BANK', 'TRANSFER', 'DEPOSIT', 'OTHER',
]);
export const MIN_REF_LENGTH = 6;

/** Why a reference cannot identify a transaction, or null when it can. */
export function junkReason(raw: string | null | undefined): string | null {
  const norm = normalizeRef(raw);
  if (!norm) return 'empty_reference';
  if (JUNK_WORDS.has(norm)) return 'placeholder_reference';
  if (!/[A-Z0-9]/.test(norm)) return 'no_letters_or_digits';
  if (/^(.)\1+$/.test(norm)) return 'repeated_character';
  if (norm.replace(/[^A-Z0-9]/g, '').length < MIN_REF_LENGTH) return 'too_short';
  return null;
}

/** References the API invented itself when staff gave none (current code keys none of these). */
export function systemGeneratedReason(raw: string | null | undefined, receiptRefs: Set<string>): string | null {
  const text = (raw ?? '').trim().toUpperCase();
  if (/^PAY-[0-9A-Z]{8}$/.test(text)) return 'system_payment_reference';
  if (/^SIM-/.test(text)) return 'simulated_reference';
  if (/^RCP-[0-9A-Z]{6}$/.test(text) || receiptRefs.has(text)) return 'receipt_number_not_transaction';
  return null;
}

/* ------------------------------------------------------------------------- */
/* Snapshot (rows as read)                                                    */
/* ------------------------------------------------------------------------- */

export interface PaymentRow { id: string; bookingId: string; method: string; provider: string; providerRef: string | null; amount: number; currency: string; status: string; refKey: string | null; note: string | null; refundedAt: Date | null }
export interface LedgerRow { id: string; type: string; amount: number; currency: string; status: string; paymentMethod: string | null; reference: string | null; bookingId: string | null; registrationId: string | null; paymentId: string | null; refKey: string | null }
export interface ReceiptRow { id: string; reference: string; bookingId: string; amount: number; currency: string; transactionRef: string | null; refNorm: string | null; status: string }
export interface TargetRow { id: string; reference: string; status: string; currency: string }

export interface Snapshot {
  payments: PaymentRow[];
  ledger: LedgerRow[];
  receipts: ReceiptRow[];
  bookings: TargetRow[];
  registrations: TargetRow[];
  totals: Record<string, number>;
}

/* ------------------------------------------------------------------------- */
/* Read-only client                                                           */
/* ------------------------------------------------------------------------- */

const READ_OPERATIONS = new Set(['findMany', 'count']);

export class WriteAttemptError extends Error {
  constructor(what: string) {
    super(`payment-ref-backfill-dryrun is read-only: refused ${what}`);
  }
}

/**
 * Wraps a Prisma client so that only `<model>.findMany` and `<model>.count`
 * can be called. Every other model operation (create, update, upsert, delete,
 * …), raw SQL ($executeRaw, $queryRaw, …) and $transaction throw before any
 * query reaches the database.
 */
export function readOnlyClient(client: PrismaClient) {
  const extended = client.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!READ_OPERATIONS.has(operation)) throw new WriteAttemptError(`${model}.${operation}`);
          return query(args);
        },
      },
    },
  });
  return new Proxy(extended, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && prop.startsWith('$') && prop !== '$disconnect' && prop !== '$connect') {
        return () => {
          throw new WriteAttemptError(prop);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as unknown as PrismaClient;
}

const PAGE = 1000;

/** Reads every row in pages (findMany only). */
async function pages<T extends { id: string }>(read: (cursor: string | undefined) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  for (;;) {
    const rows = await read(cursor);
    out.push(...rows);
    if (rows.length < PAGE) return out;
    cursor = rows[rows.length - 1].id;
  }
}

const after = (cursor: string | undefined) => (cursor ? { id: { gt: cursor } } : {});

/** Loads what the classifier needs. Only findMany / count; no names, phones, emails or notes beyond the receipt tag. */
export async function loadSnapshot(db: PrismaClient): Promise<Snapshot> {
  const payments = await pages((cursor) =>
    db.payment.findMany({
      where: { AND: [{ OR: [{ providerRef: { not: null } }, { refKey: { not: null } }, { provider: 'manual' }] }, after(cursor)] },
      select: { id: true, bookingId: true, method: true, provider: true, providerRef: true, amount: true, currency: true, status: true, refKey: true, note: true, refundedAt: true },
      orderBy: { id: 'asc' },
      take: PAGE,
    }),
  );
  const ledger = await pages((cursor) =>
    db.financeTransaction.findMany({
      where: { AND: [{ OR: [{ bookingId: { not: null } }, { registrationId: { not: null } }, { paymentId: { not: null } }, { refKey: { not: null } }] }, after(cursor)] },
      select: { id: true, type: true, amount: true, currency: true, status: true, paymentMethod: true, reference: true, bookingId: true, registrationId: true, paymentId: true, refKey: true },
      orderBy: { id: 'asc' },
      take: PAGE,
    }),
  );
  const receipts = await pages((cursor) =>
    db.paymentReceipt.findMany({
      where: { AND: [{ OR: [{ transactionRef: { not: null } }, { refNorm: { not: null } }] }, after(cursor)] },
      select: { id: true, reference: true, bookingId: true, amount: true, currency: true, transactionRef: true, refNorm: true, status: true },
      orderBy: { id: 'asc' },
      take: PAGE,
    }),
  );
  const bookingIds = [...new Set([...payments.map((p) => p.bookingId), ...receipts.map((r) => r.bookingId), ...ledger.flatMap((l) => (l.bookingId ? [l.bookingId] : []))])];
  const registrationIds = [...new Set(ledger.flatMap((l) => (l.registrationId ? [l.registrationId] : [])))];
  const bookings: TargetRow[] = [];
  for (let i = 0; i < bookingIds.length; i += PAGE) {
    bookings.push(...(await db.booking.findMany({ where: { id: { in: bookingIds.slice(i, i + PAGE) } }, select: { id: true, reference: true, status: true, currency: true } })));
  }
  const registrations: TargetRow[] = [];
  for (let i = 0; i < registrationIds.length; i += PAGE) {
    registrations.push(...(await db.eventRegistration.findMany({ where: { id: { in: registrationIds.slice(i, i + PAGE) } }, select: { id: true, reference: true, status: true, currency: true } })));
  }
  const totals = {
    payments: await db.payment.count(),
    paymentsWithoutRefKey: await db.payment.count({ where: { refKey: null } }),
    manualPaymentsWithoutRefKey: await db.payment.count({ where: { refKey: null, provider: 'manual' } }),
    ledgerLines: await db.financeTransaction.count(),
    ledgerIncomeLinkedWithoutRefKey: await db.financeTransaction.count({ where: { refKey: null, type: 'INCOME', OR: [{ bookingId: { not: null } }, { registrationId: { not: null } }] } }),
    receipts: await db.paymentReceipt.count(),
    receiptsWithRefWithoutRefNorm: await db.paymentReceipt.count({ where: { refNorm: null, transactionRef: { not: null } } }),
  };
  return { payments, ledger, receipts, bookings, registrations, totals };
}

/* ------------------------------------------------------------------------- */
/* Classification                                                             */
/* ------------------------------------------------------------------------- */

export type ClassName = 'reliably_matched' | 'duplicate' | 'ambiguous' | 'not_keyable';
export type DuplicateKind = 'same_target_same_amount' | 'same_target_different_amount' | 'different_targets' | 'refund_or_cancel_involved';
export type Table = 'Payment' | 'FinanceTransaction' | 'PaymentReceipt';

export interface RowOut {
  table: Table;
  id: string;
  role: 'payment' | 'ledger_line' | 'receipt';
  /** Payment/ledger event this row belongs to (receipts linked to a payment share it). */
  eventId: string | null;
  rawReference: string | null;
  amount: number;
  currency: string;
  method: string | null;
  status: string;
  target: string | null;
  targetStatus: string | null;
  /** The key already stored (rows keyed after the migration are shown for context, never changed). */
  currentKey: string | null;
  historical: boolean;
  /** Key the apply step would write. Set only for class (a) historical rows. */
  proposedKey: string | null;
}

export interface GroupOut {
  groupId: string;
  normalisedReference: string | null;
  class: ClassName;
  duplicateKind: DuplicateKind | null;
  reasons: string[];
  moneyEvents: number;
  countedEvents: number;
  rows: RowOut[];
  proposedAction: string;
}

export const PROPOSED_ACTIONS: Record<ClassName, string> = {
  reliably_matched: 'PROPOSE KEY: after owner approval of these IDs, write Payment.refKey / FinanceTransaction.refKey = "<METHOD>:<NORM>" and PaymentReceipt.refNorm = "<NORM>" on the historical rows listed. Rows already keyed are left alone.',
  duplicate: 'HUMAN REVIEW: never auto-keyed. Finance decides which record (if any) is the real payment; any correction (reversal, refund line, merge into a split allocation) is a separate, owner-approved financial action.',
  ambiguous: 'HUMAN REVIEW: never auto-keyed. Correct or confirm the reference, method, amount or link first; the row can be re-classified by a later dry run.',
  not_keyable: 'NO ACTION: the current code would not key these either (gateway/simulated payments, or references the system generated because none was given).',
};

interface MoneyEvent {
  id: string;
  kind: 'payment' | 'ledger';
  raw: string | null;
  norm: string | null;
  method: string | null;
  amount: number;
  currency: string;
  target: string | null; // "booking:<id>" | "registration:<id>"
  counted: boolean;
  refundOrCancel: boolean;
  reasons: string[];
  rows: RowOut[];
  keyed: boolean;
}

const COUNTED_LINE = new Set(['VERIFIED', 'PENDING']);
const CLOSED_TARGET = new Set(['CANCELLED', 'REFUNDED', 'DECLINED']);
const upperTrim = (value: string | null | undefined) => (value ?? '').trim().toUpperCase();

export interface Report {
  mode: 'dry-run';
  generatedAt: string;
  database: string;
  rules: Record<string, unknown>;
  totals: Record<string, number>;
  summary: {
    historicalRows: Record<Table, number>;
    rowsByClass: Record<ClassName, Record<Table, number>>;
    groupsByClass: Record<ClassName, number>;
    duplicateKinds: Record<string, number>;
    ambiguousReasons: Record<string, number>;
    notKeyableReasons: Record<string, number>;
    proposedKeys: Record<Table, number>;
  };
  groups: GroupOut[];
  reviewList: { groupId: string; class: ClassName; normalisedReference: string | null; reasons: string[]; duplicateKind: DuplicateKind | null; rowIds: string[] }[];
  proposedActions: typeof PROPOSED_ACTIONS;
}

export function classify(snapshot: Snapshot, options: { database?: string; now?: Date } = {}): Report {
  const bookings = new Map(snapshot.bookings.map((b) => [b.id, b]));
  const registrations = new Map(snapshot.registrations.map((r) => [r.id, r]));
  const receiptByRef = new Map(snapshot.receipts.map((r) => [r.reference.toUpperCase(), r]));
  const receiptRefs = new Set(receiptByRef.keys());
  const linesByPayment = new Map<string, LedgerRow[]>();
  for (const line of snapshot.ledger) {
    if (line.paymentId) linesByPayment.set(line.paymentId, [...(linesByPayment.get(line.paymentId) ?? []), line]);
  }
  const paymentIds = new Set(snapshot.payments.map((p) => p.id));
  const refundLineTargets = new Set(
    snapshot.ledger.filter((l) => l.type === 'REFUND' && l.status !== 'CANCELLED').flatMap((l) => [l.bookingId ? `booking:${l.bookingId}` : null, l.registrationId ? `registration:${l.registrationId}` : null].filter(Boolean) as string[]),
  );
  const targetInfo = (target: string | null) => {
    if (!target) return null;
    const [kind, id] = target.split(':');
    return (kind === 'booking' ? bookings.get(id) : registrations.get(id)) ?? null;
  };
  const targetLabel = (target: string | null) => {
    const info = targetInfo(target);
    return target ? `${target.split(':')[0]}:${info?.reference ?? `missing(${target.split(':')[1]})`}` : null;
  };

  const linkedReceipts = new Set<string>();
  const events: MoneyEvent[] = [];
  const notKeyable: GroupOut[] = [];

  const receiptRow = (r: ReceiptRow, eventId: string | null): RowOut => ({
    table: 'PaymentReceipt', id: r.id, role: 'receipt', eventId, rawReference: r.transactionRef, amount: r.amount, currency: r.currency, method: null, status: r.status,
    target: targetLabel(`booking:${r.bookingId}`), targetStatus: bookings.get(r.bookingId)?.status ?? null, currentKey: r.refNorm, historical: r.refNorm === null, proposedKey: null,
  });
  const lineRow = (l: LedgerRow, eventId: string): RowOut => {
    const target = l.registrationId ? `registration:${l.registrationId}` : l.bookingId ? `booking:${l.bookingId}` : null;
    return {
      table: 'FinanceTransaction', id: l.id, role: 'ledger_line', eventId, rawReference: l.reference, amount: l.amount, currency: l.currency, method: l.paymentMethod, status: l.status,
      target: targetLabel(target), targetStatus: targetInfo(target)?.status ?? null, currentKey: l.refKey, historical: l.refKey === null, proposedKey: null,
    };
  };

  /* Payment events (manual payments). */
  for (const p of snapshot.payments) {
    const target = `booking:${p.bookingId}`;
    const paymentRow: RowOut = {
      table: 'Payment', id: p.id, role: 'payment', eventId: p.id, rawReference: p.providerRef, amount: p.amount, currency: p.currency, method: p.method, status: p.status,
      target: targetLabel(target), targetStatus: bookings.get(p.bookingId)?.status ?? null, currentKey: p.refKey, historical: p.refKey === null, proposedKey: null,
    };
    const lines = (linesByPayment.get(p.id) ?? []).filter((l) => l.type === 'INCOME');
    const rows: RowOut[] = [paymentRow, ...lines.map((l) => lineRow(l, p.id))];
    const tag = p.note?.match(/^Receipt (RCP-[0-9A-Z]+)/i)?.[1]?.toUpperCase();
    const receipt = tag ? receiptByRef.get(tag) : undefined;
    if (receipt && receipt.transactionRef) {
      linkedReceipts.add(receipt.id);
      rows.push(receiptRow(receipt, p.id));
    }
    if (p.provider !== 'manual' || p.method === 'MOCK') {
      notKeyable.push(single(`P:${p.id}`, rows, 'gateway_or_simulated_payment'));
      continue;
    }
    const generated = systemGeneratedReason(p.providerRef, receiptRefs);
    if (generated && !p.refKey) {
      notKeyable.push(single(`P:${p.id}`, rows, generated));
      continue;
    }
    if (!['SUCCEEDED', 'REFUNDED'].includes(p.status)) {
      notKeyable.push(single(`P:${p.id}`, rows, `payment_not_settled_${p.status.toLowerCase()}`));
      continue;
    }
    const reasons: string[] = [];
    if (lines.length === 0) reasons.push('missing_link:payment_without_ledger_line');
    if (lines.length > 1) reasons.push('missing_link:payment_with_several_ledger_lines');
    for (const l of lines) {
      if (l.amount !== p.amount) reasons.push('amount_mismatch:payment_vs_ledger');
      if (l.currency !== p.currency) reasons.push('currency_mismatch:payment_vs_ledger');
      if (!l.paymentMethod) reasons.push('missing_link:ledger_line_without_method');
      else if (l.paymentMethod !== p.method) reasons.push('method_mismatch:payment_vs_ledger');
      if (l.bookingId && l.bookingId !== p.bookingId) reasons.push('missing_link:ledger_line_on_other_booking');
      if (l.reference && normalizeRef(l.reference) !== normalizeRef(p.providerRef) && !systemGeneratedReason(l.reference, receiptRefs)) reasons.push('reference_mismatch:payment_vs_ledger');
    }
    if (tag && !receipt) reasons.push('missing_link:receipt_named_in_payment_not_found');
    if (receipt) {
      if (receipt.amount !== p.amount) reasons.push('amount_mismatch:receipt_vs_payment');
      if (receipt.currency !== p.currency) reasons.push('currency_mismatch:receipt_vs_payment');
      if (receipt.bookingId !== p.bookingId) reasons.push('missing_link:receipt_on_other_booking');
      if (receipt.status !== 'APPROVED') reasons.push('missing_link:receipt_not_approved');
    }
    const booking = bookings.get(p.bookingId);
    if (booking && booking.currency !== p.currency) reasons.push('currency_mismatch:payment_vs_booking');
    const refundOrCancel = p.status === 'REFUNDED' || !!p.refundedAt || lines.some((l) => l.status === 'CANCELLED') || CLOSED_TARGET.has(booking?.status ?? '') || refundLineTargets.has(target);
    events.push({
      id: p.id, kind: 'payment', raw: p.providerRef, norm: normalizeRef(p.providerRef), method: p.method, amount: p.amount, currency: p.currency, target,
      counted: p.status === 'SUCCEEDED', refundOrCancel, reasons, rows, keyed: p.refKey !== null,
    });
  }

  /* Ledger-only events: income lines on bookings/registrations with no payment (tickets, mostly). */
  for (const l of snapshot.ledger) {
    if (l.type !== 'INCOME') continue;
    if (l.paymentId && paymentIds.has(l.paymentId)) continue;
    if (!l.bookingId && !l.registrationId && !l.refKey) continue;
    const target = l.registrationId ? `registration:${l.registrationId}` : l.bookingId ? `booking:${l.bookingId}` : null;
    const rows = [lineRow(l, l.id)];
    const generated = systemGeneratedReason(l.reference, receiptRefs);
    if (!l.refKey && (generated || !l.reference)) {
      notKeyable.push(single(`L:${l.id}`, rows, generated ?? 'no_reference_given'));
      continue;
    }
    const reasons: string[] = [];
    const info = targetInfo(target);
    if (l.paymentId) reasons.push('missing_link:ledger_line_payment_not_found');
    if (target && !info) reasons.push('missing_link:ledger_target_not_found');
    if (!l.paymentMethod) reasons.push('missing_link:ledger_line_without_method');
    if (info && info.currency !== l.currency) reasons.push('currency_mismatch:ledger_vs_target');
    events.push({
      id: l.id, kind: 'ledger', raw: l.reference, norm: normalizeRef(l.reference), method: l.paymentMethod, amount: l.amount, currency: l.currency, target,
      counted: COUNTED_LINE.has(l.status), refundOrCancel: l.status === 'CANCELLED' || CLOSED_TARGET.has(info?.status ?? '') || (target ? refundLineTargets.has(target) : false), reasons, rows, keyed: l.refKey !== null,
    });
  }

  /* Group by normalised reference (method-agnostic, like the P-1 check). */
  const groups: GroupOut[] = [];
  const byNorm = new Map<string, { events: MoneyEvent[]; receipts: ReceiptRow[] }>();
  for (const event of events) {
    const junk = junkReason(event.raw);
    if (junk && !event.keyed) {
      groups.push(finish(`J:${event.id}`, event.norm, [event], [], [`junk_reference:${junk}`, ...event.reasons]));
      continue;
    }
    const norm = event.norm ?? `(none:${event.id})`;
    const entry = byNorm.get(norm) ?? { events: [], receipts: [] };
    entry.events.push(event);
    byNorm.set(norm, entry);
  }
  for (const receipt of snapshot.receipts) {
    if (linkedReceipts.has(receipt.id) || !receipt.transactionRef) continue;
    const junk = junkReason(receipt.transactionRef);
    if (junk && receipt.refNorm === null) {
      groups.push({
        groupId: `J:${receipt.id}`, normalisedReference: normalizeRef(receipt.transactionRef), class: 'ambiguous', duplicateKind: null, reasons: [`junk_reference:${junk}`],
        moneyEvents: 0, countedEvents: 0, rows: [receiptRow(receipt, null)], proposedAction: PROPOSED_ACTIONS.ambiguous,
      });
      continue;
    }
    const norm = normalizeRef(receipt.transactionRef)!;
    const entry = byNorm.get(norm) ?? { events: [], receipts: [] };
    entry.receipts.push(receipt);
    byNorm.set(norm, entry);
  }

  for (const [norm, entry] of byNorm) {
    const reasons: string[] = [];
    const evs = entry.events;
    if (evs.length > 1) {
      const raws = new Set(evs.map((e) => upperTrim(e.raw)));
      if (raws.size > 1) reasons.push('normalisation_collision:raw_text_differs_only_by_spaces_or_dashes');
      const methods = new Set(evs.map((e) => e.method ?? '?'));
      if (methods.size > 1) reasons.push('method_mismatch:same_reference_under_different_methods');
      const currencies = new Set(evs.map((e) => e.currency));
      if (currencies.size > 1) reasons.push('currency_mismatch:same_reference_different_currencies');
    }
    const eventTargets = new Set(evs.map((e) => e.target));
    for (const r of entry.receipts) {
      if (evs.length === 0) continue;
      if (!eventTargets.has(`booking:${r.bookingId}`)) reasons.push('missing_link:receipt_on_other_booking');
      if (r.status === 'APPROVED') reasons.push('missing_link:approved_receipt_without_its_payment');
    }
    if (evs.length === 0) {
      const targets = new Set(entry.receipts.map((r) => r.bookingId));
      if (targets.size > 1) reasons.push('receipts_only:same_reference_on_several_bookings');
      if (entry.receipts.some((r) => r.status === 'APPROVED')) reasons.push('missing_link:approved_receipt_without_its_payment');
    }
    for (const e of evs) reasons.push(...e.reasons);
    groups.push(finish(`N:${norm}`, norm.startsWith('(none') ? null : norm, evs, entry.receipts, reasons));
  }

  function single(groupId: string, rows: RowOut[], reason: string): GroupOut {
    return { groupId, normalisedReference: normalizeRef(rows[0].rawReference), class: 'not_keyable', duplicateKind: null, reasons: [reason], moneyEvents: 1, countedEvents: 0, rows, proposedAction: PROPOSED_ACTIONS.not_keyable };
  }

  function finish(groupId: string, norm: string | null, evs: MoneyEvent[], looseReceipts: ReceiptRow[], rawReasons: string[]): GroupOut {
    const reasons = [...new Set(rawReasons)].sort();
    const rows = [...evs.flatMap((e) => e.rows), ...looseReceipts.map((r) => receiptRow(r, null))];
    const counted = evs.filter((e) => e.counted).length;
    let duplicateKind: DuplicateKind | null = null;
    if (evs.length > 1) {
      if (evs.some((e) => e.refundOrCancel || !e.counted)) duplicateKind = 'refund_or_cancel_involved';
      else if (new Set(evs.map((e) => e.target)).size > 1) duplicateKind = 'different_targets';
      else if (new Set(evs.map((e) => e.amount)).size === 1) duplicateKind = 'same_target_same_amount';
      else duplicateKind = 'same_target_different_amount';
    }
    const cls: ClassName = reasons.length > 0 ? 'ambiguous' : evs.length > 1 ? 'duplicate' : 'reliably_matched';
    if (cls === 'reliably_matched' && norm) {
      const e = evs[0];
      const key = e ? `${(e.method ?? '').toUpperCase()}:${norm}` : null;
      for (const row of rows) {
        if (!row.historical) continue;
        // Receipts get the bare normalised reference (refNorm, not unique); the
        // payment and its ledger line(s) get the same <METHOD>:<NORM> key, as
        // the current code writes them.
        if (row.table === 'PaymentReceipt') row.proposedKey = norm;
        else if (key) row.proposedKey = key;
      }
    }
    return { groupId, normalisedReference: norm, class: cls, duplicateKind, reasons, moneyEvents: evs.length, countedEvents: counted, rows, proposedAction: PROPOSED_ACTIONS[cls] };
  }

  groups.push(...notKeyable);
  // Groups where every row already holds its key need no decision; keep them out of the classes.
  const relevant = groups.filter((g) => g.rows.some((r) => r.historical)).sort((a, b) => a.class.localeCompare(b.class) || a.groupId.localeCompare(b.groupId));

  const tables: Table[] = ['Payment', 'FinanceTransaction', 'PaymentReceipt'];
  const zero = () => Object.fromEntries(tables.map((t) => [t, 0])) as Record<Table, number>;
  const classes: ClassName[] = ['reliably_matched', 'duplicate', 'ambiguous', 'not_keyable'];
  const rowsByClass = Object.fromEntries(classes.map((c) => [c, zero()])) as Record<ClassName, Record<Table, number>>;
  const historicalRows = zero();
  const proposedKeys = zero();
  const tally = (into: Record<string, number>, key: string) => (into[key] = (into[key] ?? 0) + 1);
  const duplicateKinds: Record<string, number> = {};
  const ambiguousReasons: Record<string, number> = {};
  const notKeyableReasons: Record<string, number> = {};
  const groupsByClass = Object.fromEntries(classes.map((c) => [c, 0])) as Record<ClassName, number>;
  for (const g of relevant) {
    groupsByClass[g.class] += 1;
    if (g.class === 'duplicate' && g.duplicateKind) tally(duplicateKinds, g.duplicateKind);
    if (g.class === 'ambiguous') for (const reason of g.reasons) tally(ambiguousReasons, reason.split(':')[0]);
    if (g.class === 'not_keyable') for (const reason of g.reasons) tally(notKeyableReasons, reason);
    for (const row of g.rows) {
      if (!row.historical) continue;
      historicalRows[row.table] += 1;
      rowsByClass[g.class][row.table] += 1;
      if (row.proposedKey) proposedKeys[row.table] += 1;
    }
  }

  return {
    mode: 'dry-run',
    generatedAt: (options.now ?? new Date()).toISOString(),
    database: options.database ?? 'unknown',
    rules: {
      normalisation: 'upper-case; whitespace and every dash removed (identical to src/services/paymentRefs.ts)',
      key: '<METHOD>:<NORM> on Payment and FinanceTransaction; <NORM> on PaymentReceipt.refNorm',
      grouping: 'method-agnostic, by normalised reference (as the P-1 check)',
      junk: { minLength: MIN_REF_LENGTH, placeholders: [...JUNK_WORDS].sort() },
      countedStatuses: { payment: ['SUCCEEDED'], ledger: [...COUNTED_LINE] },
      precedence: 'any ambiguity reason → (c) ambiguous; else more than one money record → (b) duplicate; else (a) reliably matched',
    },
    totals: snapshot.totals,
    summary: { historicalRows, rowsByClass, groupsByClass, duplicateKinds, ambiguousReasons, notKeyableReasons, proposedKeys },
    groups: relevant,
    reviewList: relevant
      .filter((g) => g.class === 'duplicate' || g.class === 'ambiguous')
      .map((g) => ({ groupId: g.groupId, class: g.class, normalisedReference: g.normalisedReference, reasons: g.reasons, duplicateKind: g.duplicateKind, rowIds: g.rows.filter((r) => r.historical).map((r) => `${r.table}:${r.id}`) })),
    proposedActions: PROPOSED_ACTIONS,
  };
}

/* ------------------------------------------------------------------------- */
/* Output                                                                     */
/* ------------------------------------------------------------------------- */

const CLASS_TITLES: Record<ClassName, string> = {
  reliably_matched: '(a) Reliably matched',
  duplicate: '(b) Duplicates',
  ambiguous: '(c) Ambiguous',
  not_keyable: '(x) Not keyable (no action)',
};

export function renderMarkdown(report: Report, maxRowsPerClass = 200): string {
  const s = report.summary;
  const out: string[] = [];
  out.push('# Payment reference backfill — dry run', '');
  out.push(`- Mode: **${report.mode}** (nothing was written)`, `- Generated: ${report.generatedAt}`, `- Database: ${report.database}`, '');
  out.push('## Totals in the database', '', '| count | value |', '|---|---|');
  for (const [k, v] of Object.entries(report.totals)) out.push(`| ${k} | ${v} |`);
  out.push('', '## Historical rows by class', '', '| class | groups | Payment | FinanceTransaction | PaymentReceipt |', '|---|---|---|---|---|');
  for (const c of Object.keys(s.rowsByClass) as ClassName[]) {
    const r = s.rowsByClass[c];
    out.push(`| ${CLASS_TITLES[c]} | ${s.groupsByClass[c]} | ${r.Payment} | ${r.FinanceTransaction} | ${r.PaymentReceipt} |`);
  }
  out.push(`| **all historical rows** | | ${s.historicalRows.Payment} | ${s.historicalRows.FinanceTransaction} | ${s.historicalRows.PaymentReceipt} |`);
  out.push(`| keys that WOULD be written | | ${s.proposedKeys.Payment} | ${s.proposedKeys.FinanceTransaction} | ${s.proposedKeys.PaymentReceipt} |`, '');
  const kv = (title: string, obj: Record<string, number>) => {
    out.push(`**${title}:** ${Object.keys(obj).length ? Object.entries(obj).map(([k, v]) => `${k} ${v}`).join(', ') : 'none'}`, '');
  };
  kv('Duplicate groups by kind', s.duplicateKinds);
  kv('Ambiguous groups by reason', s.ambiguousReasons);
  kv('Not-keyable groups by reason', s.notKeyableReasons);
  for (const c of Object.keys(CLASS_TITLES) as ClassName[]) {
    const groups = report.groups.filter((g) => g.class === c);
    out.push(`## ${CLASS_TITLES[c]} — ${groups.length} group(s)`, '', `Proposed action: ${report.proposedActions[c]}`, '');
    if (!groups.length) continue;
    out.push('| group | kind / reasons | table | id | reference | amount | method | status | target | current key | proposed key |', '|---|---|---|---|---|---|---|---|---|---|---|');
    let printed = 0;
    for (const g of groups) {
      for (const r of g.rows) {
        if (printed >= maxRowsPerClass) break;
        printed += 1;
        const why = [g.duplicateKind, ...g.reasons].filter(Boolean).join('; ');
        out.push(`| ${g.groupId} | ${why || '—'} | ${r.table} | ${r.id} | ${r.rawReference ?? '—'} | ${r.amount} ${r.currency} | ${r.method ?? '—'} | ${r.status} | ${r.target ?? '—'}${r.targetStatus ? ` (${r.targetStatus})` : ''} | ${r.currentKey ?? '—'} | ${r.proposedKey ?? (r.historical ? '—' : 'already keyed')} |`);
      }
    }
    if (printed >= maxRowsPerClass) out.push('', `(truncated at ${maxRowsPerClass} rows; the JSON file has all of them)`);
    out.push('');
  }
  out.push('## Review list (duplicates and ambiguous — never auto-keyed)', '');
  if (!report.reviewList.length) out.push('Empty.');
  for (const item of report.reviewList) out.push(`- ${item.groupId} — ${item.class}${item.duplicateKind ? ` (${item.duplicateKind})` : ''} — ${item.reasons.join('; ') || '—'} — ${item.rowIds.join(', ')}`);
  out.push('');
  return out.join('\n');
}

/** Describes the database without credentials: provider plus file path, or host/database only. */
export function describeDatabase(url: string): string {
  if (url.startsWith('file:')) return `sqlite ${url.slice(5)}`;
  try {
    const parsed = new URL(url);
    return `postgresql ${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}${parsed.pathname}`;
  } catch {
    return 'unrecognised URL';
  }
}

/** A fingerprint of the rows read, so two runs can be compared. Never includes secrets. */
export function snapshotFingerprint(snapshot: Snapshot): string {
  return createHash('sha256').update(JSON.stringify([snapshot.payments, snapshot.ledger, snapshot.receipts])).digest('hex').slice(0, 16);
}

/* ------------------------------------------------------------------------- */
/* CLI                                                                        */
/* ------------------------------------------------------------------------- */

export interface CliResult { code: number; jsonPath?: string; mdPath?: string; report?: Report }

function argValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  if (i >= 0) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`${name}=`));
  return eq ? eq.slice(name.length + 1) : undefined;
}

export async function main(argv: string[], log: (line: string) => void = console.log): Promise<CliResult> {
  if (!argv.includes('--dry-run')) {
    log('Refusing to run: pass --dry-run. This script only reads and reports; there is no apply mode.');
    return { code: 2 };
  }
  if (argv.includes('--apply') || argv.includes('--write')) {
    log('Refusing to run: this script has no apply mode. The apply step is a separate, owner-approved tool.');
    return { code: 2 };
  }
  const url = argValue(argv, '--database-url') ?? process.env.BACKFILL_DATABASE_URL;
  if (!url) {
    log('Refusing to run: give the database explicitly with --database-url <url> (or BACKFILL_DATABASE_URL). .env files are not read.');
    return { code: 2 };
  }
  const outDir = path.resolve(argValue(argv, '--out') ?? '.');
  const raw = new PrismaClient({ datasources: { db: { url } }, log: ['error'] });
  try {
    const db = readOnlyClient(raw);
    const snapshot = await loadSnapshot(db);
    const report = classify(snapshot, { database: describeDatabase(url) });
    (report.totals as Record<string, number | string>).fingerprint = snapshotFingerprint(snapshot);
    fs.mkdirSync(outDir, { recursive: true });
    const stamp = report.generatedAt.replace(/[:.]/g, '-');
    const jsonPath = path.join(outDir, `payment-ref-backfill-dryrun-${stamp}.json`);
    const mdPath = path.join(outDir, `payment-ref-backfill-dryrun-${stamp}.md`);
    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
    fs.writeFileSync(mdPath, renderMarkdown(report));
    const s = report.summary;
    log(`dry run complete (nothing written) — ${report.database}`);
    log(`groups: a=${s.groupsByClass.reliably_matched} b=${s.groupsByClass.duplicate} c=${s.groupsByClass.ambiguous} x=${s.groupsByClass.not_keyable}`);
    log(`json: ${jsonPath}`);
    log(`markdown: ${mdPath}`);
    return { code: 0, jsonPath, mdPath, report };
  } finally {
    await raw.$disconnect();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (result) => process.exit(result.code),
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    },
  );
}
