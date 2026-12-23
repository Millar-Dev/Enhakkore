import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

type Tx = Prisma.TransactionClient;

/**
 * Writes a payment recorded by the team into the finance ledger.
 *
 * Booking and ticket payments recorded by the team land here automatically,
 * so the books never depend on someone remembering to enter them twice.
 * Donations never come through this function — they are not income.
 *
 * Maker-checker (P-2, owner's option A): the booking or ticket is confirmed by
 * the caller at once, but the ledger line is written PENDING with the maker in
 * createdById and no checker. It counts in verified totals only after a
 * DIFFERENT person with finance.publish verifies it in Finance
 * (PATCH /cc/finance/transactions/:id), which refuses the maker. Its figures
 * stay locked to the booking's payment.
 */
export async function ledgerIncome(
  tx: Tx | typeof prisma,
  input: {
    amount: number;
    currency: string;
    division: 'TRAVEL' | 'EVENTS' | 'EXPERIENCES' | 'CATERING';
    category: string;
    relatedType: string;
    relatedId: string;
    relatedLabel: string;
    paymentMethod: string;
    reference?: string | null;
    counterparty: string;
    date: Date;
    bookingId?: string;
    registrationId?: string;
    paymentId?: string;
    /** The payment's transaction-reference key (see services/paymentRefs). Unique. */
    refKey?: string | null;
    actorId: string;
    notes?: string | null;
  },
) {
  return tx.financeTransaction.create({
    data: {
      type: 'INCOME',
      date: input.date,
      amount: input.amount,
      currency: input.currency,
      division: input.division,
      category: input.category,
      relatedType: input.relatedType,
      relatedId: input.relatedId,
      relatedLabel: input.relatedLabel,
      paymentMethod: input.paymentMethod,
      reference: input.reference ?? null,
      counterparty: input.counterparty,
      notes: input.notes ?? null,
      status: 'PENDING',
      bookingId: input.bookingId ?? null,
      registrationId: input.registrationId ?? null,
      paymentId: input.paymentId ?? null,
      refKey: input.refKey ?? null,
      createdById: input.actorId,
      verifiedById: null,
      verifiedAt: null,
    },
  });
}

/**
 * Writes money given back on a booking or registration. PENDING, like
 * ledgerIncome: it says a refund was recorded, not that it was received.
 */
export async function ledgerRefund(
  tx: Tx | typeof prisma,
  input: {
    /** Chosen by the caller when it must recognise its own line after a lost answer. */
    id?: string;
    amount: number;
    currency: string;
    division: string;
    relatedType: string;
    relatedId: string;
    relatedLabel: string;
    counterparty: string;
    reference?: string | null;
    paymentMethod?: string | null;
    bookingId?: string;
    registrationId?: string;
    /** The money owed back that this pays (services/refundsDue). */
    refundDueId?: string;
    /** The outgoing transaction's key (see services/paymentRefs). Unique. */
    refKey?: string | null;
    actorId: string;
    notes?: string | null;
  },
) {
  return tx.financeTransaction.create({
    data: {
      ...(input.id ? { id: input.id } : {}),
      type: 'REFUND',
      date: new Date(),
      amount: input.amount,
      currency: input.currency,
      division: input.division,
      category: 'REFUND',
      relatedType: input.relatedType,
      relatedId: input.relatedId,
      relatedLabel: input.relatedLabel,
      paymentMethod: input.paymentMethod ?? null,
      reference: input.reference ?? null,
      counterparty: input.counterparty,
      notes: input.notes ?? null,
      // Same rule as income: PENDING until someone other than the maker verifies it.
      status: 'PENDING',
      bookingId: input.bookingId ?? null,
      registrationId: input.registrationId ?? null,
      refundDueId: input.refundDueId ?? null,
      refKey: input.refKey ?? null,
      createdById: input.actorId,
      verifiedById: null,
      verifiedAt: null,
    },
  });
}

/** Sums rows by currency. Different currencies are never added together. */
export function byCurrency<T extends { currency: string; amount: number }>(rows: T[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) out[row.currency] = (out[row.currency] ?? 0) + row.amount;
  return out;
}
