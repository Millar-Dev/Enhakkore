import { Router } from 'express';
import type { FinanceReview, Prisma } from '@prisma/client';
import { z } from 'zod';
import { ApiError, pageParams, paginated, route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { retryOnConflict } from '../../lib/txConflict';
import { assertNotOwnMoney, assertPermission } from '../../middleware/auth';
import { auditRow } from '../../services/audit';
import { REVIEW_GROUPS, reviewItems, type ReviewItem } from '../../services/financeReviews';
import { notify, notifyStaffNotPartners } from '../../services/notifications';
import { assertNotPartner } from '../../services/partnerScope';

/**
 * "To review": older bookings and tickets that may owe money back. A check is
 * written beside the record and never changes it. "Money is owed" is recorded
 * on the booking or ticket itself, which then leaves this list by itself;
 * "nothing is owed" and "already returned" count only once a second person agrees.
 */
export const financeReviewsRouter = Router();

const ownerOf = (item: { kind: string; id: string }) => (item.kind === 'trip' ? { bookingId: item.id } : { registrationId: item.id });
const keyOf = (review: { bookingId: string | null; registrationId: string | null }) => (review.bookingId ?? review.registrationId)!;
/** A check that still stands: made on the figures as they are now. */
const stands = (review: FinanceReview, item: ReviewItem) => review.figures === item.figures;

async function listed() {
  const items = await reviewItems();
  const reviews = await prisma.financeReview.findMany({ where: { OR: [{ bookingId: { not: null } }, { registrationId: { not: null } }] }, orderBy: { createdAt: 'desc' } });
  const people = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(reviews.flatMap((review) => [review.createdById, review.decidedById]).filter((id): id is string => !!id))] } }, select: { id: true, name: true } })).map((user) => [user.id, user.name]));
  const view = (review: FinanceReview, item: ReviewItem | undefined) => ({
    id: review.id, result: review.result, note: review.note, createdAt: review.createdAt, createdById: review.createdById, by: people.get(review.createdById) ?? 'Former account',
    // A waiting check whose figures have changed no longer counts. It is only shown so: opening a list writes nothing.
    status: review.status === 'WAITING' && !(item && stands(review, item)) ? 'VOID' : review.status,
    decidedAt: review.decidedAt, decidedBy: review.decidedById ? (people.get(review.decidedById) ?? 'Former account') : null, decisionNote: review.decisionNote,
    changedSince: !!item && !stands(review, item),
  });
  const rows = items.map((item) => {
    const own = reviews.filter((review) => keyOf(review) === item.id);
    const checked = own.some((review) => review.status === 'AGREED' && stands(review, item));
    const history = own.map((review) => view(review, item));
    const { userId, figures: _figures, ...shown } = item;
    return { ...shown, guest: userId === null, checked, waiting: history.find((review) => review.status === 'WAITING') ?? null, history };
  });
  return { rows, gone: reviews.filter((review) => !items.some((item) => item.id === keyOf(review))), view };
}

