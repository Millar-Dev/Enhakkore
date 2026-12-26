import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { PAYMENT_RECORD_METHODS, bookingDeposit, formatMoney, fullPaymentRequired, paymentEvidenceProblem } from '@enhakkore/shared';
import { ApiError, pageParams, paginated, route } from '../lib/http';
import { paymentReference, shortCode } from '../lib/ids';
import { parseList } from '../lib/json';
import { prisma } from '../lib/prisma';
import { requireConfirmedEmail } from '../services/emailGate';
import { isTransactionConflict, retryOnConflict } from '../lib/txConflict';
import { assertPermission, requireAuth, requireStaff } from '../middleware/auth';
import { audit, auditRow } from '../services/audit';
import { confirmBooking } from '../services/bookings';
import { deletedAmong } from '../services/deletedAccounts';
import { ledgerIncome } from '../services/ledger';
import { OPEN_STATUSES, excessOf, forTraveller, freeMoney, lockBooking, moneyBackFor, outstandingOf, owedBackNotConfirmed, owedSentence, paymentStatusNow, shownStatuses, takePayment, tellFinanceOwed, type Owed } from '../services/refundsDue';
import { REFERENCE_USED_MESSAGE, claimFile, claimReference, normalizeTransactionRef, paymentRefKey, referenceAlreadyPaid, withReferenceGuard } from '../services/paymentRefs';
import { notify, notifyStaff } from '../services/notifications';
import { paymentGateway } from '../services/payments';
import { MAX_MANUAL_PAYMENT, assertAmountCurrency } from '../services/payments/policy';
import { assetBelongsTo, baseUrlOf, fileStorage } from '../services/storage';
import { notifyTeam } from '../services/whatsapp';

/**
 * Trip payments: the deposit (part of the price, never on top), receipts the
 * traveller uploads after paying by an authorised method, and the team's
 * verification. An uploaded receipt is evidence for the team, never proof of
 * payment by itself: a place is confirmed only once a person has checked the
 * money arrived and approved it.
 */
export const tripPaymentsMember = Router();
export const tripPaymentsAdmin = Router();

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  AWAITING_PAYMENT: 'Awaiting payment',
  RECEIPT_SUBMITTED: 'Receipt submitted',
  UNDER_VERIFICATION: 'Under verification',
  APPROVED: 'Payment approved',
  REJECTED: 'Payment rejected',
  REFUNDED: 'Refunded',
  CANCELLED: 'Cancelled',
};

type BookingMoney = { travellers: number; totalAmount: number; amountPaid: number; currency: string; status: string; refundDue?: { amountDue: number; amountRecorded: number; amountVerified: number; amountRetained: number } | null };
type TripDeposit = { depositAmount: number | null; currency: string };

/** The deposit due on a booking, or null when the full price is due before the place is confirmed. */
export function depositOf(booking: Pick<BookingMoney, 'travellers' | 'totalAmount' | 'currency'>, trip: TripDeposit): number | null {
  return bookingDeposit({ depositPerPerson: trip.depositAmount, depositCurrency: trip.currency, currency: booking.currency, travellers: booking.travellers, total: booking.totalAmount });
}

/** What a booking still needs, worked out from the trip's deposit and what has been verified. */
export function paymentSummary(booking: BookingMoney, trip: TripDeposit) {
  const deposit = depositOf(booking, trip);
  return {
    total: booking.totalAmount,
    deposit,
    // The trip's deposit is in another currency than this booking, so it does not apply.
    fullPaymentRequired: fullPaymentRequired({ depositPerPerson: trip.depositAmount, depositCurrency: trip.currency, currency: booking.currency }),
    // The deposit is deducted from the price: what is left after it is paid.
    balanceAfterDeposit: deposit !== null ? booking.totalAmount - deposit : null,
    paid: booking.amountPaid,
    outstanding: outstandingOf(booking),
    depositOutstanding: deposit !== null ? Math.max(0, deposit - booking.amountPaid) : null,
    currency: booking.currency,
  };
}

async function memberBooking(reference: string, userId: string) {
  const booking = await prisma.booking.findFirst({
    where: { reference, userId, channel: 'APPLICATION' },
    include: { trip: { select: { id: true, title: true, depositAmount: true, currency: true } }, departure: { select: { startDate: true } }, user: { select: { locale: true } }, refundDue: true },
  });
  if (!booking) throw ApiError.notFound('We could not find that booking.');
  return booking;
}

/* --------------------------------- Members --------------------------------- */

