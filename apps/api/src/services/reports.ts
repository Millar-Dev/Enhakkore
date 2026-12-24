import type { Message } from '@prisma/client';
import { shortenText } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';
import { notifyStaff } from './notifications';
import { isMinor } from './social';
import { decryptText, encryptText, tryDecryptText } from '../lib/crypto';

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
const MARK = /\n?\[evidence:(v1:[A-Za-z0-9_\-:]+)\]\s*$/;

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
      body: `Reason given: ${shortenText(report.reason, 80)}. Open it to review.`,
      link: options.link ?? (isMessage ? '/admin/messages' : '/admin/moderation'),
      dedupeKey: `report-new:${report.id}`,
    } as const;
    // Same key for everyone: a person with two of the rights still gets one alert.
    for (const permission of permissions) await notifyStaff(permission, input);
  } catch (error) {
    console.error(`[reports] staff alert failed for report ${report.id}: ${(error as Error).message}`);
  }
}
