import { AppState } from 'react-native';
import { io, type Socket } from 'socket.io-client';
import { API_URL } from './config/env';
import { tokenStore } from './session/tokenStore';

/**
 * The live connection the website uses too (socket.io at /realtime, signed in
 * with the same token). It only announces messages the server has already
 * stored; the screens still read history over the normal API, so a dropped
 * connection loses nothing. After a reconnect each open chat catches up with
 * `afterId` (A5).
 */
type Handler = (payload: any) => void;

let socket: Socket | null = null;
const joined = new Map<string, number>(); // conversationId → how many screens want it

const origin = () => API_URL.replace(/\/api\/?$/, '');

export async function connectRealtime(): Promise<Socket | null> {
  if (socket) return socket;
  const token = await tokenStore.get();
  if (!token) return null;
  socket = io(origin(), {
    path: '/realtime',
    transports: ['websocket'],
    auth: (cb) => void Promise.resolve(tokenStore.get()).then((t) => cb({ token: t ?? '' })),
    reconnectionDelayMax: 10_000,
  });
  // Rooms are per connection: join again after every reconnect.
  socket.on('connect', () => joined.forEach((_n, id) => socket?.emit('conversation:join', id)));
  // Android often drops the connection while the app is in the background
  // without telling it; reconnect as soon as the member comes back.
  AppState.addEventListener('change', (state) => {
    if (state === 'active' && socket && !socket.connected) socket.connect();
  });
  return socket;
}

export function disconnectRealtime() {
  socket?.disconnect();
  socket = null;
  joined.clear();
}

/** Live messages for one conversation while a screen shows it. Returns the stop function. */
export function watchConversation(conversationId: string, onMessage: Handler, onReconnect: () => void): () => void {
  let stopped = false;
  let cleanup = () => {};
  void connectRealtime().then((s) => {
    if (!s || stopped) return;
    joined.set(conversationId, (joined.get(conversationId) ?? 0) + 1);
    if (s.connected) s.emit('conversation:join', conversationId);
    const message = (p: { conversationId: string; message: unknown }) => p?.conversationId === conversationId && onMessage(p.message);
    let first = true;
    const reconnect = () => {
      if (first) return void (first = false);
      onReconnect();
    };
    if (s.connected) first = false;
    s.on('message:new', message);
    s.on('connect', reconnect);
    cleanup = () => {
      s.off('message:new', message);
      s.off('connect', reconnect);
      const left = (joined.get(conversationId) ?? 1) - 1;
      if (left <= 0) {
        joined.delete(conversationId);
        s.emit('conversation:leave', conversationId);
      } else joined.set(conversationId, left);
    };
  });
  return () => {
    stopped = true;
    cleanup();
  };
}

/** Told when any of the member's chats changes, so the inbox refreshes. */
export function watchInbox(onChange: () => void): () => void {
  let stopped = false;
  let cleanup = () => {};
  void connectRealtime().then((s) => {
    if (!s || stopped) return;
    s.on('inbox:changed', onChange);
    s.on('connect', onChange);
    cleanup = () => {
      s.off('inbox:changed', onChange);
      s.off('connect', onChange);
    };
  });
  return () => {
    stopped = true;
    cleanup();
  };
}
