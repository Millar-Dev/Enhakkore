import type { Request } from 'express';
import { AGE_SAFETY_SPLIT, DOB_CORRECTION_MAX_PER_YEAR, MAX_VALID_AGE, MINIMUM_AGE, ageFrom, ageGroup, canPrivatelyInteract, type AgeGroup } from '@enhakkore/shared';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { audit } from './audit';
import { withdraw } from './nearby';

/**
 * Date-of-birth changes (docs/nearby/AGE_SAFETY_POLICY.md, "Date of birth").
 *
 *  - A member adds their date of birth once (PATCH /me) while none valid is on file.
 *  - After that a member cannot change it. They send a correction request
 *    (POST /me/date-of-birth/correction) which the safety team reviews
 *    (/cc/age-reviews, permission `ages.edit`). One pending request at a time.
 *  - Applying a change that moves the member between categories always runs
 *    applyCategoryChange(): Nearby off and consent withdrawn, positions deleted,
 *    pending friend and message requests across the new boundary cancelled,
 *    under-16 profiles hidden, and a 14-day discovery cooldown
 *    (User.ageCategoryChangedAt, enforced in services/ageSafety.ts).
 *
 * Audit summaries carry categories, never the dates themselves.
 */

/** Parses a YYYY-MM-DD date of birth and applies the platform's validity and minimum-age rules. */
export function parseDob(value: string): Date {
  const age = ageFrom(value);
  if (age === null || age < 0 || age > MAX_VALID_AGE) throw ApiError.badRequest('Enter a real date of birth.');
  if (age < MINIMUM_AGE) throw ApiError.badRequest(`Enhakkore is for members aged ${MINIMUM_AGE} and over.`);
  const dob = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(dob.getTime())) throw ApiError.badRequest('Enter a real date of birth.');
  return dob;
}

export const dayOf = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** A member may set their own date of birth only while no valid one is on file. */
export function dobIsLocked(current: Date | null | undefined) {
  return ageGroup(current ?? null) !== 'UNKNOWN';
}

/** A member's first-date write that lost: 409 dob_locked, unless the winning write saved this very date. */
export class DobAlreadySaved extends Error {}
function dobLockedOrSame(current: Date | null, dob: Date) {
  if (current && dobIsLocked(current) && dayOf(current) === dayOf(dob)) return new DobAlreadySaved();
  return ApiError.conflict(DOB_LOCKED_MESSAGE, 'dob_locked');
}

export const DOB_LOCKED_MESSAGE = 'Your date of birth is already saved. To correct it, send a correction request from your profile; the safety team reviews it.';

/**
 * Consequences of moving between age categories. Nothing is deleted except
 * live Nearby positions and pending (unanswered) friend requests across the
 * new boundary; friendships, conversations and messages are kept. Existing
 * cross-category direct messages become read-only through the live checks in
 * services/ageSafety.ts (assertCanDirectMessage).
 */
export async function applyCategoryChange(userId: string, after: AgeGroup, at = new Date()) {
  // Nearby off, and consent withdrawn: the member must read and accept it again (after the cooldown).
  await prisma.nearbyPreference.updateMany({ where: { userId }, data: { status: 'OFF', consentVersion: null, consentAt: null } });
  await withdraw(userId);

  // Pending friend requests either way, where the other member is now across the boundary.
  const pending = await prisma.connection.findMany({
    where: { status: 'PENDING', OR: [{ requesterId: userId }, { addresseeId: userId }] },
    select: { id: true, requesterId: true, addresseeId: true },
  });
  const otherIds = [...new Set(pending.map((c) => (c.requesterId === userId ? c.addresseeId : c.requesterId)))];
  const pendingDirect = await prisma.conversation.findMany({
    where: { kind: 'DIRECT', requestStatus: 'PENDING', members: { some: { userId } } },
    select: { id: true, members: { select: { userId: true } } },
  });
  for (const c of pendingDirect) for (const m of c.members) if (m.userId !== userId) otherIds.push(m.userId);
  const others = otherIds.length
    ? await prisma.user.findMany({ where: { id: { in: [...new Set(otherIds)] } }, select: { id: true, dateOfBirth: true } })
    : [];
  const groupOf = new Map(others.map((o) => [o.id, ageGroup(o.dateOfBirth, at)]));
  const across = (otherId: string) => !canPrivatelyInteract(after, groupOf.get(otherId) ?? 'UNKNOWN');

  const cancelConnections = pending.filter((c) => across(c.requesterId === userId ? c.addresseeId : c.requesterId)).map((c) => c.id);
  if (cancelConnections.length) await prisma.connection.deleteMany({ where: { id: { in: cancelConnections } } });

  const cancelDirect = pendingDirect.filter((c) => c.members.some((m) => m.userId !== userId && across(m.userId))).map((c) => c.id);
  if (cancelDirect.length) await prisma.conversation.updateMany({ where: { id: { in: cancelDirect } }, data: { requestStatus: 'DECLINED' } });

  return { friendRequestsCancelled: cancelConnections.length, messageRequestsCancelled: cancelDirect.length };
}