financeReviewsRouter.get(
  '/finance/reviews',
  route(async (req, res) => {
    assertPermission(req, 'finance.view');
    assertNotPartner(req);
    const page = pageParams(req.query as Record<string, unknown>, 25, 100);
    const { rows, gone, view } = await listed();
    const open = rows.filter((row) => !row.checked);
    const counts = { open: open.length, waiting: open.filter((row) => row.waiting).length, groups: Object.fromEntries(REVIEW_GROUPS.map((group) => [group, open.filter((row) => row.group === group).length])) };
    if (req.query.view === 'checked') {
      // Records with a finished check, and earlier checks of records that no longer need one (for example because the money is now owed).
      const [bookings, tickets] = await Promise.all([
        prisma.booking.findMany({ where: { id: { in: gone.flatMap((review) => review.bookingId ?? []) } }, select: { id: true, reference: true, trip: { select: { title: true } } } }),
        prisma.eventRegistration.findMany({ where: { id: { in: gone.flatMap((review) => review.registrationId ?? []) } }, select: { id: true, reference: true, event: { select: { title: true } } } }),
      ]);
      const names = new Map([...bookings.map((row) => [row.id, { reference: row.reference, title: row.trip.title }] as const), ...tickets.map((row) => [row.id, { reference: row.reference, title: row.event.title }] as const)]);
      const history = [
        ...rows.flatMap((row) => row.history.map((review) => ({ ...review, kind: row.kind, reference: row.reference, title: row.title }))),
        ...gone.map((review) => ({ ...view(review, undefined), kind: review.bookingId ? ('trip' as const) : ('ticket' as const), ...(names.get(keyOf(review)) ?? { reference: '', title: '' }) })),
      ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      res.json({ ...paginated(history.slice(page.skip, page.skip + page.take), history.length, page), counts });
      return;
    }
    const group = REVIEW_GROUPS.find((item) => item === req.query.group);
    const shown = group ? open.filter((row) => row.group === group) : open;
    res.json({ ...paginated(shown.slice(page.skip, page.skip + page.take), shown.length, page), counts });
  }),
);

const checkSchema = z.object({
  kind: z.enum(['trip', 'ticket']),
  id: z.string().min(5).max(60),
  result: z.enum(['NOTHING_OWED', 'ALREADY_RETURNED', 'NEEDS_INFORMATION'], { errorMap: () => ({ message: 'Choose what you found.' }) }),
  /** The reason, or the evidence that the money went back. */
  note: z.string({ required_error: 'Write what you found.' }).trim().min(10, 'Write what you found (at least 10 characters).').max(2000),
  version: z.string({ required_error: 'Refresh this page and open the form again.' }).datetime(),
});

const changed = () => new ApiError(409, 'This record changed meanwhile. Nothing has been saved. Refresh and check it again.', 'review_changed');
const notListed = () => new ApiError(409, 'This record does not need a check any more. Refresh to see the list.', 'not_listed');

financeReviewsRouter.post(
  '/finance/reviews',
  route(async (req, res) => {
    assertPermission(req, 'finance.view');
    assertPermission(req, 'finance.create');
    assertNotPartner(req);
    const input = checkSchema.parse(req.body);
    const openKey = `review:${input.id}`;
    const { review, item } = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        const [found] = await reviewItems(input, tx);
        if (!found) throw notListed();
        assertNotOwnMoney(req, found.userId, 'This is your own record. Ask another member of the team.');
        if (found.version.getTime() !== new Date(input.version).getTime()) throw changed();
        const waiting = await tx.financeReview.findUnique({ where: { openKey } });
        if (waiting && stands(waiting, found)) throw new ApiError(409, 'A check of this record is already waiting for a second person.', 'review_waiting');
        if (waiting) await tx.financeReview.update({ where: { id: waiting.id }, data: { status: 'VOID', openKey: null, decidedAt: new Date(), decisionNote: 'The figures changed before a second person had looked.' } });
        const second = input.result !== 'NEEDS_INFORMATION';
        const saved = await tx.financeReview.create({ data: { ...ownerOf(input), result: input.result, note: input.note, figures: found.figures, status: second ? 'WAITING' : 'RECORDED', openKey: second ? openKey : null, createdById: req.auth!.id } });
        await tx.auditLog.create({ data: reviewAudit(req, found, `Checked ${found.reference}: ${WORDS[input.result]}${second ? ', waiting for a second person' : ''}`, { reviewId: saved.id, result: input.result, note: input.note }) });
        return { review: saved, item: found };
      }),
    ).catch((error) => {
      throw (error as { code?: string }).code === 'P2002' ? new ApiError(409, 'A check of this record is already waiting for a second person.', 'review_waiting') : error;
    });
    if (review.status === 'WAITING') {
      await notifyStaffNotPartners('finance.publish', { type: 'TRIP_UPDATE', title: `Second check needed · ${item.reference}`, body: `${req.auth!.name} found: ${WORDS[input.result]}. Someone else has to agree or refuse.`, link: '/admin/finance?tab=review', dedupeKey: `review:${review.id}` }).catch(() => undefined);
    }
    res.status(201).json({ id: review.id, status: review.status });
  }),
);

