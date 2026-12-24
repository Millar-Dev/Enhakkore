import type { Message } from '@prisma/client';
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
