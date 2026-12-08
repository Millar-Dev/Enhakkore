'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';

/**
 * "Typing…" for a chat, over the chat's existing live connection. The server
 * only relays it to people in the same conversation; nothing is stored.
 * Returns who is typing (user ids, freshest first) and a function to call as
 * you type (sent at most every 2.5 s).
 */
export function useTyping(socket: Socket | null, conversationId: string | null, meId: string | undefined) {
  const [typing, setTyping] = useState<Record<string, number>>({});
  const lastSent = useRef(0);
  useEffect(() => {
    if (!socket || !conversationId) return;
    const on = (p: { conversationId: string; userId: string }) => {
      if (p.conversationId !== conversationId || p.userId === meId) return;
      setTyping((t) => ({ ...t, [p.userId]: Date.now() }));
    };
    // A new message from them ends their "typing…".
    const done = (p: { conversationId: string; message?: { authorId?: string; author?: { id?: string } } }) => {
      const who = p.message?.authorId ?? p.message?.author?.id;
      if (p.conversationId === conversationId && who) setTyping((t) => { const n = { ...t }; delete n[who]; return n; });
    };
    socket.on('conversation:typing', on);
    socket.on('message:new', done);
    const timer = window.setInterval(() => setTyping((t) => { const now = Date.now(); const n = Object.fromEntries(Object.entries(t).filter(([, at]) => now - at < 4000)); return Object.keys(n).length === Object.keys(t).length ? t : n; }), 1000);
    return () => { socket.off('conversation:typing', on); socket.off('message:new', done); window.clearInterval(timer); };
  }, [socket, conversationId, meId]);
  const ping = useCallback(() => {
    if (!socket?.connected || !conversationId) return;
    const now = Date.now();
    if (now - lastSent.current < 2500) return;
    lastSent.current = now;
    socket.emit('conversation:typing', conversationId);
  }, [socket, conversationId]);
  return { typingIds: Object.keys(typing), ping };
}
