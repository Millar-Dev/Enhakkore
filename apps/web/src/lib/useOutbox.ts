'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api';

/**
 * Messages on their way out of this device.
 *
 * Tapping Send puts the message here at once (so the composer can clear and the
 * bubble can show), then it is posted in order, one after another, with an id
 * this device chose (`clientId`). The server stores each id once, so sending
 * the same message again after a dropped connection never makes a copy.
 *
 * The queue is kept in this browser's storage per conversation: leaving the
 * chat while something is sending and coming back carries on where it was.
 */

export type OutStatus = 'sending' | 'failed';
export interface Outgoing {
  clientId: string;
  body: string;
  kind: string;
  attachments: string[];
  replyToId?: string | null;
  /** Text shown in the reply preview while sending. */
  replyPreview?: string | null;
  createdAt: string;
  status: OutStatus;
  error?: string | null;
  /** Failed because of the connection (not because the server said no): sent again automatically. */
  retryable?: boolean;
}
export interface Sent {
  id: string;
  clientId?: string | null;
}

export function newClientId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `c${Date.now().toString(36)}${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`.slice(0, 40);
}

const storageKey = (key: string) => `enh.outbox.${key}`;
function read(key: string): Outgoing[] {
  try {
    const raw = window.localStorage.getItem(storageKey(key));
    const list = raw ? (JSON.parse(raw) as Outgoing[]) : [];
    return Array.isArray(list) ? list.filter((o) => o && typeof o.clientId === 'string') : [];
  } catch {
    return [];
  }
}
function write(key: string, list: Outgoing[]) {
  try {
    if (list.length) window.localStorage.setItem(storageKey(key), JSON.stringify(list));
    else window.localStorage.removeItem(storageKey(key));
  } catch {
    /* storage full or blocked: the queue still works for this visit */
  }
}

/** A network problem (worth retrying by itself) rather than the server saying no. */
function isNetwork(error: unknown) {
  return !(error instanceof ApiError) || error.status === 0 || error.status >= 500 || error.status === 429;
}

export function useOutbox<T extends Sent>(key: string | null, post: (item: Outgoing) => Promise<T>, onSent: (result: T, item: Outgoing) => void) {
  const [items, setItems] = useState<Outgoing[]>([]);
  const list = useRef<Outgoing[]>([]);
  const running = useRef(false);
  const postRef = useRef(post);
  const sentRef = useRef(onSent);
  postRef.current = post;
  sentRef.current = onSent;

  const commit = useCallback((next: Outgoing[]) => {
    list.current = next;
    setItems(next);
    if (key) write(key, next);
  }, [key]);

  /** Posts waiting messages in order. One request at a time keeps the order people typed. */
  const pump = useCallback(async () => {
    if (running.current || !key) return;
    running.current = true;
    try {
      for (;;) {
        const next = list.current.find((o) => o.status === 'sending');
        if (!next) break;
        try {
          const result = await postRef.current(next);
          commit(list.current.filter((o) => o.clientId !== next.clientId));
          sentRef.current(result, next);
        } catch (error) {
          const message = error instanceof ApiError && !isNetwork(error) ? error.message : 'Not sent. Check your connection and tap to retry.';
          const retryable = isNetwork(error);
          commit(list.current.map((o) => (o.clientId === next.clientId ? { ...o, status: 'failed', error: message, retryable } : o)));
          // A dropped connection fails everything behind it too; keep them in order for one retry.
          if (retryable) {
            commit(list.current.map((o) => (o.status === 'sending' ? { ...o, status: 'failed', error: message, retryable: true } : o)));
            break;
          }
        }
      }
    } finally {
      running.current = false;
    }
  }, [commit, key]);

  // Load what was waiting for this conversation (for example after leaving mid-send) and carry on.
  useEffect(() => {
    if (!key) return;
    // Sends cut off by the connection (or by leaving the page mid-send) go again; the server keeps one copy per id.
    const saved = read(key).map((o) => (o.status === 'sending' || (o.status === 'failed' && o.retryable) ? { ...o, status: 'sending' as const, error: null } : o));
    list.current = saved;
    setItems(saved);
    if (saved.some((o) => o.status === 'sending')) void pump();
  }, [key, pump]);

  // Back online: try the failed network sends again (same ids, so never twice).
  useEffect(() => {
    const again = () => {
      if (!list.current.some((o) => o.status === 'failed' && o.retryable)) return;
      commit(list.current.map((o) => (o.status === 'failed' && o.retryable ? { ...o, status: 'sending', error: null } : o)));
      void pump();
    };
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [commit, pump]);

  const enqueue = useCallback((item: Omit<Outgoing, 'clientId' | 'createdAt' | 'status'>) => {
    const out: Outgoing = { ...item, clientId: newClientId(), createdAt: new Date().toISOString(), status: 'sending' };
    commit([...list.current, out]);
    void pump();
    return out;
  }, [commit, pump]);

  const retry = useCallback((clientId: string) => {
    commit(list.current.map((o) => (o.clientId === clientId ? { ...o, status: 'sending', error: null } : o)));
    void pump();
  }, [commit, pump]);

  const discard = useCallback((clientId: string) => {
    commit(list.current.filter((o) => o.clientId !== clientId));
  }, [commit]);

  /** The server has it (seen through the live channel or a reload): stop showing the local copy. */
  const settle = useCallback((clientIds: (string | null | undefined)[]) => {
    const ids = new Set(clientIds.filter(Boolean));
    if (!ids.size || !list.current.some((o) => ids.has(o.clientId) && o.status === 'failed')) return;
    commit(list.current.filter((o) => !(ids.has(o.clientId) && o.status === 'failed')));
  }, [commit]);

  return { items, enqueue, retry, discard, settle };
}
