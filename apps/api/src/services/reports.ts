import type { Message } from '@prisma/client';
import { shortenText } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';
import { notify, notifyStaff } from './notifications';
import { isMinor } from './social';
import type { Request } from 'express';
import { ApiError } from '../lib/http';
import { changeAccountKeepingAnOwner } from '../middleware/auth';
import { disconnectUser } from '../realtime/socket';
import { audit } from './audit';
import { decryptText, encryptText, tryDecryptText } from '../lib/crypto';
import { env } from '../env';
import { retryOnConflict } from '../lib/txConflict';

/**
 * Repair 3 (A-9): a sealed copy of a reported chat message.
 *
 * When a member reports a message in a private conversation or a group chat,
 * a copy of that one message is kept with the report, encrypted with the
 * server key, at the end of the report's details. The author unsending or
 * deleting the message later no longer erases what was reported.
 *
 * The copy is never part of what a report looks like anywhere else:
 * `readableDetails` strips it from every staff list and every answer, and
 * nothing puts it in notifications, the audit log or server logs. Only the
 * reported-message screen opens it (`readEvidence`), which needs
 * messages.view, a written reason, and writes a sensitive audit entry.
 */
const MARK = /\n?\[evidence:(v[12]:[A-Za-z0-9_\-:]+)\]\s*$/;

export interface MessageEvidence {
  messageId: string;
  conversationId: string;
  authorId: string;
  kind: string;
  body: string;
  attachments: string[];
  sentAt: string;
  keptAt: string;
}

