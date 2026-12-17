import type { DirectThread, GroupDetails } from '@enhakkore/api-client';
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { api } from '@/core/api';
import { useOnline } from '@/core/net/useOnline';
import { watchConversation } from '@/core/realtime';
import { useSession } from '@/core/session/SessionProvider';
import { loadOlderLocal, loadThread, saveThread } from '@/core/storage/chatDb';
import {
  type ChatMessage,
  fromDirect,
  fromGroup,
  makeClientId,
  mergeMessages,
  newestStored,
  oldestStored,
  pendingBubble,
  reconcileLatest,
  retryable,
} from './engine';
import { outbox } from './outbox';

export type ThreadKind = 'direct' | 'group';

interface Stored {
  messages: ChatMessage[];
  /** Older messages exist on the server that are not on the phone yet. */
  hasMore: boolean;
  /** Older messages are kept on the phone but not loaded into this screen yet. */
  localMore?: boolean;
}

const MAX_CATCH_UP_PAGES = 20;

export const threadKey = (kind: ThreadKind, id: string) => ['chats', 'thread', kind, id] as const;
export const infoKey = (kind: ThreadKind, id: string) => ['chats', 'info', kind, id] as const;

/** One page of history in the app's own message shape. */
async function fetchPage(kind: ThreadKind, id: string, meId: string | null, cursor: { beforeId?: string; afterId?: string }) {
  if (kind === 'direct') {
    const thread = await api.chats.directThread(id, cursor);
    return { items: thread.items.map((m) => fromDirect(m, meId)), hasMore: thread.hasMore, info: thread as DirectThread | GroupDetails };
  }
  const page = await api.chats.groupHistory(id, cursor);
  return { items: page.items.map((m) => fromGroup(m, meId)), hasMore: page.hasMore, info: null };
}

/**
 * Everything one chat screen needs: the messages (kept on the phone, so the
 * chat opens instantly and offline), older pages, catch-up after a gap, live
 * messages, and sending that survives no signal.
 */
