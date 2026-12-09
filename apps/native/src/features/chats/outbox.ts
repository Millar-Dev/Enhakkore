import { getStore } from '@/core/storage/store';
import type { Outgoing } from './engine';

/**
 * Messages written on this phone and not yet confirmed by the server. Kept in
 * the phone's encrypted store, so a message typed with no signal is still
 * there after the app closes, and is sent when the connection returns. Each
 * keeps its clientId for life: sending it again can never make a second copy.
 * Removed on sign-out with the rest of the member's data.
 */
const KEY = 'enh.chats.outbox';
const listeners = new Set<() => void>();

function read(): Outgoing[] {
  try {
    const raw = getStore().getString(KEY);
    const parsed = raw ? (JSON.parse(raw) as Outgoing[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function write(items: Outgoing[]) {
  try {
    if (items.length) getStore().set(KEY, JSON.stringify(items));
    else getStore().remove(KEY);
  } catch {
    // Storage unavailable: the message still shows and is sent while the app is open.
  }
  listeners.forEach((listener) => listener());
}

export const outbox = {
  all: read,
  forThread: (thread: string) => read().filter((item) => item.thread === thread),
  add(item: Outgoing) {
    write([...read().filter((x) => x.clientId !== item.clientId), item]);
  },
  remove(clientId: string) {
    write(read().filter((x) => x.clientId !== clientId));
  },
  setFailed(clientId: string, failed: boolean) {
    write(read().map((x) => (x.clientId === clientId ? { ...x, failed } : x)));
  },
  clear() {
    write([]);
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