/**
 * Writes a new date of birth (staff paths only, or a member's first one) and,
 * when the category changes, applies every consequence above. Returns what changed.
 */
export async function writeDateOfBirth(req: Request | null, userId: string, dob: Date, summary: string, opts: { firstSetFrom?: Date | null } = {}) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, dateOfBirth: true, profileVisibility: true } });
  // The member's own first date of birth: only while the value they were checked against (none, or
  // an invalid one) is still the one on file. A concurrent first write that already won makes every
  // other one a locked-date refusal, never an unreviewed change of category.
  const memberFirstSet = 'firstSetFrom' in opts;
  if (memberFirstSet) {
    const expected = opts.firstSetFrom ?? null;
    if (dobIsLocked(expected) || (user.dateOfBirth?.getTime() ?? null) !== (expected?.getTime() ?? null)) throw dobLockedOrSame(user.dateOfBirth, dob);
    user.dateOfBirth = expected;
  }
  const before = ageGroup(user.dateOfBirth);
  const after = ageGroup(dob);
  const changed = before !== 'UNKNOWN' && before !== after;
  const now = new Date();
  const becomesUnder16 = (ageFrom(dob) ?? 0) < AGE_SAFETY_SPLIT && before !== 'UNDER16';
  // Only if the date on file is still the one just read: two concurrent writes cannot both apply.
  const written = await prisma.user.updateMany({
    where: { id: userId, dateOfBirth: user.dateOfBirth },
    data: {
      dateOfBirth: dob,
      ...(changed ? { ageCategoryChangedAt: now, nearbyGaming: false, approxLat: null, approxLng: null, approxLocatedAt: null } : {}),
      ...(becomesUnder16 ? { profileVisibility: 'HIDDEN', nearbyGaming: false } : {}),
    },
  });
  if (written.count !== 1) {
    if (memberFirstSet) throw dobLockedOrSame((await prisma.user.findUnique({ where: { id: userId }, select: { dateOfBirth: true } }))?.dateOfBirth ?? null, dob);
    throw ApiError.conflict('The date of birth was changed at the same time. Reload and try again.', 'dob_conflict');
  }
  let effects = { friendRequestsCancelled: 0, messageRequestsCancelled: 0 };
  if (changed) effects = await applyCategoryChange(userId, after, now);
  await audit(req, {
    action: 'update',
    entityType: 'user',
    entityId: userId,
    summary: `${summary} (category ${before === 'UNKNOWN' ? after : before === after ? `${after}, unchanged` : `${before} → ${after}`}${changed ? `; Nearby off and consent withdrawn; ${effects.friendRequestsCancelled} friend and ${effects.messageRequestsCancelled} message requests cancelled; 14-day discovery pause` : ''})`,
    sensitive: true,
  });
  return { before, after, categoryChanged: changed, ...effects };
}

export async function correctionLimitProblem(userId: string): Promise<string | null> {
  const pending = await prisma.dobCorrectionRequest.findFirst({ where: { userId, status: 'PENDING' }, select: { id: true } });
  if (pending) return 'You already have a correction request waiting for review.';
  const since = new Date(Date.now() - 365 * 86_400_000);
  const count = await prisma.dobCorrectionRequest.count({ where: { userId, createdAt: { gt: since } } });
  if (count >= DOB_CORRECTION_MAX_PER_YEAR) return `You can send at most ${DOB_CORRECTION_MAX_PER_YEAR} correction requests a year. Contact support if something is still wrong.`;
  return null;
}

/** The member's view of a request: dates are their own, so they may see them. */
export function toMemberRequest(r: { id: string; requestedDob: Date; reason: string; status: string; note: string | null; createdAt: Date; reviewedAt: Date | null }) {
  return { id: r.id, requestedDob: dayOf(r.requestedDob), reason: r.reason, status: r.status, note: r.note, createdAt: r.createdAt.toISOString(), reviewedAt: r.reviewedAt ? r.reviewedAt.toISOString() : null };
}