const WORDS: Record<string, string> = { NOTHING_OWED: 'nothing is owed', ALREADY_RETURNED: 'the money was already returned earlier', NEEDS_INFORMATION: 'more information is needed' };
const reviewAudit = (req: Parameters<typeof auditRow>[0], item: { kind: string; id: string }, summary: string, after: Prisma.InputJsonObject) =>
  auditRow(req, { action: 'finance', entityType: item.kind === 'trip' ? 'applications' : 'registrations', entityId: item.id, summary, after, sensitive: true });

const decisionSchema = z.object({ action: z.enum(['agree', 'refuse', 'withdraw']), note: z.string().trim().max(1000).optional() });

financeReviewsRouter.post(
  '/finance/reviews/:id/decision',
  route(async (req, res) => {
    assertPermission(req, 'finance.view');
    assertNotPartner(req);
    const input = decisionSchema.parse(req.body);
    const review = await prisma.financeReview.findUnique({ where: { id: req.params.id }, include: { booking: { select: { userId: true, reference: true } }, registration: { select: { userId: true, reference: true } } } });
    if (!review) throw ApiError.notFound('That check does not exist.');
    const owner = (review.booking ?? review.registration)!;
    const own = review.createdById === req.auth!.id;
    if (input.action === 'withdraw') {
      if (!own) throw new ApiError(403, 'Only the person who made this check can take it back. You can refuse it instead.', 'maker_checker');
    } else {
      assertPermission(req, 'finance.publish');
      if (own) throw new ApiError(403, 'You made this check, so someone else has to decide it.', 'maker_checker');
      assertNotOwnMoney(req, owner.userId, 'This is your own record, so someone else has to decide it.');
      if (input.action === 'refuse' && (input.note?.length ?? 0) < 3) throw new ApiError(422, 'Say why you refuse it.', 'validation_error', { note: 'Say why you refuse it.' });
    }
    const kind = review.bookingId ? ('trip' as const) : ('ticket' as const);
    const target = { kind, id: keyOf(review) };
    const status = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        const [item] = await reviewItems(target, tx);
        const valid = !!item && stands(review, item);
        // Figures that changed make the check void: it is closed as that, and the record is listed again.
        const next = input.action === 'withdraw' ? 'WITHDRAWN' : !valid ? 'VOID' : input.action === 'agree' ? 'AGREED' : 'REFUSED';
        const moved = await tx.financeReview.updateMany({ where: { id: review.id, status: 'WAITING' }, data: { status: next, openKey: null, decidedById: req.auth!.id, decidedAt: new Date(), decisionNote: input.note || (next === 'VOID' ? 'The figures changed before a second person had looked.' : null) } });
        if (moved.count === 0) throw new ApiError(409, 'This check has already been decided. Refresh to see it.', 'already_decided');
        await tx.auditLog.create({ data: reviewAudit(req, target, `${{ AGREED: 'Agreed', REFUSED: 'Refused', WITHDRAWN: 'Took back the check', VOID: 'Voided the check, because the figures changed,' }[next]} on ${owner.reference}: ${WORDS[review.result]}`, { reviewId: review.id, result: review.result, status: next, checkedById: review.createdById, note: input.note ?? null }) });
        return next;
      }),
    );
    if (status === 'REFUSED') {
      await notify({ userId: review.createdById, type: 'TRIP_UPDATE', title: `Check refused · ${owner.reference}`, body: `Your check was refused: ${input.note}. It is on the list again.`, link: '/admin/finance?tab=review', dedupeKey: `review-refused:${review.id}` }).catch(() => undefined);
    }
    if (status === 'VOID') throw changedSince();
    res.json({ id: review.id, status });
  }),
);

const changedSince = () => new ApiError(409, 'The figures of this record changed after it was checked, so that check no longer counts. It is on the list again.', 'review_void');