/** Payment options for a booking: authorised methods, currencies and the automatic gateway's real status. */
tripPaymentsMember.get(
  '/applications/:reference/payment',
  requireAuth,
  route(async (req, res) => {
    const booking = await memberBooking(req.params.reference, req.auth!.id);
    const methods = (await prisma.paymentMethod.findMany({ where: { status: 'ENABLED' }, orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }] })).filter((method) =>
      parseList(method.scopes).includes('TRIPS'),
    );
    const gateway = paymentGateway();
    const receipts = await prisma.paymentReceipt.findMany({ where: { bookingId: booking.id }, orderBy: { createdAt: 'desc' } });
    const { moneyBackLabel, ...shown } = forTraveller(booking, (await moneyBackFor([booking])).get(booking.id), booking.user.locale);
    // Only the trip's own currency can be paid today: no exchange-rate source is
    // connected, so no converted amount is ever invented.
    const accepted = new Set(methods.flatMap((method) => parseList(method.currencies)));
    res.json({
      reference: booking.reference,
      ...shown,
      paymentStatusLabel: moneyBackLabel ?? PAYMENT_STATUS_LABELS[booking.paymentStatus] ?? booking.paymentStatus,
      summary: paymentSummary(booking, booking.trip),
      currencies: [{ code: booking.currency, available: true, rate: 1, note: 'Pay in the trip currency.' }].concat(
        [...accepted].filter((code) => code !== booking.currency).map((code) => ({ code, available: false, rate: 0, note: 'Not available yet: no live exchange-rate source is connected.' })),
      ),
      mobileMoney: { available: gateway.isLive, provider: gateway.name, note: gateway.isLive ? null : 'Automatic mobile-money payment is not connected yet. Pay by one of the methods below and upload your receipt.' },
      methods: methods.map((method) => ({
        name: method.name,
        kind: method.kind,
        provider: method.provider,
        accountName: method.accountName,
        accountNumber: method.accountNumber,
        instructions: method.instructions,
        referenceFormat: method.referenceFormat,
        currencies: parseList(method.currencies),
      })),
      receipts: receipts.map((receipt) => ({
        reference: receipt.reference,
        amount: receipt.amount,
        currency: receipt.currency,
        methodName: receipt.methodName,
        transactionRef: receipt.transactionRef,
        status: receipt.status,
        reviewNote: receipt.status === 'REJECTED' ? receipt.reviewNote : null,
        createdAt: receipt.createdAt,
      })),
    });
  }),
);

const receiptSchema = z.object({
  /** Minor units of `currency` (cents for USD, whole shillings for TZS). */
  amount: z.number().int().positive().max(1e12),
  /** The booking's currency. Required when it has cents (see assertAmountCurrency). */
  currency: z.string().trim().length(3).optional(),
  methodName: z.string().trim().min(2).max(120),
  payerPhone: z.string().trim().max(30).optional().or(z.literal('')),
  transactionRef: z.string().trim().max(120).optional().or(z.literal('')),
  fileAssetId: z.string().trim().max(200).optional().or(z.literal('')),
  fileFormat: z.string().trim().max(10).optional().or(z.literal('')),
  acceptedTerms: z.literal(true, { errorMap: () => ({ message: 'Please accept the booking and cancellation terms.' }) }),
});

