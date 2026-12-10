import type { Query } from '@tanstack/react-query';
import { shouldPersistQuery } from '../src/core/cache';
import type { ChatMessage } from '../src/features/chats/engine';
import { diffForSave, fromRow, snapshotOf, storable, toRow } from '../src/features/chats/history';

const msg = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  clientId: null,
  authorId: 'u1',
  authorName: null,
  mine: false,
  kind: 'TEXT',
  body: `body ${id}`,
  attachments: [],
  createdAt: `2026-12-10T10:00:0${id.length}.000Z`,
  removed: false,
  replyTo: null,
  state: 'sent',
  ...extra,
});

describe('chat history on the phone', () => {
  it('keeps only messages the server has confirmed', () => {
    expect(storable(msg('m1'))).toBe(true);
    expect(storable(msg('local:abc', { state: 'sending' }))).toBe(false);
    expect(storable(msg('m2', { state: 'failed' }))).toBe(false);
  });

  it('round-trips a message through a row', () => {
    const m = msg('m1', { replyTo: { id: 'm0', body: 'hi', author: 'Asha' } });
    expect(fromRow(toRow(m))).toEqual(m);
    expect(fromRow('not json')).toBeNull();
    expect(fromRow('{"x":1}')).toBeNull();
  });

  it('writes only what changed and removes only what this screen held', () => {
    const a = msg('a');
    const b = msg('b');
    const first = diffForSave(new Map(), [a, b, msg('local:x', { state: 'sending' })]);
    expect(first.upserts.map((r) => r.id)).toEqual(['a', 'b']);
    expect(first.deletes).toEqual([]);

    // Nothing changed: nothing written.
    expect(diffForSave(first.snapshot, [a, b]).upserts).toEqual([]);

    // An edit rewrites that row; a message deleted on the server is removed.
    const edited = { ...a, body: 'edited' };
    const second = diffForSave(first.snapshot, [edited]);
    expect(second.upserts.map((r) => r.id)).toEqual(['a']);
    expect(second.deletes).toEqual(['b']);
  });

  it('snapshots what was read so it is not written again', () => {
    const rows = [msg('a'), msg('b')];
    expect(diffForSave(snapshotOf(rows), rows).upserts).toEqual([]);
  });

  it('keeps chat threads out of the general cache file', () => {
    const q = (queryKey: unknown[]) => ({ queryKey, state: { status: 'success' }, meta: undefined }) as unknown as Query;
    expect(shouldPersistQuery(q(['chats', 'thread', 'direct', 'x']))).toBe(false);
    expect(shouldPersistQuery(q(['chats', 'inbox']))).toBe(true);
  });
});
