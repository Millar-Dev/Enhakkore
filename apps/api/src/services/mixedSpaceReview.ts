import { type AgeGroup, ageGroup, canPrivatelyInteract } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';
import { TEAM_ROLES, activityIsMixedAge, communityIsMixedAge, isTeamAccount } from './ageSafety';
import { type SpaceRef, activeMemberIds } from './spaceAge';
import { notify } from './notifications';

/**
 * Spaces to review for age safety (Repair 4 Part B, B15).
 *
 * A member-run community, group, study group or activity belongs to its host's age category
 * (services/ageSafety.ts); only official, seeded or team-made spaces, and activities run by staff or a
 * verified organiser, mix ages. Since Part A a partner account is not the team, so a community a partner
 * created stopped mixing ages; the same happens when a staff member's access is removed, or an organiser
 * is no longer verified. Members who joined while it mixed ages and are of the other category from the host
 * keep a membership they can no longer use (posting is refused), and nobody is told.
 *
 * This finds those spaces for the safety team: the space, the host's account type (never their name) and
 * counts. It never names a member, gives no member list and has no search on members. It changes nothing.
 * Spaces whose host deleted their account are on the "Spaces without a host" list instead (B2).
 */

export type OwnerType = 'PARTNER' | 'FORMER_STAFF' | 'ORGANISER_NOT_VERIFIED' | 'MEMBER';
export const OWNER_LABEL: Record<OwnerType, string> = {
  PARTNER: 'Partner account',
  FORMER_STAFF: 'Former staff member',
  ORGANISER_NOT_VERIFIED: 'Organiser, not verified now',
  MEMBER: 'Member',
};

export interface MixedSpace {
  type: 'COMMUNITY' | 'ACTIVITY';
  id: string;
  slug: string;
  kind: string;
  name: string;
  status: string;
  ownerType: OwnerType;
  ownerTypeLabel: string;
  hostCategory: AgeGroup;
  counts: { under16: number; sixteenPlus: number; unknown: number; team: number };
  /** Members of the other category from the host: kept as members, but they can no longer take part. */
  cutOff: number;
  reason: string;
  /** What the team can decide here (communities only). */
  canMarkOfficial: boolean;
  canClose: boolean;
  closeLabel: string | null;
}

const GROUP_WORDS: Record<AgeGroup, string> = { UNDER16: 'under 16', SIXTEEN_PLUS: '16 or over', UNKNOWN: 'of unknown age' };

async function ownerTypes(ids: string[]): Promise<Map<string, { type: OwnerType; team: boolean; group: AgeGroup; live: boolean }>> {
  const out = new Map<string, { type: OwnerType; team: boolean; group: AgeGroup; live: boolean }>();
  if (!ids.length) return out;
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, role: true, status: true, dateOfBirth: true, ...TEAM_ROLES } });
  const revoked = await prisma.auditLog.findMany({ where: { entityType: 'staff', entityId: { in: ids }, summary: { startsWith: 'Revoked control-centre access' } }, select: { entityId: true } });
  const wasStaff = new Set(revoked.map((row) => row.entityId));
  const applied = await prisma.organiserApplication.findMany({ where: { userId: { in: ids }, status: 'APPROVED' }, select: { userId: true } });
  const organisers = new Set(applied.map((row) => row.userId));
  for (const user of users) {
    const team = user.status !== 'DELETED' && isTeamAccount(user);
    const type: OwnerType = user.role === 'STAFF' ? 'PARTNER' : wasStaff.has(user.id) ? 'FORMER_STAFF' : organisers.has(user.id) ? 'ORGANISER_NOT_VERIFIED' : 'MEMBER';
    out.set(user.id, { type, team, group: ageGroup(user.dateOfBirth), live: user.status !== 'DELETED' });
  }
  return out;
}

/** Counts by category of the people in a space (its host left out), and how many are of the other category. */
async function countSpace(space: SpaceRef, hostId: string, hostGroup: AgeGroup) {
  const ids = (await activeMemberIds(space)).filter((id) => id !== hostId);
  const counts = { under16: 0, sixteenPlus: 0, unknown: 0, team: 0 };
  let cutOff = 0;
  if (!ids.length) return { counts, cutOff };
  const users = await prisma.user.findMany({ where: { id: { in: ids }, status: { not: 'DELETED' } }, select: { id: true, role: true, status: true, dateOfBirth: true, ...TEAM_ROLES } });
  for (const user of users) {
    if (isTeamAccount(user)) { counts.team += 1; continue; }
    const group = ageGroup(user.dateOfBirth);
    if (group === 'UNDER16') counts.under16 += 1;
    else if (group === 'SIXTEEN_PLUS') counts.sixteenPlus += 1;
    else counts.unknown += 1;
    if (!canPrivatelyInteract(hostGroup, group)) cutOff += 1;
  }
  return { counts, cutOff };
}

