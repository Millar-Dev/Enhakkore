import type { Request } from 'express';
import { AGE_SAFETY_SPLIT, DOB_CORRECTION_MAX_PER_YEAR, MAX_VALID_AGE, MINIMUM_AGE, ageFrom, ageGroup, canPrivatelyInteract, type AgeGroup } from '@enhakkore/shared';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { audit } from './audit';
import { withdraw } from './nearby';
import { subjectHostId, subjectMixedAge } from './ageSafety';
import { removeFromConversation } from '../realtime/socket';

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

/**
 * Oldest age accepted when a date of birth is entered (sign-up, first set, correction request,
 * staff approval and owner correction): under 100. Far below MAX_VALID_AGE (120), the age at which
 * ageGroup() stops trusting a stored date, so a date accepted today stays a valid date for at least
 * 21 years; and a stored date stays locked even after that (dobIsLocked).
 */
export const MAX_ACCEPTED_AGE = 99;

/** Why a YYYY-MM-DD (or Date) date of birth cannot be accepted, or null when it can. */
export function dobProblem(value: string | Date, at = new Date()): string | null {
  const dob = value instanceof Date ? value : new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(dob.getTime())) return 'Enter a real date of birth.';
  // A calendar date that does not exist (2012-02-31) rolls over in Date: refuse it.
  if (typeof value === 'string' && dob.toISOString().slice(0, 10) !== value) return 'Enter a real date of birth.';
  const age = ageFrom(dob, at);
  if (age === null || age < 0 || age > MAX_ACCEPTED_AGE || age > MAX_VALID_AGE) return 'Enter a real date of birth.';
  if (age < MINIMUM_AGE) return `Enhakkore is for members aged ${MINIMUM_AGE} and over.`;
  return null;
}

/** Parses a YYYY-MM-DD date of birth and applies the platform's validity, maximum- and minimum-age rules. */
export function parseDob(value: string): Date {
  const problem = dobProblem(value);
  if (problem) throw ApiError.badRequest(problem);
  return new Date(`${value}T00:00:00Z`);
}

export const dayOf = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * A member may set their own date of birth only while none is stored. Once a date is stored it is
 * locked for good, whatever ageGroup() makes of it today: a date that was valid when saved can
 * drift past MAX_VALID_AGE, and must never become self-editable again. Only a stored value that
 * cannot be read as a date at all (legacy garbage) counts as none.
 */
export function dobIsLocked(current: Date | string | null | undefined) {
  return hasStoredDob(current);
}

/** A date of birth is stored (a readable date, valid today or not). */
export function hasStoredDob(current: Date | string | null | undefined) {
  if (current === null || current === undefined) return false;
  return !Number.isNaN(new Date(current).getTime());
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

  // Friends' distance off as well (it is re-enabled by the member after the pause).
  await prisma.user.updateMany({ where: { id: userId }, data: { friendLocation: false } });

  const chatsLeft = await leaveCrossCategoryChats(userId, after, at);
  return { friendRequestsCancelled: cancelConnections.length, messageRequestsCancelled: cancelDirect.length, chatsLeft };
}

/**
 * After a change of category the member leaves every small private chat shared with the other
 * category: direct conversations with a member across the boundary, gaming invitation and match
 * chats with anyone across it, and the chats of single-category spaces (gatherings, guilds and teams,
 * gaming sessions, member-hosted activities, member-created groups) whose host is across it. Seats
 * are marked left (history up to now stays readable to them) and they are taken off the live channel
 * at once. Approved mixed-age spaces are not touched.
 */
export async function leaveCrossCategoryChats(userId: string, after: AgeGroup, at = new Date()) {
  const seats = await prisma.conversationMember.findMany({
    where: { userId, leftAt: null },
    select: { id: true, conversationId: true, conversation: { select: { kind: true, subjectType: true, subjectId: true, members: { where: { leftAt: null, userId: { not: userId } }, select: { userId: true } } } } },
  });
  const groups = new Map<string, AgeGroup>();
  const groupOf = async (id: string) => {
    if (!groups.has(id)) groups.set(id, ageGroup((await prisma.user.findUnique({ where: { id }, select: { dateOfBirth: true } }))?.dateOfBirth ?? null, at));
    return groups.get(id)!;
  };
  const across = async (id: string) => !canPrivatelyInteract(after, await groupOf(id));
  let left = 0;
  for (const seat of seats) {
    const c = seat.conversation;
    let leave = false;
    if (c.kind === 'DIRECT' || c.subjectType === 'GAME_INVITE' || c.subjectType === 'GAME_MATCH') {
      for (const m of c.members) if (await across(m.userId)) { leave = true; break; }
    } else if (c.subjectType && c.subjectId && !(await subjectMixedAge(c.subjectType, c.subjectId))) {
      const host = await subjectHostId(c.subjectType, c.subjectId);
      leave = !!host && host !== userId && (await across(host));
    }
    if (!leave) continue;
    await prisma.conversationMember.update({ where: { id: seat.id }, data: { leftAt: at } });
    await removeFromConversation(seat.conversationId, userId).catch(() => undefined);
    left += 1;
  }
  return left;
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
  // Any write that lands in another category than the stored one is a change of category, including
  // a stored date that no longer reads as valid (UNKNOWN) moving to either category. Only a first date
  // (nothing readable stored) is not.
  const changed = hasStoredDob(user.dateOfBirth) && before !== after;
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
  let effects = { friendRequestsCancelled: 0, messageRequestsCancelled: 0, chatsLeft: 0 };
  if (changed) effects = await applyCategoryChange(userId, after, now);
  await audit(req, {
    action: 'update',
    entityType: 'user',
    entityId: userId,
    summary: `${summary} (category ${before === 'UNKNOWN' ? after : before === after ? `${after}, unchanged` : `${before} → ${after}`}${changed ? `; Nearby off and consent withdrawn; ${effects.friendRequestsCancelled} friend and ${effects.messageRequestsCancelled} message requests cancelled; ${effects.chatsLeft} cross-category chats left; 14-day discovery pause` : ''})`,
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
