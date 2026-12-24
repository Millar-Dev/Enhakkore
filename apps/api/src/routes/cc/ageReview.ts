import { Router } from 'express';
import { z } from 'zod';
import { ageFrom, ageGroup } from '@enhakkore/shared';
import { ApiError, route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { assertPermission, can } from '../../middleware/auth';
import { audit } from '../../services/audit';
import { dayOf, dobProblem, writeDateOfBirth } from '../../services/dobCorrection';
import { notify } from '../../services/notifications';
import { mixedCommunity, mixedSpacesToReview, recordClosure, sendClosureNotices, unsentClosureNotices } from '../../services/mixedSpaceReview';
import { activeMemberIds, endOtherCategoryPlaces, isSpaceType, saveSpaceRecord, spaceCategory, spaceLabel, spaceName, spaceRecord, spacesHostedBy } from '../../services/spaceAge';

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

/**
 * Spaces without a host (Repair 4 Part B, B2 and the start of B15): member-run spaces whose host
 * deleted their account. An under-16 one has joining paused until the safety team reviews it here;
 * the team keeps it as an under-16 space (joining resumes) and may show the messages that members of
 * the other category posted while it had no host. Marking a space official or closing it stays with
 * the existing community and gaming tools. Counts only: no child is named.
 */
ageReviewRouter.get('/age-reviews/spaces', route(async (req, res) => {
  assertPermission(req, 'ages.view');
  const deleted = await prisma.user.findMany({ where: { status: 'DELETED' }, select: { id: true }, take: 5000 });
  const spaces = (await spacesHostedBy(deleted.map((u) => u.id))).slice(0, 300);
  const items = [];
  for (const space of spaces) {
    const category = await spaceCategory(space.hostId, space);
    const members = (await activeMemberIds(space)).filter((id) => id !== space.hostId);
    const rows = members.length ? await prisma.user.findMany({ where: { id: { in: members } }, select: { dateOfBirth: true } }) : [];
    const counts = { under16: 0, sixteenPlus: 0, unknown: 0 };
    for (const row of rows) {
      const group = ageGroup(row.dateOfBirth);
      if (group === 'UNDER16') counts.under16 += 1;
      else if (group === 'SIXTEEN_PLUS') counts.sixteenPlus += 1;
      else counts.unknown += 1;
    }
    const record = category.record;
    let hiddenMessages = 0;
    if (record?.gapAuthorIds.length) {
      const chat = await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: space.type, subjectId: space.id } }, select: { id: true } });
      if (chat) hiddenMessages = await prisma.message.count({ where: { conversationId: chat.id, userId: { in: record.gapAuthorIds }, createdAt: { gt: new Date(record.hostGoneAt) } } });
    }
    items.push({
      type: space.type,
      id: space.id,
      kind: spaceLabel(space.type),
      name: await spaceName(space),
      category: category.group,
      paused: category.paused,
      reviewedAt: record?.reviewedAt ?? null,
      hostGoneAt: record?.hostGoneAt ?? null,
      counts,
      hiddenMessages,
      hiddenShown: !!record?.gapVisible,
    });
  }
  // Waiting for review first.
  items.sort((a, b) => Number(b.paused) - Number(a.paused));
  res.json({ items, waiting: items.filter((i) => i.paused).length, canDecide: can(req, 'ages.edit') });
}));

ageReviewRouter.post('/age-reviews/spaces/:type/:id/review', route(async (req, res) => {
  assertPermission(req, 'ages.edit');
  const { showHiddenMessages } = z.object({ showHiddenMessages: z.boolean().default(false) }).parse(req.body ?? {});
  if (!isSpaceType(req.params.type)) throw ApiError.notFound();
  const space = { type: req.params.type, id: req.params.id };
  const record = await spaceRecord(space);
  if (!record) throw ApiError.notFound('That space is not waiting for a review.');
  const firstReview = !record.reviewedAt;
  await saveSpaceRecord(space, { ...record, reviewedAt: record.reviewedAt ?? new Date().toISOString(), reviewedById: record.reviewedById ?? req.auth!.id, gapVisible: showHiddenMessages });
  await audit(req, {
    action: 'status',
    entityType: 'ageSafetySpace',
    entityId: `${space.type}:${space.id}`,
    summary: `${firstReview ? 'Reviewed an under-16 space without a host: kept for under 16, joining resumes' : 'Changed a reviewed under-16 space without a host'}; messages from the other category ${showHiddenMessages ? 'shown' : 'stay hidden'}`,
  });
  res.json({ ok: true, paused: false, hiddenShown: showHiddenMessages });
}));

