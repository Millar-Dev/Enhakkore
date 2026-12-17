import type { DirectMessage, GroupMessage } from '@enhakkore/api-client';

/**
 * The rules that keep a chat right, kept apart from the screens so they can be
 * tested on their own:
 *
 *  - Messages are ordered by (time, id), the same order the server pages in
 *    (A5), so two messages sent in the same millisecond never swap or vanish.
 *  - Pages, live messages and catch-ups are merged by id: nothing shows twice.
 *  - A message being sent carries a clientId chosen on this phone. When the
 *    stored message comes back (from the send, the socket or a catch-up), it
 *    replaces the "sending" bubble instead of appearing next to it.
 */

export type SendState = 'sent' | 'sending' | 'failed';

export interface ChatMessage {
  /** The server's id, or `local:<clientId>` while it is still being sent. */
  id: string;
  clientId: string | null;
  authorId: string;
  authorName: string | null;
  mine: boolean;
  kind: string;
  body: string;
  attachments: string[];
  createdAt: string;
  removed: boolean;
  replyTo: { id: string; body: string; author: string | null } | null;
  state: SendState;
}

/**
 * `meId` decides "mine": live private messages reach every member with
 * mine=false, so the author's own phone works it out from authorId.
 */
export function fromDirect(m: DirectMessage, meId: string | null = null): ChatMessage {
  return {
    id: m.id,
    clientId: m.clientId ?? null,
    authorId: m.authorId,
    authorName: null,
    mine: meId ? m.authorId === meId : m.mine,
    kind: m.kind,
    body: m.body,
    attachments: m.attachments ?? [],
    createdAt: m.createdAt,
    removed: !!m.removed,
    replyTo: m.replyTo ? { id: m.replyTo.id, body: m.replyTo.body, author: null } : null,
    state: 'sent',
  };
}

export function fromGroup(m: GroupMessage, meId: string | null): ChatMessage {
  return {
    id: m.id,
    clientId: m.clientId ?? null,
    authorId: m.author.id,
    authorName: m.author.name,
    mine: !!meId && m.author.id === meId,
    kind: m.kind,
    body: m.body,
    attachments: m.attachments ?? [],
    createdAt: m.createdAt,
    removed: m.kind === 'REMOVED',
    replyTo: m.replyTo ? { id: m.replyTo.id, body: m.replyTo.body, author: m.replyTo.author } : null,
    state: 'sent',
  };
}

/** Oldest first, by time and then id: the server's order. */
export function compareMessages(a: Pick<ChatMessage, 'createdAt' | 'id'>, b: Pick<ChatMessage, 'createdAt' | 'id'>): number {
  const ta = Date.parse(a.createdAt);
  const tb = Date.parse(b.createdAt);
  if (ta !== tb) return ta - tb;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Adds messages to a list: a known id is updated in place (an edit or a
 * removal), a stored message replaces the sending bubble with its clientId,
 * and the result stays in server order with no repeats.
 */
export function mergeMessages(existing: readonly ChatMessage[], incoming: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const message of existing) byId.set(message.id, message);
  for (const message of incoming) {
    if (message.clientId && message.state === 'sent') byId.delete(localId(message.clientId));
    byId.set(message.id, message);
  }
  return [...byId.values()].sort(compareMessages);
}

/**
 * The newest page, fetched again, is the truth for the stretch it covers:
 * anything stored in that stretch but missing from it was removed on the
 * server (deleted for everyone, hidden), so it goes. Older messages and
 * bubbles still being sent are kept.
 */
export function reconcileLatest(existing: readonly ChatMessage[], latest: readonly ChatMessage[], complete: boolean): ChatMessage[] {
  if (latest.length === 0) {
    // An empty newest page means the chat is empty (or was cleared).
    return complete ? existing.filter((m) => m.state !== 'sent') : [...existing];
  }
  const oldest = [...latest].sort(compareMessages)[0]!;
  const ids = new Set(latest.map((m) => m.id));
  const kept = existing.filter((m) => m.state !== 'sent' || compareMessages(m, oldest) < 0 || ids.has(m.id));
  return mergeMessages(kept, latest);
}

/** The newest message the server has confirmed: where a catch-up starts. */
export function newestStored(messages: readonly ChatMessage[]): ChatMessage | null {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i]!.state === 'sent') return messages[i]!;
  return null;
}

/** The oldest message the server has confirmed: where "load earlier" starts. */
export function oldestStored(messages: readonly ChatMessage[]): ChatMessage | null {
  return messages.find((m) => m.state === 'sent') ?? null;
}

export const localId = (clientId: string) => `local:${clientId}`;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** 20 random characters, the format the server accepts for clientId. */
export function makeClientId(randomBytes: (n: number) => Uint8Array): string {
  return Array.from(randomBytes(20), (b) => ALPHABET[b & 63]).join('');
}

/* --------------------------------- outbox --------------------------------- */

/** A message written on this phone that the server has not confirmed yet. */
export interface Outgoing {
  thread: string; // "direct:<id>" or "group:<id>"
  clientId: string;
  body: string;
  createdAt: string;
  failed: boolean;
  /** A photo: kind 'IMAGE' and its uploaded address. Left out for text (older saved items too). */
  kind?: 'TEXT' | 'IMAGE';
  attachments?: string[];
}

export function pendingBubble(item: Outgoing, meId: string): ChatMessage {
  return {
    id: localId(item.clientId),
    clientId: item.clientId,
    authorId: meId,
    authorName: null,
    mine: true,
    kind: item.kind ?? 'TEXT',
    body: item.body,
    attachments: item.attachments ?? [],
    // Shown after everything stored: the server's time decides its place once sent.
    createdAt: item.createdAt,
    removed: false,
    replyTo: null,
    state: item.failed ? 'failed' : 'sending',
  };
}

/** Photos are shown as pictures; any other attachment (video, voice, document) as a link to open. */
export function photoOf(m: Pick<ChatMessage, 'kind' | 'attachments' | 'removed'>): string | null {
  if (m.removed || m.kind !== 'IMAGE') return null;
  return m.attachments[0] ?? null;
}

/**
 * The text under a photo. The website sends the file's name when no caption
 * was written ("IMG_2041.jpg"), and this app sends its "Photo" label: neither
 * is worth repeating under the picture.
 */
export function photoCaption(body: string, label: string): string {
  const text = body.trim();
  if (!text || text === label || /^[^\s/]+\.(jpe?g|png|webp|heic|heif|gif|avif)$/i.test(text)) return '';
  return text;
}

/** Why a send failed decides whether trying again can help. */
export function retryable(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  // No answer (offline, timeout), too many at once, or a server hiccup: try again later.
  return status === undefined || status === 0 || status === 429 || status >= 500;
}