/** The traveller reports a payment they made and attaches the receipt. The team verifies it. */
tripPaymentsMember.post(
  '/applications/:reference/receipts',
  requireAuth,
  requireConfirmedEmail,
  route(async (req, res) => {
    const input = receiptSchema.parse(req.body);
    const booking = await memberBooking(req.params.reference, req.auth!.id);
    if (!['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'].includes(booking.status)) throw ApiError.unprocessable('This booking is closed, so no payment can be added.');
    assertAmountCurrency(input.currency, booking.currency);
    if (!input.fileAssetId && !input.transactionRef) throw ApiError.badRequest('Upload the receipt or type the transaction reference from your payment message.');
    if (input.fileAssetId && !assetBelongsTo(input.fileAssetId, req.auth!.id, 'PAYMENT_RECEIPT')) throw ApiError.forbidden('That file belongs to another account.');
    const open = await prisma.paymentReceipt.count({ where: { bookingId: booking.id, status: { in: ['SUBMITTED', 'UNDER_VERIFICATION'] } } });
    if (open >= 3) throw ApiError.conflict('You already have receipts waiting for the team to check. Please wait for them first.');
    // One transaction is one payment (P-1): a reference already on a recorded
    // payment is refused; one matching another receipt still being checked is
    // accepted but flagged for the team (it may be a resubmission).
    const refNorm = normalizeTransactionRef(input.transactionRef);
    if (refNorm && (await referenceAlreadyPaid(prisma, input.transactionRef))) {
      throw ApiError.conflict(`${REFERENCE_USED_MESSAGE} If you paid again, use the reference from the new payment message.`, 'reference_used');
    }
    const duplicateOpen = refNorm
      ? await prisma.paymentReceipt.findFirst({ where: { refNorm, status: { in: ['SUBMITTED', 'UNDER_VERIFICATION', 'APPROVED'] } }, select: { reference: true } })
      : null;
    const receipt = await prisma.paymentReceipt.create({
      data: {
        reference: `RCP-${shortCode(6)}`,
        bookingId: booking.id,
        userId: req.auth!.id,
        amount: input.amount,
        currency: booking.currency,
        methodName: input.methodName,
        payerPhone: input.payerPhone || null,
        transactionRef: input.transactionRef || null,
        refNorm,
        fileAssetId: input.fileAssetId || null,
        fileFormat: input.fileFormat || null,
      },
    });
    // Only while the booking is still open: one withdrawn or cancelled meanwhile keeps its status (the receipt stays on record).
    const marked = await prisma.booking.updateMany({ where: { id: booking.id, status: { in: ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'] } }, data: { paymentStatus: 'RECEIPT_SUBMITTED' } });
    const summary = `${booking.trip.title} · ${booking.reference} · ${formatMoney({ amount: input.amount, currency: booking.currency })} by ${input.methodName}${duplicateOpen ? ` · DUPLICATE REFERENCE (also on ${duplicateOpen.reference})` : ''}`;
    await notifyStaff('bookings.edit', { type: 'PAYMENT_CONFIRMED', title: `Receipt to verify · ${receipt.reference}`, body: summary, link: '/admin/payments' });
    const whatsapp = await notifyTeam(`Receipt ${receipt.reference}`, `Enhakkore: payment receipt to verify\n${summary}\nReceipt ${receipt.reference}. Check it in the control centre → Payments & receipts.`, { type: 'RECEIPT', id: receipt.id }, 'TRIP');
    await notify({ userId: req.auth!.id, type: 'PAYMENT_CONFIRMED', title: `Receipt received · ${receipt.reference}`, body: 'The team will check that the money arrived. Your place is confirmed only after they approve it.', link: `/account/applications/${booking.reference}` });
    const paymentStatus = marked.count ? 'RECEIPT_SUBMITTED' : (await prisma.booking.findUniqueOrThrow({ where: { id: booking.id }, select: { paymentStatus: true } })).paymentStatus;
    res.status(201).json({ reference: receipt.reference, status: receipt.status, paymentStatus, teamNotice: whatsapp, duplicateReference: !!duplicateOpen });
  }),
);

/** Automatic mobile money. Works only when a real merchant gateway is connected; never simulated here. */
tripPaymentsMember.post(
  '/applications/:reference/mobile-money',
  requireAuth,
  requireConfirmedEmail,
  route(async (req, res) => {
    const input = z.object({ provider: z.string().trim().max(40), phone: z.string().trim().min(9).max(20), amount: z.number().int().positive() }).parse(req.body);
    await memberBooking(req.params.reference, req.auth!.id);
    const gateway = paymentGateway();
    if (!gateway.isLive) {
      throw new ApiError(503, 'Automatic mobile-money payment is not connected yet. Please pay by one of the listed methods and upload your receipt.', 'payments_not_configured');
    }
    // A live gateway would start the USSD/STK prompt here and the booking would
    // change only when its signed callback arrives. None is connected.
    void input;
    throw new ApiError(503, 'The connected gateway does not support mobile-money prompts yet.', 'payments_not_configured');
  }),
);

/** The traveller opens their own receipt file. */
tripPaymentsMember.get(
  '/receipts/:reference/file',
  requireAuth,
  route(async (req, res) => {
    const receipt = await prisma.paymentReceipt.findFirst({ where: { reference: req.params.reference, userId: req.auth!.id } });
    if (!receipt?.fileAssetId) throw ApiError.notFound('No file.');
    res.json({ url: await fileStorage().privateUrl(receipt.fileAssetId, receipt.fileFormat ?? 'jpg', baseUrlOf(req)) });
  }),
);

/* ---------------------------------- Team ---------------------------------- */

tripPaymentsAdmin.use(requireAuth, requireStaff);

type DuplicateOf =
  | { kind: 'receipt'; id: string; reference: string; status: string; bookingReference: string }
  | { kind: 'payment'; id: string; bookingReference: string; receiptReference: string | null };

/**
 * P-1: for each receipt, another receipt or a recorded payment quoting the same
 * transaction (normalised reference), so the team sees "Duplicate reference"
 * before approving. A recorded payment wins over another receipt; the payment
 * made from this very receipt does not count.
 */
async function duplicateReferences(rows: { id: string; reference: string; transactionRef: string | null; refNorm: string | null }[]) {
  const out = new Map<string, DuplicateOf>();
  const norms = new Map<string, string>();
  for (const row of rows) {
    const norm = normalizeTransactionRef(row.transactionRef) ?? row.refNorm;
    if (norm) norms.set(row.id, norm);
  }
  const unique = [...new Set(norms.values())];
  if (unique.length === 0) return out;
  const keys = unique.flatMap((norm) => [...PAYMENT_RECORD_METHODS, 'MOCK'].map((method) => `${method}:${norm}`));
  const [receipts, payments] = await Promise.all([
    prisma.paymentReceipt.findMany({
      where: { refNorm: { in: unique }, status: { in: ['SUBMITTED', 'UNDER_VERIFICATION', 'APPROVED'] } },
      select: { id: true, reference: true, status: true, refNorm: true, createdAt: true, booking: { select: { reference: true } } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.payment.findMany({ where: { refKey: { in: keys } }, select: { id: true, refKey: true, note: true, booking: { select: { reference: true } } } }),
  ]);
  for (const row of rows) {
    const norm = norms.get(row.id);
    if (!norm) continue;
    const payment = payments.find((item) => item.refKey!.slice(item.refKey!.indexOf(':') + 1) === norm && !item.note?.startsWith(`Receipt ${row.reference}`));
    if (payment) {
      out.set(row.id, { kind: 'payment', id: payment.id, bookingReference: payment.booking.reference, receiptReference: payment.note?.match(/^Receipt (\S+)/)?.[1] ?? null });
      continue;
    }
    const other = receipts.find((item) => item.refNorm === norm && item.id !== row.id);
    if (other) out.set(row.id, { kind: 'receipt', id: other.id, reference: other.reference, status: other.status, bookingReference: other.booking.reference });
  }
  return out;
}

tripPaymentsAdmin.get(
  '/receipts',
  route(async (req, res) => {
    assertPermission(req, 'bookings.view');
    const params = pageParams(req.query, 30, 100);
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const reference = typeof req.query.reference === 'string' && req.query.reference ? req.query.reference.trim().toUpperCase() : undefined;
    const where = { ...(status ? { status } : {}), ...(reference ? { reference } : {}) };
    const [rows, total, counts] = await Promise.all([
      prisma.paymentReceipt.findMany({
        where,
        include: { booking: { include: { trip: { select: { title: true, depositAmount: true, currency: true } }, user: { select: { name: true, username: true, phone: true, email: true } }, departure: { select: { startDate: true } }, refundDue: true } } },
        orderBy: { createdAt: 'desc' },
        skip: params.skip,
        take: params.take,
      }),
      prisma.paymentReceipt.count({ where }),
      prisma.paymentReceipt.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const [duplicates, shown, deleted] = await Promise.all([duplicateReferences(rows), shownStatuses(rows.map((row) => row.booking)), deletedAmong(rows.map((row) => row.booking.userId))]);
    res.json({
      ...paginated(
        rows.map((row) => ({
          id: row.id,
          reference: row.reference,
          amount: row.amount,
          currency: row.currency,
          methodName: row.methodName,
          accountDeleted: deleted.has(row.booking.userId),
          payerPhone: deleted.has(row.booking.userId) ? null : row.payerPhone,
          transactionRef: row.transactionRef,
          duplicateOf: duplicates.get(row.id) ?? null,
          hasFile: !!row.fileAssetId,
          status: row.status,
          reviewNote: row.reviewNote,
          reviewedAt: row.reviewedAt,
          createdAt: row.createdAt,
          booking: {
            id: row.booking.id,
            reference: row.booking.reference,
            status: row.booking.status,
            paymentStatus: row.booking.paymentStatus,
            travellers: row.booking.travellers,
            shownStatus: shown.get(row.booking.id),
            trip: row.booking.trip.title,
            startDate: row.booking.departure.startDate,
            customer: row.booking.user,
            summary: paymentSummary(row.booking, row.booking.trip),
          },
        })),
        total,
        params,
      ),
      counts: Object.fromEntries(counts.map((row) => [row.status, row._count._all])),
    });
  }),
);

tripPaymentsAdmin.get(
  '/receipts/:id/file',
  route(async (req, res) => {
    assertPermission(req, 'bookings.view');
    const receipt = await prisma.paymentReceipt.findUnique({ where: { id: req.params.id } });
    if (!receipt?.fileAssetId) throw ApiError.notFound('No file was uploaded with this receipt.');
    // It usually shows the payer's name and number, so after an account is deleted it opens only below.
    if ((await deletedAmong([receipt.userId])).size > 0) throw ApiError.unprocessable('This person deleted their account. Give a reason to open their receipt.', 'account_deleted');
    await audit(req, { action: 'view', entityType: 'receipts', entityId: receipt.id, summary: `Opened receipt file ${receipt.reference}`, sensitive: true });
    res.json({ url: await fileStorage().privateUrl(receipt.fileAssetId, receipt.fileFormat ?? 'jpg', baseUrlOf(req)) });
  }),
);

/**
 * The receipt of someone who deleted their account, under the same rules as
 * their contact details (POST /cc/refunds-due/:id/contact): Finance only, with
 * a reason in the audit trail, and only while there is still something to
 * settle: the receipt has not been decided, or money is owed on the booking.
 */
tripPaymentsAdmin.post(
  '/receipts/:id/file',
  route(async (req, res) => {
    assertPermission(req, 'bookings.view');
    assertPermission(req, 'finance.create');
    const { reason } = z.object({ reason: z.string({ required_error: 'Say why you need it.' }).trim().min(5, 'Say why you need it (at least 5 characters).').max(500) }).parse(req.body);
    const receipt = await prisma.paymentReceipt.findUnique({ where: { id: req.params.id }, include: { booking: { select: { refundDue: { select: { resolvedAt: true } } } } } });
    if (!receipt?.fileAssetId) throw ApiError.notFound('No file was uploaded with this receipt.');
    const due = receipt.booking.refundDue;
    if (!['SUBMITTED', 'UNDER_VERIFICATION'].includes(receipt.status) && (!due || due.resolvedAt)) throw ApiError.unprocessable('Nothing is left to settle here, so this receipt stays closed.', 'nothing_owed');
    // Written before anything is shown: no record, no receipt.
    await prisma.auditLog.create({ data: auditRow(req, { action: 'view', entityType: 'receipts', entityId: receipt.id, summary: `Opened receipt file ${receipt.reference} of a deleted account: ${reason}`, after: { reason }, sensitive: true }) });
    res.set('Cache-Control', 'no-store');
    res.json({ url: await fileStorage().privateUrl(receipt.fileAssetId, receipt.fileFormat ?? 'jpg', baseUrlOf(req)) });
  }),
);

/** What a receipt is once each decision is saved (answered even if reading it back fails). */
const SAVED_STATUS = { verify: 'UNDER_VERIFICATION', reject: 'REJECTED', approve: 'APPROVED' } as const;

const decisionSchema = z.object({
  action: z.enum(['verify', 'approve', 'reject']),
  note: z.string().trim().max(1000).optional(),
  /**
   * The amount that actually arrived (minor units), if different from what was
   * reported. Bounded below (MAX_MANUAL_PAYMENT, and what is still due) before
   * anything is written.
   */
  amount: z.number().int().positive().optional(),
  /** The currency `amount` is in: the booking's. Required with an amount when it has cents. */
  currency: z.string().trim().length(3).optional(),
  method: z.enum(['MOBILE_MONEY', 'BANK_TRANSFER', 'CASH', 'CARD', 'OTHER']).default('MOBILE_MONEY'),
  /** Read off the receipt by the team, when the traveller did not type it (or typed it wrong). */
  transactionRef: z.string().trim().max(120).optional(),
  /** "This is what really arrived": the part that is not due, or all of it on a closed booking, becomes money owed back. */
  confirmOwedBack: z.boolean().default(false),
});

/**
 * Verify (start checking), approve (the money arrived: record it, confirm the
 * place once the deposit is covered) or reject (with a reason the traveller
 * sees). Every decision is in the audit log; approved payments go to the ledger.
 */
tripPaymentsAdmin.post(
  '/receipts/:id/decision',
  route(async (req, res) => {
    assertPermission(req, 'bookings.edit');
    const input = decisionSchema.parse(req.body);
    // Plain reads: a brief database race (SQLite's writer lock) is retried a few
    // times instead of answering "busy, try again".
    const receipt = await retryOnConflict(() => prisma.paymentReceipt.findUnique({
      where: { id: req.params.id },
      include: { booking: { include: { trip: { select: { title: true, depositAmount: true, currency: true } }, departure: { select: { startDate: true } }, user: { select: { name: true } }, refundDue: true } } },
    }));
    if (!receipt) throw ApiError.notFound('Receipt not found.');
    if (!['SUBMITTED', 'UNDER_VERIFICATION'].includes(receipt.status)) throw ApiError.unprocessable(`This receipt was already ${receipt.status.toLowerCase()}.`);
    if (input.action === 'reject' && !input.note) throw ApiError.badRequest('Give a reason — the traveller sees it.');
    // Maker-checker: nobody decides on money they paid themselves.
    if (receipt.userId === req.auth!.id || receipt.booking.userId === req.auth!.id) {
      throw ApiError.forbidden('You cannot verify a payment on your own booking. Ask another member of the team.');
    }
    const booking = receipt.booking;
    let owed: Owed | null = null;
    const usedRef = input.transactionRef || receipt.transactionRef;
    const link = `/account/applications/${booking.reference}`;
    const OPEN_RECEIPT = { in: ['SUBMITTED', 'UNDER_VERIFICATION'] };
    const alreadyDecided = () =>
      new ApiError(409, 'Someone has already decided this receipt. Refresh to see its current status.', 'already_decided');
    // Every write below is conditional on the receipt still being open, so a
    // transaction that loses a database-level race (SQLite's writer lock,
    // PostgreSQL serialization) is simply retried: by then the winner has
    // committed and the retry ends in a clean 409, never a 500.
    //
    // A database error on an attempt does not always mean nothing was saved: the
    // commit can go through while the answer to it is lost (a timeout). The retry
    // then finds the receipt already decided. If it was decided this way by this
    // same staff member, the decision is theirs and saved: they are told so (never
    // "someone else decided"), and when this request's own commit may be the one
    // that went through, the follow-up steps below still run (each is safe to
    // repeat), so the place and the traveller are not left waiting.
    let savedUnclear = false;
    const DONE_WORD = { verify: 'marked under verification', reject: 'rejected', approve: 'approved' } as const;
    const decide = async (work: (tx: Prisma.TransactionClient) => Promise<void>) => {
      let lostAnswer = false;
      try {
        await retryOnConflict(async () => {
          try {
            return await prisma.$transaction(work, { maxWait: 10_000, timeout: 20_000 });
          } catch (error) {
            if (isTransactionConflict(error)) lostAnswer = true;
            throw error;
          }
        });
      } catch (error) {
        const decided = error instanceof ApiError && error.code === 'already_decided';
        if (!decided && !isTransactionConflict(error)) throw error;
        // Who decided? A busy database here must not turn a lost race into 503:
        // the read is retried, so a colleague's decision is answered 409.
        const now = await retryOnConflict(() => prisma.paymentReceipt.findUnique({ where: { id: receipt.id }, select: { status: true, reviewedById: true } }));
        if (!now || ['SUBMITTED', 'UNDER_VERIFICATION'].includes(now.status)) {
          if (decided) throw error;
          throw new ApiError(409, 'Another decision on this receipt is being saved. Refresh and try again.', 'decision_busy');
        }
        const mine = now.status === SAVED_STATUS[input.action] && now.reviewedById === req.auth!.id;
        if (!mine) throw alreadyDecided();
        if (!lostAnswer) throw new ApiError(409, `You have already ${DONE_WORD[input.action]} this receipt: it is saved. Refresh to see its current status.`, 'already_decided');
        savedUnclear = true;
      }
    };
    // Once decide() returns, the decision is saved. What follows it (confirming
    // the place, telling the traveller, reading the result back) must never turn
    // a saved decision into an error answer, or staff are told to try again for
    // something already done. Each step rides out a database race like the
    // decision itself; one that still fails is logged (no personal details) and
    // named in the answer, so staff can finish it by hand.
    // confirm_place: the deposit is covered but the place was not confirmed; check_place: not known
    // whether it is due; booking_closed: the booking was closed meanwhile; notify_traveller: not told.
    const unfinished: ('confirm_place' | 'check_place' | 'booking_closed' | 'notify_traveller')[] = [];
    let savedBooking: { status: string; paymentStatus: string; amountPaid: number } | null = null;
    const afterSaved = async <T>(step: string, work: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; code?: string }> => {
      try {
        return { ok: true, value: await retryOnConflict(work) };
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        console.error(`[payments] receipt ${receipt.reference}: ${input.action} saved, but ${step} failed (${error instanceof Error ? error.name : 'error'}${typeof code === 'string' ? ` ${code}` : ''})`);
        return { ok: false, code: typeof code === 'string' ? code : undefined };
      }
    };
    // One notice per receipt decision: a retried notice whose first try was in fact saved is not sent twice.
    const noticeKey = `receipt-decision:${receipt.id}`;

    /** The payment status of the booking as it now stands. A closed booking keeps the one it closed with. */
    const recount = async (tx: Prisma.TransactionClient) => {
      const now = await lockBooking(tx, booking.id);
      const paymentStatus = OPEN_STATUSES.includes(now.status) ? await paymentStatusNow(tx, now) : now.paymentStatus;
      if (paymentStatus !== now.paymentStatus) await tx.booking.update({ where: { id: now.id }, data: { paymentStatus } });
      return { status: now.status, paymentStatus, amountPaid: now.amountPaid };
    };

    if (input.action === 'verify') {
      await decide(async (tx) => {
        const moved = await tx.paymentReceipt.updateMany({ where: { id: receipt.id, status: OPEN_RECEIPT }, data: { status: 'UNDER_VERIFICATION', reviewedById: req.auth!.id } });
        if (moved.count === 0) throw alreadyDecided();
        savedBooking = await recount(tx);
      });
    } else if (input.action === 'reject') {
      await decide(async (tx) => {
        const moved = await tx.paymentReceipt.updateMany({ where: { id: receipt.id, status: OPEN_RECEIPT }, data: { status: 'REJECTED', reviewNote: input.note, reviewedById: req.auth!.id, reviewedAt: new Date() } });
        if (moved.count === 0) throw alreadyDecided();
        // One refused receipt says nothing about money already verified, or about another receipt still waiting (P-20).
        savedBooking = await recount(tx);
      });
      const told = await afterSaved('telling the traveller', () => notify({ userId: booking.userId, type: 'PAYMENT_FAILED', title: `Payment not verified · ${booking.trip.title}`, body: input.note!, link, dedupeKey: noticeKey }));
      if (!told.ok) unfinished.push('notify_traveller');
    } else {
      if (input.amount !== undefined) assertAmountCurrency(input.currency, booking.currency);
      const amount = input.amount ?? receipt.amount;
      // The same bounds as a payment recorded by hand: a positive whole number of
      // minor units, at most MAX_MANUAL_PAYMENT, and at most what is still due
      // unless staff confirm that more (or money for a closed booking) really
      // arrived. Checked before any write, and again on the locked booking below.
      if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_MANUAL_PAYMENT) throw ApiError.unprocessable('That is more than can be recorded in one payment. Check the amount.', 'invalid_amount');
      const excess = excessOf(booking, amount);
      if (excess > 0 && !input.confirmOwedBack) throw owedBackNotConfirmed(booking, excess);
      const missing = paymentEvidenceProblem({ method: input.method, reference: usedRef, note: input.note });
      if (missing) {
        const field = missing.field === 'reference' ? 'transactionRef' : missing.field;
        throw new ApiError(422, missing.message, missing.field === 'reference' ? 'reference_required' : 'note_required', { [field]: missing.message });
      }
      const receiptTag = `Receipt ${receipt.reference}`;
      // P-1: the transaction reference becomes a unique key on the payment and
      // its ledger line. A second approval of the same reference (even at the
      // same moment, on another receipt) fails the unique index: 409, and the
      // whole transaction below is rolled back.
      const refKey = paymentRefKey(input.method, usedRef);
      await withReferenceGuard(() => decide(async (tx) => {
        // The receipt moves to APPROVED exactly once. A double click or two
        // staff approving at the same moment: the second finds nothing to
        // move and records no second payment, ledger line or paid amount.
        const moved = await tx.paymentReceipt.updateMany({
          where: { id: receipt.id, status: OPEN_RECEIPT },
          data: { status: 'APPROVED', amount, ...(receipt.transactionRef ? {} : { transactionRef: usedRef || null, refNorm: normalizeTransactionRef(usedRef) }), reviewNote: input.note ?? null, reviewedById: req.auth!.id, reviewedAt: new Date() },
        });
        if (moved.count === 0) throw alreadyDecided();
        // Belt and braces: one manual payment per receipt, ever.
        const duplicate = await tx.payment.findFirst({ where: { bookingId: booking.id, provider: 'manual', note: { startsWith: receiptTag } } });
        if (duplicate) throw alreadyDecided();
        await claimReference(tx, usedRef);
        // One uploaded file is evidence of one payment (P-15).
        await claimFile(tx, receipt.fileAssetId, receipt.id);
        // Counted on the booking as it stands now: closed or paid by someone else meanwhile, it may
        // owe this money back, and that is only saved if staff confirmed what they saw.
        const now = await lockBooking(tx, booking.id);
        const asSeen = now.status === booking.status && now.totalAmount === booking.totalAmount && now.amountPaid === booking.amountPaid;
        if (input.confirmOwedBack ? !asSeen : excessOf(now, amount) > 0) {
          throw new ApiError(409, 'This booking changed meanwhile (another payment, or it was closed), and this money would now be more than is due. Nothing has been saved. Refresh and check the booking.', 'payment_conflict');
        }
        owed = await takePayment(tx, now, { amount, confirmed: input.confirmOwedBack, sourceKey: `receipt:${receipt.id}`, actorId: req.auth!.id });
        if (OPEN_STATUSES.includes(now.status)) await tx.booking.update({ where: { id: now.id }, data: { paymentStatus: 'APPROVED', reviewedById: req.auth!.id, reviewedAt: new Date() } });
        const payment = await tx.payment.create({
          data: {
            bookingId: booking.id,
            method: input.method,
            provider: 'manual',
            providerRef: usedRef || paymentReference(),
            amount,
            currency: booking.currency,
            status: 'SUCCEEDED',
            simulated: false,
            settledAt: new Date(),
            recordedById: req.auth!.id,
            note: `${receiptTag}${input.note ? ` · ${input.note}` : ''}`,
            refKey,
          },
        });
        await ledgerIncome(tx, {
          amount,
          currency: booking.currency,
          division: 'TRAVEL',
          category: 'TRIP_BOOKING',
          relatedType: 'TRIP_DEPARTURE',
          relatedId: booking.tripDateId,
          relatedLabel: `${booking.trip.title} · ${booking.departure.startDate.toISOString().slice(0, 10)}`,
          paymentMethod: input.method,
          reference: usedRef || receipt.reference,
          counterparty: booking.user.name,
          date: new Date(),
          bookingId: booking.id,
          paymentId: payment.id,
          refKey,
          actorId: req.auth!.id,
          notes: `Booking ${booking.reference}, receipt ${receipt.reference}`,
        });
      }));
      const read = await afterSaved('reading the booking back', () => Promise.all([prisma.booking.findUniqueOrThrow({ where: { id: booking.id } }), prisma.refundDue.findUnique({ where: { bookingId: booking.id } })]).then(([row, refundDue]) => ({ ...row, refundDue })));
      if (!read.ok) {
        // Not known whether the place is now due: staff check the application.
        unfinished.push('check_place', 'notify_traveller');
      } else {
        const fresh = read.value;
        savedBooking = { status: fresh.status, paymentStatus: fresh.paymentStatus, amountPaid: fresh.amountPaid };
        const summary = paymentSummary(fresh, booking.trip);
        const threshold = summary.deposit ?? summary.total;
        const open = OPEN_STATUSES.includes(fresh.status);
        const balance = !open && fresh.status !== 'COMPLETED' ? `It reached us after this booking was closed.${owedSentence(owed)}` : summary.outstanding > 0 ? `Remaining balance: ${formatMoney({ amount: summary.outstanding, currency: summary.currency })}.` : `Paid in full. Thank you.${owedSentence(owed)}`;
        let confirmed = false;
        if (freeMoney(fresh) >= threshold && open && fresh.status !== 'CONFIRMED') {
          // confirmBooking is safe to repeat: it only moves a booking that is not confirmed yet.
          const placed = await afterSaved('confirming the place', () => confirmBooking(booking.id, null, 0));
          if (placed.ok) {
            confirmed = true;
            savedBooking = { status: 'CONFIRMED', paymentStatus: fresh.paymentStatus, amountPaid: fresh.amountPaid };
          } else unfinished.push(placed.code === 'booking_closed' ? 'booking_closed' : 'confirm_place');
        }
        // Closed between the save and here: this payment is already part of what is owed back.
        if (!open && OPEN_STATUSES.includes(booking.status)) unfinished.push('booking_closed');
        const told = confirmed
          ? await afterSaved('telling the traveller', () =>
              notify({
                userId: booking.userId,
                type: 'BOOKING_CONFIRMED',
                title: `Place confirmed · ${booking.trip.title}`,
                body: summary.outstanding > 0 ? `Your payment was verified and your place is confirmed. Remaining balance: ${formatMoney({ amount: summary.outstanding, currency: summary.currency })}. The trip group chat is now open to you.` : `Your payment was verified and your place is confirmed. The trip group chat is now open to you.${owedSentence(owed)}`,
                link,
                dedupeKey: noticeKey,
              }),
            )
          : // Also when confirming the place did not finish: the payment itself was verified.
            await afterSaved('telling the traveller', () => notify({ userId: booking.userId, type: 'PAYMENT_CONFIRMED', title: `Payment verified · ${booking.trip.title}`, body: balance, link, dedupeKey: noticeKey }));
        if (!told.ok) unfinished.push('notify_traveller');
      }
      await tellFinanceOwed(owed, booking.reference);
    }
    await audit(req, {
      action: 'finance',
      entityType: 'receipts',
      entityId: receipt.id,
      summary: `${input.action === 'approve' ? 'Approved' : input.action === 'reject' ? 'Rejected' : 'Started verifying'} receipt ${receipt.reference} (${booking.reference}, ${formatMoney({ amount: input.amount ?? receipt.amount, currency: receipt.currency })})`,
      before: { status: receipt.status, paymentStatus: booking.paymentStatus },
      // savedUnclear: saved by this staff member while this request's answer was lost (may repeat an entry).
      after: { action: input.action, note: input.note ?? null, amount: input.amount ?? receipt.amount, ...(input.action === 'approve' ? { method: input.method, reference: usedRef || null, ...(receipt.transactionRef && usedRef !== receipt.transactionRef ? { referenceOnReceipt: receipt.transactionRef } : {}) } : {}), ...(owed ? { owedBack: (owed as Owed).amount, cause: (owed as Owed).cause, confirmedByStaff: true } : {}), ...(savedUnclear ? { savedUnclear: true } : {}) },
      sensitive: true,
    });
    if (savedUnclear) {
      throw new ApiError(409, `You have already ${DONE_WORD[input.action]} this receipt: it is saved. Refresh to see its current status.`, 'already_decided');
    }
    const updated = await afterSaved('reading the receipt back', () =>
      prisma.paymentReceipt.findUniqueOrThrow({ where: { id: receipt.id }, include: { booking: { select: { status: true, paymentStatus: true, amountPaid: true } } } }),
    );
    // `saved`: the decision is recorded whatever `unfinished` says; a retry would only answer "already decided".
    if (updated.ok) res.json({ status: updated.value.status, booking: updated.value.booking, saved: true, unfinished });
    else res.json({ status: SAVED_STATUS[input.action], booking: savedBooking, saved: true, unfinished });
  }),
);