function attachmentsOf(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

/** The copy of a message as it stands now (private-message bodies are stored encrypted). */
export function evidenceOf(message: Pick<Message, 'id' | 'conversationId' | 'userId' | 'kind' | 'body' | 'attachments' | 'encrypted' | 'createdAt' | 'deletedAt'>): MessageEvidence {
  return {
    messageId: message.id,
    conversationId: message.conversationId,
    authorId: message.userId,
    kind: message.kind,
    body: message.deletedAt ? '' : message.encrypted ? decryptText(message.body) : message.body,
    attachments: message.deletedAt ? [] : attachmentsOf(message.attachments),
    sentAt: message.createdAt.toISOString(),
    keptAt: new Date().toISOString(),
  };
}

/** Report details with the sealed copy appended. */
export function detailsWithEvidence(details: string | null | undefined, evidence: MessageEvidence): string {
  const visible = readableDetails(details) ?? '';
  return `${visible}${visible ? '\n' : ''}[evidence:${encryptText(JSON.stringify(evidence))}]`;
}

/** What a report's details may show anywhere: the sealed copy removed. */
export function readableDetails(details: string | null | undefined): string | null {
  if (details == null) return null;
  return details.replace(MARK, '');
}

/** A report row safe to send to any screen: the sealed copy removed from its details. */
export function readableReport<T extends { details?: string | null }>(row: T): T {
  return 'details' in row ? { ...row, details: readableDetails(row.details) } : row;
}

export function hasEvidence(details: string | null | undefined): boolean {
  return !!details && MARK.test(details);
}

/** Opens the sealed copy. Only for the audited reported-message screen. */
export function readEvidence(details: string | null | undefined): MessageEvidence | null {
  const found = details?.match(MARK)?.[1];
  if (!found) return null;
  try {
    // Authenticated encryption: text a member typed to look like a copy never opens.
    const plain = tryDecryptText(found);
    return plain && plain !== found ? (JSON.parse(plain) as MessageEvidence) : null;
  } catch {
    return null;
  }
}

/* ----------------------------- A-2: staff alerts ----------------------------- */

const ABOUT: Record<string, string> = {
  USER: 'a member',
  DIRECT_MESSAGE: 'a private message',
  DIRECT_CONVERSATION: 'a private conversation',
  MESSAGE: 'a chat message',
  PLACE: 'a place',
  STORY: 'a story',
  EVENT: 'an event',
  ACTIVITY: 'an activity',
  REVIEW: 'a review',
  COMMUNITY: 'a community',
  TRIP: 'a trip',
  GATHERING: 'a Social & Nightlife experience',
  RECAP: 'an activity recap',
  RECAP_COMMENT: 'a recap comment',
};
const MESSAGE_TYPES = new Set(['DIRECT_MESSAGE', 'DIRECT_CONVERSATION', 'MESSAGE']);

/** Approved urgent reasons: harassment, hate or violence (threats count as violence). */
export const URGENT_REASON = /harass|hate|violen|threat/i;

export interface NewReport { id: string; targetType: string; reason: string; reporterId: string | null }

/**
 * Tells the people who can act on a new report (A-2), in the bell and on their phone. The Owner always hears.
 * Urgent when the reason is harassment, hate or violence, or a member under 18 is involved (the reporter or
 * the member reported). The alert names neither the reporter nor what was written. A failure is logged and
 * never undoes the report.
 */
export async function alertNewReport(report: NewReport, options: { subjectUserId?: string | null; permissions?: string[]; link?: string } = {}) {
  try {
    const people = [report.reporterId, options.subjectUserId].filter((id): id is string => !!id);
    const ages = people.length ? await prisma.user.findMany({ where: { id: { in: people } }, select: { dateOfBirth: true } }) : [];
    const urgent = URGENT_REASON.test(report.reason) || ages.some((person) => isMinor(person.dateOfBirth));
    const about = ABOUT[report.targetType] ?? 'something on Enhakkore';
    const isMessage = MESSAGE_TYPES.has(report.targetType);
    const permissions = options.permissions ?? [isMessage ? 'messages.view' : 'reviews.view'];
    const input = {
      type: 'SYSTEM_ALERT',
      title: `${urgent ? 'Urgent report' : 'New report'} about ${about}`,
      // Generic: the reporter's own words stay in the report, seen only by those who open it with the right
      // permission. Alerts are also pushed to phones and shown on lock screens.
      body: 'A member sent a report. Open it to review.',
      link: options.link ?? (isMessage ? '/admin/messages' : '/admin/moderation'),
      dedupeKey: `report-new:${report.id}`,
    } as const;
    // Same key for everyone: a person with two of the rights still gets one alert.
    for (const permission of permissions) {
      // Each group is told even if telling another one failed.
      await notifyStaff(permission, input).catch((error) => console.error(`[reports] staff alert (${permission}) failed for report ${report.id}: ${(error as Error).message}`));
    }
  } catch (error) {
    console.error(`[reports] staff alert failed for report ${report.id}: ${(error as Error).message}`);
  }
}

/* ------------------- A-8: acting on a report, safely and once ------------------- */

export const OPEN_STATUSES = ['OPEN', 'REVIEWING'];

/**
 * Closes (or moves on) an open report, once: the change applies only while the report is still open, so
 * two people acting at the same moment, or a second click, cannot both act. False when it was already closed.
 */
export async function claimReport(id: string, data: { status: string; resolution?: string | null; handledById: string }) {
  const { count } = await prisma.report.updateMany({ where: { id, status: { in: OPEN_STATUSES } }, data });
  return count === 1;
}

/**
 * The member a report is about, as the report itself records it: the person reported, the author of the
 * reported message, or the other member of a reported private conversation. Null when there is none.
 */
export async function reportSubject(report: { targetType: string; targetId: string; details: string | null; reporterId: string | null }): Promise<string | null> {
  if (report.targetType === 'USER') return report.targetId;
  if (report.targetType === 'DIRECT_MESSAGE' || report.targetType === 'MESSAGE') {
    const message = await prisma.message.findUnique({ where: { id: report.targetId }, select: { userId: true } });
    return message?.userId ?? readEvidence(report.details)?.authorId ?? null;
  }
  if (report.targetType === 'DIRECT_CONVERSATION') {
    // The other member of the conversation (the reporter is the one member who is not the subject).
    const members = await prisma.conversationMember.findMany({ where: { conversationId: report.targetId }, select: { userId: true } });
    const others = members.map((m) => m.userId).filter((id) => id !== report.reporterId);
    return others.length === 1 ? others[0]! : null;
  }
  return null;
}

/**
 * The narrow suspension a Moderator may make from a report (reviews.act_on_reports): only the member the open
 * report is about, only an ordinary member account (no team role of any kind, not an organiser, not the
 * owner), never themselves, and only while that member is active. Checked before the report is claimed.
 */
export async function assertSuspendableSubject(actorId: string, subjectId: string | null) {
  if (!subjectId) throw ApiError.badRequest('This report is not about a member who can be suspended.');
  const target = await prisma.user.findUnique({ where: { id: subjectId }, select: { id: true, name: true, role: true, status: true, adminRoleId: true, extraRoles: { select: { id: true } } } });
  if (!target) throw ApiError.notFound('That member no longer exists.');
  if (target.id === actorId) throw ApiError.badRequest('You cannot change your own account status.');
  if (target.role !== 'TRAVELER' || target.adminRoleId || target.extraRoles.length) throw ApiError.forbidden('Only a member account can be suspended from a report. Team, organiser and owner accounts cannot.');
  if (target.status !== 'ACTIVE') throw ApiError.conflict('This member is not active (already suspended or closed).', 'wrong_state');
  return target;
}

/** Suspends the member (after assertSuspendableSubject and a successful claim): signed out everywhere, audited. */
export async function suspendReportedMember(req: Request, target: { id: string; name: string }, reason: string, reportId: string) {
  await changeAccountKeepingAnOwner(target.id, 'refuse', async (tx) => {
    // Checked again inside the lock: a role given a moment ago still counts.
    const now = await tx.user.findUniqueOrThrow({ where: { id: target.id }, select: { role: true, status: true, adminRoleId: true, extraRoles: { select: { id: true } } } });
    if (now.role !== 'TRAVELER' || now.adminRoleId || now.extraRoles.length) throw ApiError.forbidden('Only a member account can be suspended from a report.');
    if (now.status !== 'ACTIVE') throw ApiError.conflict('This member is not active (already suspended or closed).', 'wrong_state');
    await tx.user.update({ where: { id: target.id }, data: { status: 'SUSPENDED', statusReason: reason } });
  });
  await prisma.session.updateMany({ where: { userId: target.id, revokedAt: null }, data: { revokedAt: new Date(), revokedBy: req.auth!.id } });
  await disconnectUser(target.id);
  await audit(req, { action: 'security', entityType: 'members', entityId: target.id, summary: `Suspended ${target.name} from report ${reportId}: ${shortenText(reason, 300)}`, before: { status: 'ACTIVE' }, after: { status: 'SUSPENDED', reportId }, sensitive: true });
}

/* ------------------- A-10: the reporter hears that the report was reviewed ------------------- */

/** The one message a reporter gets when their report is closed or dismissed (approved wording, English only). */
export const REPORT_REVIEWED = { title: 'Your report was reviewed', body: 'Thanks for your report. Our team has reviewed it.' };

/** Says nothing about what was done to anyone. Once per report (dedupeKey), whichever screen closed it. Never fails the close. */
export async function tellReporter(report: { id: string; reporterId: string | null }) {
  if (!report.reporterId) return;
  await notify({ userId: report.reporterId, type: 'SYSTEM_ALERT', title: REPORT_REVIEWED.title, body: REPORT_REVIEWED.body, link: '/account/notifications', dedupeKey: `report-closed:${report.id}` })
    .catch((error) => console.error('[reports] could not tell the reporter', report.id, error instanceof Error ? error.message : 'error'));
}

/* ------------- Extra gaps: one open report per member per item, even when sent at once ------------- */

const filing = new Map<string, Promise<unknown>>();
const isPostgres = /^postgres(ql)?:\/\//.test(env.databaseUrl);

/**
 * Saves a report unless the same member already has an open report about the same item: then nothing new is
 * saved, nobody is alerted again, and the existing report is returned with duplicate = true. A closed report
 * does not stop a new one.
 *
 * Safe across several API servers sharing one database (Repair 3 correction 2): the check and the save run in
 * one transaction. On PostgreSQL the transaction first takes an advisory lock on "member + item", held until
 * it commits, so a second server's transaction for the same member and item waits and then finds the first
 * report. On SQLite only one writer can commit at a time; a transaction that loses that race is retried and
 * then finds the first report. Within one server, requests are also queued per member and item, so they do
 * not all wait on the database.
 */
export async function fileReport(data: { reporterId: string; targetType: string; targetId: string; reason: string; details?: string | null }) {
  const key = `${data.reporterId}:${data.targetType}:${data.targetId}`;
  const previous = filing.get(key) ?? Promise.resolve();
  const work = previous.catch(() => undefined).then(() =>
    retryOnConflict(
      () =>
        prisma.$transaction(
          async (tx) => {
            if (isPostgres) await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtext(${`report:${key}`}))`;
            const open = await tx.report.findFirst({ where: { reporterId: data.reporterId, targetType: data.targetType, targetId: data.targetId, status: { in: OPEN_STATUSES } } });
            if (open) return { report: open, duplicate: true };
            return { report: await tx.report.create({ data }), duplicate: false };
          },
          { maxWait: 10_000, timeout: 20_000 },
        ),
      6,
    ),
  );
  filing.set(key, work);
  try {
    return await work;
  } finally {
    if (filing.get(key) === work) filing.delete(key);
  }
}

/* ------------- Repair 3 correction 1: urgent reports first in the review queue ------------- */

/**
 * Which of these reports are urgent, by the same rule as the new-report alert: the reason is harassment, hate
 * or violence, or a member under 18 is involved (the reporter or the member reported). The member reported is
 * read from the item itself (the person, the author of the message, the other member of a private
 * conversation, the host of a Social & Nightlife experience). A sealed message copy is never opened for this.
 */
export async function urgentReportIds(rows: { id: string; reason: string; reporterId: string | null; targetType: string; targetId: string }[]): Promise<Set<string>> {
  const urgent = new Set(rows.filter((r) => URGENT_REASON.test(r.reason)).map((r) => r.id));
  const rest = rows.filter((r) => !urgent.has(r.id));
  if (!rest.length) return urgent;
  const of = (...types: string[]) => [...new Set(rest.filter((r) => types.includes(r.targetType)).map((r) => r.targetId))];
  const [messages, members, gatherings, recaps, recapComments] = await Promise.all([
    of('DIRECT_MESSAGE', 'MESSAGE').length ? prisma.message.findMany({ where: { id: { in: of('DIRECT_MESSAGE', 'MESSAGE') } }, select: { id: true, userId: true } }) : [],
    of('DIRECT_CONVERSATION').length ? prisma.conversationMember.findMany({ where: { conversationId: { in: of('DIRECT_CONVERSATION') } }, select: { conversationId: true, userId: true } }) : [],
    of('GATHERING').length ? prisma.gathering.findMany({ where: { id: { in: of('GATHERING') } }, select: { id: true, hostId: true } }) : [],
    of('RECAP').length ? prisma.activityRecap.findMany({ where: { id: { in: of('RECAP') } }, select: { id: true, userId: true } }) : [],
    of('RECAP_COMMENT').length ? prisma.recapComment.findMany({ where: { id: { in: of('RECAP_COMMENT') } }, select: { id: true, userId: true } }) : [],
  ]);
  const poster = new Map([...recaps, ...recapComments].map((r) => [r.id, r.userId]));
  const author = new Map(messages.map((m) => [m.id, m.userId]));
  const host = new Map(gatherings.map((g) => [g.id, g.hostId]));
  const people = (r: (typeof rest)[number]): string[] => {
    const subject =
      r.targetType === 'USER' ? [r.targetId]
      : r.targetType === 'DIRECT_MESSAGE' || r.targetType === 'MESSAGE' ? [author.get(r.targetId)]
      : r.targetType === 'DIRECT_CONVERSATION' ? members.filter((m) => m.conversationId === r.targetId && m.userId !== r.reporterId).map((m) => m.userId)
      : r.targetType === 'GATHERING' ? [host.get(r.targetId)]
      : r.targetType === 'RECAP' || r.targetType === 'RECAP_COMMENT' ? [poster.get(r.targetId)]
      : [];
    return [r.reporterId, ...subject].filter((id): id is string => !!id);
  };
  const ids = [...new Set(rest.flatMap(people))];
  if (!ids.length) return urgent;
  const minors = new Set((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, dateOfBirth: true } })).filter((u) => isMinor(u.dateOfBirth)).map((u) => u.id));
  for (const r of rest) if (people(r).some((id) => minors.has(id))) urgent.add(r.id);
  return urgent;
}

/** What a member sees when they report the same thing twice while the first report is open. */
export const ALREADY_REPORTED = 'You have already reported this. The team will look into it.';

/**
 * The item a report from the general report button is about must exist (and a chat message must be in a
 * conversation the reporter belongs to). Returns the subject member, if any, and the sealed copy of a message.
 */
export async function reportTargetOf(reporterId: string, targetType: string, targetId: string): Promise<{ subjectUserId: string | null; evidence: MessageEvidence | null }> {
  const none = { subjectUserId: null, evidence: null };
  const exists = async (count: Promise<number>) => {
    if (!(await count)) throw ApiError.notFound('That item does not exist (any more).');
  };
  switch (targetType) {
    case 'USER': {
      if (targetId === reporterId) throw ApiError.badRequest('You cannot report yourself.');
      await exists(prisma.user.count({ where: { id: targetId } }));
      return { subjectUserId: targetId, evidence: null };
    }
    case 'ACTIVITY': await exists(prisma.activity.count({ where: { id: targetId } })); return none;
    case 'PLACE': await exists(prisma.place.count({ where: { id: targetId } })); return none;
    case 'EVENT': await exists(prisma.event.count({ where: { id: targetId } })); return none;
    case 'STORY': await exists(prisma.story.count({ where: { id: targetId } })); return none;
    case 'REVIEW': await exists(prisma.placeReview.count({ where: { id: targetId } })); return none;
    case 'COMMUNITY': await exists(prisma.community.count({ where: { id: targetId } })); return none;
    case 'TRIP': await exists(prisma.trip.count({ where: { id: targetId } })); return none;
    case 'MESSAGE': {
      const message = await prisma.message.findUnique({ where: { id: targetId } });
      const member = message ? await prisma.conversationMember.count({ where: { conversationId: message.conversationId, userId: reporterId } }) : 0;
      // Not found either way: a member cannot learn that a message exists in a chat they are not in.
      if (!message || !member) throw ApiError.notFound('That item does not exist (any more).');
      return { subjectUserId: message.userId, evidence: evidenceOf(message) };
    }
    default:
      throw ApiError.badRequest('This cannot be reported here.');
  }
}
