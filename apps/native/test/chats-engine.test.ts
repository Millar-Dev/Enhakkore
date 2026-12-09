import { compareMessages, makeClientId, mergeMessages, newestStored, oldestStored, pendingBubble, reconcileLatest, retryable, fromDirect, type ChatMessage } from '@/features/chats/engine';
import { initialsOf } from '@/features/chats/format';

const msg = (id: string, at: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  clientId: null,
  authorId: 'u1',
  authorName: null,
  mine: false,
  kind: 'TEXT',
  body: id,
  attachments: [],
  createdAt: at,
  removed: false,
  replyTo: null,
  state: 'sent',
  ...extra,
});

const T = (s: number) => new Date(Date.UTC(2026, 11, 9, 10, 0, s)).toISOString();

describe('chat engine', () => {
  it('orders by time, then id, like the server — even in the same millisecond', () => {
    const list = mergeMessages([], [msg('b', T(1)), msg('a', T(1)), msg('c', T(0))]);
    expect(list.map((m) => m.id)).toEqual(['c', 'a', 'b']);
    expect(compareMessages(msg('a', T(1)), msg('a', T(1)))).toBe(0);
  });

  it('never shows the same message twice and keeps the newest copy', () => {
    const list = mergeMessages([msg('a', T(0)), msg('b', T(1))], [msg('b', T(1), { body: 'edited' }), msg('c', T(2))]);
    expect(list.map((m) => m.id)).toEqual(['a', 'b', 'c']);
    expect(list[1]!.body).toBe('edited');
  });

  it('the stored message replaces its sending bubble', () => {
    const bubble = pendingBubble({ thread: 'direct:x', clientId: 'CID', body: 'hi', createdAt: T(5), failed: false }, 'me');
    expect(bubble.state).toBe('sending');
    const list = mergeMessages([msg('a', T(0)), bubble], [msg('srv1', T(3), { clientId: 'CID', mine: true })]);
    expect(list.map((m) => m.id)).toEqual(['a', 'srv1']);
  });

  it('a failed bubble says so', () => {
    expect(pendingBubble({ thread: 'g:1', clientId: 'X', body: 'b', createdAt: T(0), failed: true }, 'me').state).toBe('failed');
  });

  it('the newest page removes messages deleted on the server, but keeps older history and unsent bubbles', () => {
    const existing = [msg('old', T(0)), msg('gone', T(5)), msg('keep', T(6)), msg('local:Z', T(7), { state: 'sending', clientId: 'Z' })];
    const latest = [msg('keep', T(6)), msg('new', T(8))];
    // The page starts at T(6), so "gone" (T5) is older than it and stays: only the page's own stretch is checked.
    expect(reconcileLatest(existing, latest, false).map((m) => m.id)).toEqual(['old', 'gone', 'keep', 'local:Z', 'new']);
    const latest2 = [msg('gone2', T(4)), msg('keep', T(6))];
    expect(reconcileLatest(existing, latest2, false).map((m) => m.id)).toEqual(['old', 'gone2', 'keep', 'local:Z']);
  });

  it('an empty, complete newest page means the chat was cleared', () => {
    const existing = [msg('a', T(0)), msg('local:Q', T(1), { state: 'sending', clientId: 'Q' })];
    expect(reconcileLatest(existing, [], true).map((m) => m.id)).toEqual(['local:Q']);
  });

  it('finds where catch-up and "load earlier" start, skipping unsent bubbles', () => {
    const list = [msg('a', T(0)), msg('b', T(1)), msg('local:Q', T(2), { state: 'sending' })];
    expect(newestStored(list)!.id).toBe('b');
    expect(oldestStored(list)!.id).toBe('a');
    expect(newestStored([])).toBeNull();
  });

  it('client ids are 20 characters the server accepts', () => {
    const id = makeClientId((n) => Uint8Array.from({ length: n }, (_, i) => i * 13));
    expect(id).toMatch(/^[A-Za-z0-9_-]{20}$/);
  });

  it('tries again only when it can help', () => {
    expect(retryable({ status: 0 })).toBe(true);
    expect(retryable(new Error('offline'))).toBe(true);
    expect(retryable({ status: 429 })).toBe(true);
    expect(retryable({ status: 503 })).toBe(true);
    expect(retryable({ status: 403 })).toBe(false);
    expect(retryable({ status: 400 })).toBe(false);
  });

  it('a live private message is "mine" on the author\'s phone even though the server sends mine=false', () => {
    const dto = { id: 'm', authorId: 'me', mine: false, kind: 'TEXT', body: 'x', attachments: [], createdAt: T(0), removed: false, replyTo: null, reactions: [] };
    expect(fromDirect(dto, 'me').mine).toBe(true);
    expect(fromDirect(dto, 'other').mine).toBe(false);
    expect(fromDirect({ ...dto, mine: true }).mine).toBe(true);
  });

  it('initials for picture-less chats', () => {
    expect(initialsOf('Amina Juma')).toBe('AJ');
    expect(initialsOf('@kili')).toBe('KI');
    expect(initialsOf('')).toBe('?');
  });
});