export function useThread(kind: ThreadKind, id: string) {
  const qc = useQueryClient();
  const { user } = useSession();
  const meId = user?.id ?? null;
  const online = useOnline();
  const key = threadKey(kind, id);
  const thread = `${kind}:${id}`;

  /**
   * The chat as kept on the phone (encrypted SQLite), read once when the screen
   * opens. Anything that arrived meanwhile (a live message) is merged in.
   */
  const readStored = useCallback(async (): Promise<Stored> => {
    const inMemory = qc.getQueryData<Stored>(key);
    if (inMemory) return inMemory;
    const local = await loadThread(thread);
    const now = qc.getQueryData<Stored>(key);
    if (!local) return now ?? { messages: [], hasMore: true };
    return now ? { messages: mergeMessages(local.messages, now.messages), hasMore: local.hasMore, localMore: local.localMore } : local;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qc, thread]);
  const stored = useQuery<Stored>({ queryKey: key, queryFn: readStored, staleTime: Infinity, gcTime: Infinity });
  /** Waits for the phone's copy before syncing, so a sync never races the read. */
  const ready = useCallback(() => qc.ensureQueryData<Stored>({ queryKey: key, queryFn: readStored }), [qc, readStored]); // eslint-disable-line react-hooks/exhaustive-deps
  const info = useQuery({
    queryKey: infoKey(kind, id),
    queryFn: async (): Promise<DirectThread | GroupDetails> => (kind === 'direct' ? api.chats.directThread(id, { limit: 1 }) : api.chats.group(id)),
  });

  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const busy = useRef(false);

  const update = useCallback((fn: (s: Stored) => Stored) => {
    qc.setQueryData<Stored>(key, (s) => fn(s ?? { messages: [], hasMore: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qc, kind, id]);

  /** The newest page again: shows what changed and removes what was deleted. */
  const refreshLatest = useCallback(async () => {
    const page = await fetchPage(kind, id, meId, {});
    update((s) => ({
      messages: reconcileLatest(s.messages, page.items, !page.hasMore),
      // Keep "older exists" from earlier loads if the phone already holds older messages.
      hasMore: s.messages.length > page.items.length ? s.hasMore : page.hasMore,
    }));
    if (page.info) qc.setQueryData(infoKey(kind, id), page.info);
  }, [kind, id, meId, update, qc]);

  /** Everything after the newest message on the phone, page by page: no gaps (A5). */
  const catchUp = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      await ready();
      const current = qc.getQueryData<Stored>(key);
      let after = current ? newestStored(current.messages) : null;
      if (!after) await refreshLatest();
      else {
        for (let i = 0; i < MAX_CATCH_UP_PAGES && after; i++) {
          const page = await fetchPage(kind, id, meId, { afterId: after.id });
          update((s) => ({ ...s, messages: mergeMessages(s.messages, page.items) }));
          if (!page.hasMore) break;
          after = page.items.length ? page.items[page.items.length - 1]! : null;
        }
        // Edits and deletions in the recent stretch.
        await refreshLatest();
      }
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      busy.current = false;
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, id, meId, refreshLatest, update, qc, ready]);

  const loadOlder = useCallback(async () => {
    const current = qc.getQueryData<Stored>(key);
    const oldest = current ? oldestStored(current.messages) : null;
    if (!oldest || !(current?.hasMore || current?.localMore) || loadingOlder) return;
    setLoadingOlder(true);
    try {
      // Older messages already on the phone come first: instant and offline.
      if (current.localMore) {
        const local = await loadOlderLocal(thread, oldest);
        update((s) => ({ ...s, messages: mergeMessages(s.messages, local.messages), localMore: local.more }));
        if (local.messages.length > 0) return;
      }
      if (!current.hasMore) return;
      const page = await fetchPage(kind, id, meId, { beforeId: oldest.id });
      update((s) => ({ messages: mergeMessages(s.messages, page.items), hasMore: page.hasMore }));
    } catch (e) {
      setError(e);
    } finally {
      setLoadingOlder(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, id, meId, update, loadingOlder, qc, thread]);

  /* ----------------------------- sending ----------------------------- */

  const pending = useSyncExternalStore(outbox.subscribe, () => outboxSnapshot(thread));
  const sending = useRef(false);

  const flush = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      // One at a time, oldest first, so they arrive in the order written.
      for (const item of outbox.forThread(thread)) {
        if (item.failed) continue;
        try {
          const input = { body: item.body, clientId: item.clientId, ...(item.kind === 'IMAGE' && item.attachments?.length ? { kind: 'IMAGE' as const, attachments: item.attachments } : {}) };
          const saved = kind === 'direct' ? fromDirect(await api.chats.sendDirect(id, input), meId) : fromGroup(await api.chats.sendGroup(id, input), meId);
          update((s) => ({ ...s, messages: mergeMessages(s.messages, [saved]) }));
          outbox.remove(item.clientId);
        } catch (e) {
          if (retryable(e)) break; // No signal or a hiccup: stays queued, sent when back.
          outbox.setFailed(item.clientId, true); // Refused: shown as failed with the reason.
          setError(e);
        }
      }
    } finally {
      sending.current = false;
    }
  }, [thread, kind, id, meId, update]);

  const send = useCallback(
    (body: string) => {
      const text = body.trim();
      if (!text) return;
      outbox.add({ thread, clientId: makeClientId(Crypto.getRandomBytes), body: text.slice(0, 2000), createdAt: new Date().toISOString(), failed: false });
      void flush();
    },
    [thread, flush],
  );

  /** A photo already uploaded (CHAT_MEDIA): queued like a message, so it survives no signal too. */
  const sendPhoto = useCallback(
    (url: string, caption: string) => {
      outbox.add({ thread, clientId: makeClientId(Crypto.getRandomBytes), body: caption.trim().slice(0, 2000), kind: 'IMAGE', attachments: [url], createdAt: new Date().toISOString(), failed: false });
      void flush();
    },
    [thread, flush],
  );

  const retry = useCallback(
    (clientId: string) => {
      outbox.setFailed(clientId, false);
      void flush();
    },
    [flush],
  );

  const discard = useCallback((clientId: string) => outbox.remove(clientId), []);

  /* ------------------------ staying up to date ------------------------ */

  useEffect(() => {
    void catchUp().then(flush);
    const stop = watchConversation(
      id,
      (raw) => {
        const message = kind === 'direct' ? fromDirect(raw, meId) : fromGroup(raw, meId);
        update((s) => ({ ...s, messages: mergeMessages(s.messages, [message]) }));
      },
      () => void catchUp().then(flush),
    );
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void catchUp().then(flush);
    });
    return () => {
      stop();
      appState.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, id]);

  /* ---------------------- keeping it on the phone ---------------------- */

  // Changes are written shortly after they happen (one row per new or changed
  // message), and straight away when the chat is closed.
  const latest = useRef<Stored | undefined>(undefined);
  useEffect(() => {
    const data = stored.data;
    if (!data) return;
    latest.current = data;
    const timer = setTimeout(() => void saveThread(thread, data.messages, data.hasMore), 400);
    return () => clearTimeout(timer);
  }, [stored.data, thread]);
  useEffect(
    () => () => {
      const data = latest.current;
      if (data) void saveThread(thread, data.messages, data.hasMore);
    },
    [thread],
  );

  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) void catchUp().then(flush);
    wasOnline.current = online;
  }, [online, catchUp, flush]);

  const messages = useMemo(() => {
    const list = stored.data?.messages ?? [];
    if (!meId || pending.length === 0) return list;
    // Bubbles not yet confirmed always show after the stored ones.
    const confirmed = new Set(list.map((m) => m.clientId).filter(Boolean));
    return [...list, ...pending.filter((p) => !confirmed.has(p.clientId)).map((p) => pendingBubble(p, meId))];
  }, [stored.data, pending, meId]);

  return {
    messages,
    info: info.data ?? null,
    infoError: info.error,
    hasMore: (stored.data?.hasMore || stored.data?.localMore) ?? true,
    loading: loading && (stored.data?.messages.length ?? 0) === 0,
    refreshing: loading,
    loadingOlder,
    error,
    refresh: catchUp,
    loadOlder,
    send,
    sendPhoto,
    retry,
    discard,
  };
}