function reasonFor(ownerType: OwnerType, hostGroup: AgeGroup, cutOff: number, label: string) {
  const why = {
    PARTNER: `It is run by a partner account, which is not the Enhakkore team, so this ${label} no longer mixes ages.`,
    FORMER_STAFF: `Its host's control-centre access was removed, so this ${label} no longer mixes ages.`,
    ORGANISER_NOT_VERIFIED: `Its host is not a verified organiser now, so this ${label} no longer mixes ages.`,
    MEMBER: `It is run by a member, so this ${label} is for the host's age group only.`,
  }[ownerType];
  return `${why} The host is ${GROUP_WORDS[hostGroup]}. ${cutOff} member${cutOff === 1 ? ' is' : 's are'} from the other age group: still listed as member${cutOff === 1 ? '' : 's'}, but no longer able to take part, and nobody has been told.`;
}

/** Every live-hosted, member-run community, group, study group and activity that still holds members of the other age group. Reads only. */
export async function mixedSpacesToReview(): Promise<MixedSpace[]> {
  const [communities, activities] = await Promise.all([
    prisma.community.findMany({ where: { official: false, createdById: { not: null } }, select: { id: true, slug: true, name: true, kind: true, status: true, official: true, createdById: true }, take: 5000 }),
    prisma.activity.findMany({ where: { source: { not: 'ADMIN' }, OR: [{ organiserUserId: { not: null } }, { createdById: { not: null } }] }, select: { id: true, slug: true, title: true, status: true, source: true, organiserUserId: true, createdById: true }, take: 5000 }),
  ]);
  const hostIds = [...new Set([...communities.map((c) => c.createdById!), ...activities.map((a) => (a.organiserUserId ?? a.createdById)!)])];
  const owners = await ownerTypes(hostIds);
  const items: MixedSpace[] = [];
  for (const c of communities) {
    const owner = owners.get(c.createdById!);
    // Deleted hosts: "Spaces without a host" (B2). Team hosts: the space mixes ages as approved.
    if (!owner || !owner.live || owner.team || (await communityIsMixedAge(c))) continue;
    const { counts, cutOff } = await countSpace({ type: 'COMMUNITY', id: c.id }, c.createdById!, owner.group);
    if (!cutOff) continue;
    const label = c.kind === 'STUDY_GROUP' ? 'study group' : c.kind === 'GROUP' ? 'group' : 'community';
    items.push({
      type: 'COMMUNITY', id: c.id, slug: c.slug, kind: label, name: c.name, status: c.status,
      ownerType: owner.type, ownerTypeLabel: OWNER_LABEL[owner.type], hostCategory: owner.group, counts, cutOff,
      reason: reasonFor(owner.type, owner.group, cutOff, label),
      canMarkOfficial: true, canClose: true,
      closeLabel: owner.group === 'UNDER16' ? 'Close to members aged 16 and over' : 'Close to under-16 members',
    });
  }
  for (const a of activities) {
    const hostId = (a.organiserUserId ?? a.createdById)!;
    const owner = owners.get(hostId);
    if (!owner || !owner.live || owner.team || (await activityIsMixedAge(a))) continue;
    const { counts, cutOff } = await countSpace({ type: 'ACTIVITY', id: a.id }, hostId, owner.group);
    if (!cutOff) continue;
    items.push({
      type: 'ACTIVITY', id: a.id, slug: a.slug, kind: 'activity', name: a.title, status: a.status,
      ownerType: owner.type, ownerTypeLabel: OWNER_LABEL[owner.type], hostCategory: owner.group, counts, cutOff,
      reason: `${reasonFor(owner.type, owner.group, cutOff, 'activity')} Activities can hold paid places, so nothing can be changed from this list: use the activity's own tools.`,
      canMarkOfficial: false, canClose: false, closeLabel: null,
    });
  }
  return items.sort((x, y) => y.cutOff - x.cutOff || x.name.localeCompare(y.name));
}

