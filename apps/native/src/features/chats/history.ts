import type { ChatMessage } from './engine';

/**
 * Chat history on the phone, kept apart from the general screen cache: each
 * message is one row in an encrypted SQLite database, so long chats open
 * instantly, work offline, and saving a new message writes one row instead of
 * the whole cache. The server stays the source of truth; these rules decide
 * what is written.
 */

/** Messages shown when a chat opens; older ones load from the phone, then the server. */
export const OPEN_WINDOW = 300;
/** Older messages read from the phone per "load earlier". */
export const OLDER_PAGE = 200;
/** The most messages kept on the phone per chat; the oldest beyond this are dropped. */
export const KEEP_PER_THREAD = 5000;

export interface SavedThread {
  messages: ChatMessage[];
  /** The server has older messages than the oldest on the phone. */
  hasMore: boolean;
  /** The phone has older messages than those loaded so far. */
  localMore: boolean;
}

/** Only messages the server has confirmed are kept; bubbles being sent live in the outbox. */
export const storable = (m: ChatMessage) => m.state === 'sent' && !m.id.startsWith('local:');

/** What a message row holds: the message as JSON, without its send state. */
export function toRow(m: ChatMessage): string {
  const { state: _state, ...rest } = m;
  return JSON.stringify(rest);
}

export function fromRow(data: string): ChatMessage | null {
  try {
    const m = JSON.parse(data) as Omit<ChatMessage, 'state'>;
    if (!m || typeof m.id !== 'string' || typeof m.createdAt !== 'string') return null;
    return { ...m, attachments: m.attachments ?? [], state: 'sent' };
  } catch {
    return null;
  }
}

/**
 * The rows to write and remove, given what was last saved from this screen
 * (`previous`: id → row) and the messages now on screen. A message the screen
 * no longer holds is removed only if it was saved from (or loaded into) this
 * screen before — older rows never loaded stay untouched.
 */
export function diffForSave(previous: ReadonlyMap<string, string>, messages: readonly ChatMessage[]) {
  const next = new Map<string, string>();
  const upserts: { id: string; createdAt: string; data: string }[] = [];
  for (const m of messages) {
    if (!storable(m)) continue;
    const data = toRow(m);
    next.set(m.id, data);
    if (previous.get(m.id) !== data) upserts.push({ id: m.id, createdAt: m.createdAt, data });
  }
  const deletes = [...previous.keys()].filter((id) => !next.has(id));
  return { upserts, deletes, snapshot: next };
}

/** The snapshot for messages just read from the phone. */
export function snapshotOf(messages: readonly ChatMessage[]): Map<string, string> {
  return new Map(messages.filter(storable).map((m) => [m.id, toRow(m)]));
}