/* useSyncExternalStore needs the same array while nothing changed. */
const snapshots = new Map<string, { raw: string; items: ReturnType<typeof outbox.forThread> }>();
function outboxSnapshot(thread: string) {
  const items = outbox.forThread(thread);
  const raw = JSON.stringify(items);
  const last = snapshots.get(thread);
  if (last && last.raw === raw) return last.items;
  snapshots.set(thread, { raw, items });
  return items;
}

/**
 * Loads the newest page of a chat in the background (from the inbox), so
 * tapping it opens with messages already there, as on WhatsApp. Chats already
 * on the phone are left alone; the chat screen catches those up itself.
 */
export async function prefetchThread(qc: QueryClient, kind: ThreadKind, id: string, meId: string | null): Promise<void> {
  const key = threadKey(kind, id);
  if (qc.getQueryData<Stored>(key)) return;
  const thread = `${kind}:${id}`;
  const local = await loadThread(thread);
  if (local && local.messages.length) return;
  const page = await fetchPage(kind, id, meId, {});
  // The chat may have been opened meanwhile: never overwrite what it holds.
  if (qc.getQueryData<Stored>(key)) return;
  const stored: Stored = { messages: page.items, hasMore: page.hasMore };
  qc.setQueryData<Stored>(key, stored);
  if (page.info && !qc.getQueryData(infoKey(kind, id))) qc.setQueryData(infoKey(kind, id), page.info);
  await saveThread(thread, page.items, page.hasMore);
}