/** The single entry for one community, if it is still on the list (decisions re-check it). */
export async function mixedCommunity(id: string): Promise<MixedSpace | null> {
  const c = await prisma.community.findUnique({ where: { id }, select: { id: true, official: true, createdById: true } });
  if (!c || c.official || !c.createdById) return null;
  return (await mixedSpacesToReview()).find((item) => item.type === 'COMMUNITY' && item.id === id) ?? null;
}

/* ---------------------------------------------- Notices to members removed by a closure ---------------------------------------------- */

/**
 * When the team closes a space to one age group, every member who actually lost their place is told, in the
 * same words for everyone: they can no longer take part because the space's access arrangements changed. The
 * notice never mentions an age, another member or the review. The ids of the people removed are kept with the
 * closure (internal only, never returned by any address) so a notice that could not be written can be sent
 * again; a per-person key means a retry never sends a second notice to someone already told.
 */
const CLOSED_PREFIX = 'ageReview.closedSpace:';
interface ClosedRecord { name: string; kind: string; closedAt: string; ids: string[] }

export const closureNoticeKey = (communityId: string) => `age-space-closed:${communityId}`;

async function readClosure(communityId: string): Promise<ClosedRecord | null> {
  const raw = (await prisma.platformSetting.findUnique({ where: { key: CLOSED_PREFIX + communityId } }))?.value;
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as ClosedRecord;
    return Array.isArray(value.ids) ? value : null;
  } catch {
    return null;
  }
}

/** Keeps who a closure removed; a second closure of the same space adds to the list, never replaces it. */
export async function recordClosure(communityId: string, entry: { name: string; kind: string }, removed: string[]) {
  const live = removed.length ? await prisma.user.findMany({ where: { id: { in: removed }, status: { not: 'DELETED' } }, select: { id: true } }) : [];
  const earlier = await readClosure(communityId);
  const ids = [...new Set([...(earlier?.ids ?? []), ...live.map((u) => u.id)])];
  const record: ClosedRecord = { name: entry.name, kind: entry.kind, closedAt: earlier?.closedAt ?? new Date().toISOString(), ids };
  const value = JSON.stringify(record);
  await prisma.platformSetting.upsert({ where: { key: CLOSED_PREFIX + communityId }, create: { key: CLOSED_PREFIX + communityId, value }, update: { value } });
}

async function noticesSent(communityId: string, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const rows = await prisma.notification.findMany({ where: { userId: { in: ids }, dedupeKey: closureNoticeKey(communityId) }, select: { userId: true } });
  return new Set(rows.map((row) => row.userId));
}

/**
 * Sends the notice to each removed member who does not have it yet. The outcome is counted from the notices
 * actually stored afterwards, not from what was attempted, so a failure is reported as not sent.
 */
export async function sendClosureNotices(communityId: string): Promise<{ recipients: number; notified: number; notSent: number } | null> {
  const record = await readClosure(communityId);
  if (!record) return null;
  const already = await noticesSent(communityId, record.ids);
  for (const userId of record.ids) {
    if (already.has(userId)) continue;
    try {
      await notify({
        userId,
        type: 'SYSTEM_ALERT',
        title: `Access to “${record.name}” has changed`,
        body: `You can no longer take part in the ${record.kind} “${record.name}” because its access arrangements have changed.`,
        dedupeKey: closureNoticeKey(communityId),
      });
    } catch {
      // Counted below as not sent; the team can send it again from the review list.
    }
  }
  const sent = await noticesSent(communityId, record.ids);
  return { recipients: record.ids.length, notified: sent.size, notSent: record.ids.length - sent.size };
}

/** Closures with notices still not sent, for the review list (space name and a count only). */
export async function unsentClosureNotices() {
  const rows = await prisma.platformSetting.findMany({ where: { key: { startsWith: CLOSED_PREFIX } }, select: { key: true, value: true }, take: 1000 });
  const out: { id: string; kind: string; name: string; closedAt: string; notSent: number }[] = [];
  for (const row of rows) {
    const id = row.key.slice(CLOSED_PREFIX.length);
    let record: ClosedRecord;
    try { record = JSON.parse(row.value) as ClosedRecord; } catch { continue; }
    if (!Array.isArray(record.ids) || !record.ids.length) continue;
    const notSent = record.ids.length - (await noticesSent(id, record.ids)).size;
    if (notSent > 0) out.push({ id, kind: record.kind, name: record.name, closedAt: record.closedAt, notSent });
  }
  return out;
}
