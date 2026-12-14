import { Router } from 'express';
import { z } from 'zod';
import { ageFrom, ageGroup } from '@enhakkore/shared';
import { ApiError, route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { assertPermission, can } from '../../middleware/auth';
import { audit } from '../../services/audit';
import { dayOf, dobProblem, writeDateOfBirth } from '../../services/dobCorrection';
import { notify } from '../../services/notifications';

/**
 * Admin → Date-of-birth corrections. Members cannot change a saved date of
 * birth themselves; they send a request and the safety team decides here
 * (docs/nearby/AGE_SAFETY_POLICY.md). Permission `ages.view` to see the queue,
 * `ages.edit` to decide. Nobody can decide their own request. Every decision
 * is audited with the categories, never the dates.
 */
export const ageReviewRouter = Router();

ageReviewRouter.get('/age-reviews', route(async (req, res) => {
  assertPermission(req, 'ages.view');
  const status = z.enum(['PENDING', 'APPROVED', 'REJECTED']).catch('PENDING').parse(req.query.status);
  const rows = await prisma.dobCorrectionRequest.findMany({
    where: { status },
    orderBy: { createdAt: status === 'PENDING' ? 'asc' : 'desc' },
    take: 100,
    include: { user: { select: { id: true, name: true, username: true, email: true, dateOfBirth: true, status: true, createdAt: true } } },
  });
  const ids = [...new Set(rows.map((r) => r.userId))];
  const history = ids.length ? await prisma.dobCorrectionRequest.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _count: { _all: true } }) : [];
  const count = new Map(history.map((h) => [h.userId, h._count._all]));
  const reviewerIds = [...new Set(rows.map((r) => r.reviewerId).filter((x): x is string => !!x))];
  const reviewers = reviewerIds.length ? await prisma.user.findMany({ where: { id: { in: reviewerIds } }, select: { id: true, name: true } }) : [];
  const pendingCount = status === 'PENDING' ? rows.length : await prisma.dobCorrectionRequest.count({ where: { status: 'PENDING' } });
  res.json({
    pending: pendingCount,
    canDecide: can(req, 'ages.edit'),
    items: rows.map((r) => {
      const before = ageGroup(r.currentDob);
      const after = ageGroup(r.requestedDob);
      return {
        id: r.id,
        status: r.status,
        reason: r.reason,
        note: r.note,
        createdAt: r.createdAt.toISOString(),
        reviewedAt: r.reviewedAt ? r.reviewedAt.toISOString() : null,
        reviewer: r.reviewerId ? reviewers.find((x) => x.id === r.reviewerId)?.name ?? 'A team member' : null,
        // The dates are shown to the reviewer only; they never go into the audit trail.
        currentDob: dayOf(r.currentDob),
        requestedDob: dayOf(r.requestedDob),
        currentAge: ageFrom(r.currentDob),
        requestedAge: ageFrom(r.requestedDob),
        categoryBefore: before,
        categoryAfter: after,
        changesCategory: before !== after,
        // The saved date moved since the request was sent (e.g. an owner correction): approving is refused.
        stale: dayOf(r.user.dateOfBirth) !== dayOf(r.currentDob),
        own: r.userId === req.auth!.id,
        requests: count.get(r.userId) ?? 1,
        member: { id: r.user.id, name: r.user.name, username: r.user.username, email: r.user.email, status: r.user.status, memberSince: r.user.createdAt.toISOString() },
      };
    }),
  });
}));

const Decision = z.object({ note: z.string().trim().max(500).optional() });

/** Claims a pending request for one decision; refuses the member's own request and a decided one. */
async function claim(reqUserId: string, id: string) {
  const request = await prisma.dobCorrectionRequest.findUnique({ where: { id } });
  if (!request) throw ApiError.notFound('That request does not exist.');
  if (request.userId === reqUserId) throw ApiError.forbidden('You cannot review your own date-of-birth request. Ask another team member.');
  if (request.status !== 'PENDING') throw ApiError.conflict('This request has already been decided.', 'already_decided');
  return request;
}

ageReviewRouter.post('/age-reviews/:id/approve', route(async (req, res) => {
  assertPermission(req, 'ages.edit');
  const { note } = Decision.parse(req.body ?? {});
  const request = await claim(req.auth!.id, req.params.id);
  const user = await prisma.user.findUnique({ where: { id: request.userId }, select: { id: true, dateOfBirth: true } });
  if (!user) throw ApiError.notFound('That member no longer exists.');
  // The requested date must still pass the entry rules today (it may have aged past the maximum).
  const problem = dobProblem(request.requestedDob);
  if (problem) throw ApiError.unprocessable(`The requested date can no longer be accepted: ${problem} Reject it and ask the member to send a new one.`);
  if (dayOf(user.dateOfBirth) !== dayOf(request.currentDob)) {
    throw ApiError.conflict('The member’s saved date of birth changed after this request was sent. Reject it and ask them to send a new one.', 'stale_request');
  }
  // One decision only, even if two reviewers press at the same time.
  const won = await prisma.dobCorrectionRequest.updateMany({ where: { id: request.id, status: 'PENDING' }, data: { status: 'APPROVED', reviewerId: req.auth!.id, reviewedAt: new Date(), note: note || null } });
  if (won.count !== 1) throw ApiError.conflict('This request has already been decided.', 'already_decided');
  let result;
  try {
    result = await writeDateOfBirth(req, user.id, request.requestedDob, `Date of birth correction approved (request ${request.id})`);
  } catch (error) {
    await prisma.dobCorrectionRequest.update({ where: { id: request.id }, data: { status: 'PENDING', reviewerId: null, reviewedAt: null, note: null } });
    throw error;
  }
  await audit(req, { action: 'status', entityType: 'dobCorrection', entityId: request.id, summary: `Date-of-birth correction approved for member ${user.id} (category ${result.before} → ${result.after})`, sensitive: true });
  void notify({ userId: user.id, type: 'SYSTEM_ALERT', title: 'Date of birth updated', body: result.categoryChanged ? 'Your correction was approved. Finding people, Nearby and new friend requests are paused for 14 days while your account moves to its new age group.' : 'Your date-of-birth correction was approved.', link: '/account/profile' }).catch(() => undefined);
  res.json({ ok: true, status: 'APPROVED', ageCategory: result.after, categoryChanged: result.categoryChanged, friendRequestsCancelled: result.friendRequestsCancelled, messageRequestsCancelled: result.messageRequestsCancelled });
}));

ageReviewRouter.post('/age-reviews/:id/reject', route(async (req, res) => {
  assertPermission(req, 'ages.edit');
  const { note } = z.object({ note: z.string().trim().min(3, 'Add a short note for the member.').max(500) }).parse(req.body ?? {});
  const request = await claim(req.auth!.id, req.params.id);
  const won = await prisma.dobCorrectionRequest.updateMany({ where: { id: request.id, status: 'PENDING' }, data: { status: 'REJECTED', reviewerId: req.auth!.id, reviewedAt: new Date(), note } });
  if (won.count !== 1) throw ApiError.conflict('This request has already been decided.', 'already_decided');
  await audit(req, { action: 'status', entityType: 'dobCorrection', entityId: request.id, summary: `Date-of-birth correction rejected for member ${request.userId} (category ${ageGroup(request.currentDob)} kept)`, sensitive: true });
  void notify({ userId: request.userId, type: 'SYSTEM_ALERT', title: 'Date-of-birth correction not approved', body: note, link: '/account/profile' }).catch(() => undefined);
  res.json({ ok: true, status: 'REJECTED' });
}));