/**
 * Spaces to review for age safety (Repair 4 Part B, B15): member-run communities, groups, study groups and
 * activities with a live host who is not the team (a partner account, a former staff member, an organiser no
 * longer verified, or a member) that still hold members of the other age group from the host. Those members
 * joined while the space mixed ages; they are still listed but can no longer take part. Space name, the host's
 * account type and counts only: no member is named and there is no member search. Opening it changes nothing.
 */
ageReviewRouter.get('/age-reviews/mixed-spaces', route(async (req, res) => {
  assertPermission(req, 'ages.view');
  const [items, unsentNotices] = await Promise.all([mixedSpacesToReview(), unsentClosureNotices()]);
  res.json({ items, unsentNotices, canDecide: can(req, 'ages.edit'), canMarkOfficial: can(req, 'ages.edit') && can(req, 'communities.edit') });
}));

const SpaceDecision = z.object({ reason: z.string().trim().min(5, 'Write a short reason for the record.').max(500) });

/** The team's explicit decision: this community, group or study group becomes official, so it mixes ages as approved. */
ageReviewRouter.post('/age-reviews/mixed-spaces/COMMUNITY/:id/official', route(async (req, res) => {
  assertPermission(req, 'ages.edit');
  assertPermission(req, 'communities.edit');
  const { reason } = SpaceDecision.parse(req.body ?? {});
  const entry = await mixedCommunity(req.params.id);
  if (!entry) throw ApiError.notFound('That space is not on the review list now.');
  const won = await prisma.community.updateMany({ where: { id: entry.id, official: false }, data: { official: true } });
  if (won.count !== 1) throw ApiError.conflict('This space has already been decided.', 'already_decided');
  await audit(req, {
    action: 'status',
    entityType: 'communities',
    entityId: entry.id,
    summary: `Age-safety review: marked the ${entry.kind} “${entry.name}” official (run by: ${entry.ownerTypeLabel}; ${entry.cutOff} member(s) of the other age group can take part again). Reason: ${reason}`,
    before: { official: false },
    after: { official: true },
  });
  res.json({ ok: true, official: true });
}));

/** The team's explicit decision: members of the other age group from the host leave the space (their messages stay). */
ageReviewRouter.post('/age-reviews/mixed-spaces/COMMUNITY/:id/close', route(async (req, res) => {
  assertPermission(req, 'ages.edit');
  const { reason } = SpaceDecision.parse(req.body ?? {});
  const entry = await mixedCommunity(req.params.id);
  if (!entry) throw ApiError.notFound('That space is not on the review list now.');
  const community = await prisma.community.findUniqueOrThrow({ where: { id: entry.id }, select: { createdById: true } });
  const space = { type: 'COMMUNITY' as const, id: entry.id };
  const membersBefore = await activeMemberIds(space);
  const ended = await endOtherCategoryPlaces(space, entry.hostCategory, [community.createdById!]);
  // Only the people who actually lost their place are told; members who stay eligible are not.
  const stillIn = new Set(await activeMemberIds(space));
  await recordClosure(entry.id, entry, membersBefore.filter((id) => id !== community.createdById && !stillIn.has(id)));
  const notices = (await sendClosureNotices(entry.id)) ?? { recipients: 0, notified: 0, notSent: 0 };
  const closedTo = entry.hostCategory === 'UNDER16' ? 'members aged 16 and over' : 'under-16 members';
  await audit(req, {
    action: 'status',
    entityType: 'communities',
    entityId: entry.id,
    summary: `Age-safety review: closed the ${entry.kind} “${entry.name}” to ${closedTo} (run by: ${entry.ownerTypeLabel}; ${ended} place(s) ended, messages kept; ${noticeOutcome(notices)}). Reason: ${reason}`,
  });
  res.json({ ok: true, ended, notified: notices.notified, notSent: notices.notSent });
}));

const noticeOutcome = (n: { notified: number; notSent: number }) =>
  `${n.notified} member(s) told${n.notSent ? `, ${n.notSent} notice(s) not sent yet` : ''}`;

/** Sends again the closure notices that could not be written. Members who already have theirs get nothing more. */
ageReviewRouter.post('/age-reviews/mixed-spaces/COMMUNITY/:id/notices', route(async (req, res) => {
  assertPermission(req, 'ages.edit');
  const notices = await sendClosureNotices(req.params.id);
  if (!notices) throw ApiError.notFound('No closure of that space is waiting for notices.');
  const community = await prisma.community.findUnique({ where: { id: req.params.id }, select: { name: true } });
  await audit(req, {
    action: 'status',
    entityType: 'communities',
    entityId: req.params.id,
    summary: `Age-safety review: sent closure notices again for “${community?.name ?? 'a closed space'}” (${noticeOutcome(notices)})`,
  });
  res.json({ ok: true, notified: notices.notified, notSent: notices.notSent });
}));
