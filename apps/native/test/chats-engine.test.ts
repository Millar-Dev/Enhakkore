import { compareMessages, makeClientId, mergeMessages, newestStored, oldestStored, pendingBubble, photoCaption, photoOf, reconcileLatest, retryable, fromDirect, type ChatMessage } from '@/features/chats/engine';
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

describe('photos in chats', () => {
  const T0 = '2026-12-17T08:00:00.000Z';

  test('a photo waiting to send shows as a photo bubble, not as text', () => {
    const bubble = pendingBubble({ thread: 'group:g1', clientId: 'PHOTO1', body: 'Photo', kind: 'IMAGE', attachments: ['https://res.cloudinary.com/x/image/upload/v1/a.jpg'], createdAt: T0, failed: false }, 'me');
    expect(bubble.kind).toBe('IMAGE');
    expect(bubble.attachments).toEqual(['https://res.cloudinary.com/x/image/upload/v1/a.jpg']);
    expect(photoOf(bubble)).toBe('https://res.cloudinary.com/x/image/upload/v1/a.jpg');
  });

  test('text saved in the outbox before photos existed still sends as text', () => {
    const bubble = pendingBubble({ thread: 'direct:x', clientId: 'OLD', body: 'hi', createdAt: T0, failed: false }, 'me');
    expect(bubble.kind).toBe('TEXT');
    expect(bubble.attachments).toEqual([]);
    expect(photoOf(bubble)).toBeNull();
  });

  test('only image messages show a picture; removed photos never do', () => {
    expect(photoOf({ kind: 'IMAGE', attachments: ['https://a/b.jpg'], removed: false })).toBe('https://a/b.jpg');
    expect(photoOf({ kind: 'IMAGE', attachments: ['https://a/b.jpg'], removed: true })).toBeNull();
    expect(photoOf({ kind: 'VIDEO', attachments: ['https://a/b.mp4'], removed: false })).toBeNull();
    expect(photoOf({ kind: 'DOCUMENT', attachments: ['https://a/b.pdf'], removed: false })).toBeNull();
    expect(photoOf({ kind: 'IMAGE', attachments: [], removed: false })).toBeNull();
  });

  test('captions: a real caption shows; a file name or the "Photo" label does not', () => {
    expect(photoCaption('At the stadium!', 'Photo')).toBe('At the stadium!');
    expect(photoCaption('Photo', 'Photo')).toBe('');
    expect(photoCaption('Picha', 'Picha')).toBe('');
    expect(photoCaption('IMG_2041.jpg', 'Photo')).toBe('');
    expect(photoCaption('Screenshot_20261217-092600.png', 'Photo')).toBe('');
    expect(photoCaption('photo.HEIC', 'Photo')).toBe('');
    expect(photoCaption('  ', 'Photo')).toBe('');
    expect(photoCaption('see notes.pdf here', 'Photo')).toBe('see notes.pdf here');
  });
});
