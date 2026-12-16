import { mayPrivatelyInteract } from '../services/ageSafety';
import type { Server as HttpServer } from 'node:http';
import { Server as SocketServer } from 'socket.io';
import jwt from 'jsonwebtoken';
import type { MessageDto } from '@enhakkore/shared';
import { env } from '../env';
import { prisma } from '../lib/prisma';
import { isTokenStale } from '../middleware/auth';
import { scheduler } from '../services/quietScheduler';

let io: SocketServer | null = null;

/**
 * Realtime layer for trip group chat.
 *
 * Sockets carry the same bearer token as the REST API and are authorised the
 * same way: a client can only join a room for a conversation it is already a
 * member of. The REST endpoint remains the source of truth — sockets only push
 * messages that were already persisted, so a dropped connection loses nothing.
 */
export function attachRealtime(server: HttpServer) {
  io = new SocketServer(server, {
    cors: { origin: env.corsOrigins, credentials: true },
    path: '/realtime',
  });

  // Live scores: public (no sign-in). Clients watch rooms such as "live:football",
  // "match:football:123" or "local:arusha-cup"; the server pushes changes.
  io.of('/sports').on('connection', (socket) => {
    socket.on('watch', (name: unknown) => {
      if (typeof name === 'string' && /^(live:[a-z-]+|match:[a-z-]+:\d{1,12}|local:[a-z0-9-]{1,120})$/.test(name) && socket.rooms.size < 12) socket.join(name);
    });
    socket.on('unwatch', (name: unknown) => {
      if (typeof name === 'string') socket.leave(name);
    });
  });

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    if (!token) return next(new Error('unauthorized'));

    try {
      const payload = jwt.verify(token, env.jwtSecret) as { sub: string; iat?: number };
      const user = await prisma.user.findUnique({
        where: { id: payload.sub },
        select: { id: true, status: true, role: true, passwordChangedAt: true },
      });
      if (!user || user.status !== 'ACTIVE') return next(new Error('unauthorized'));
      // Same rule as the REST API: a session from before the last password
      // change cannot open a realtime connection either.
      if (isTokenStale(payload.iat, user.passwordChangedAt)) return next(new Error('unauthorized'));
      socket.data.userId = user.id;
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    // Realtime use counts as activity, like a request (see quietScheduler).
    scheduler.noteActivity();
    socket.onAny(() => scheduler.noteActivity());
    const userId = socket.data.userId as string;
    // A personal room, so inboxes and unread badges update on every signed-in device.
    socket.join(userRoom(userId));
    // Private (DIRECT) rooms this socket joined → the other member, re-checked on every typing signal.
    const directPeer = new Map<string, string>();

    socket.on('conversation:join', async (conversationId: string) => {
      const membership = await prisma.conversationMember.findUnique({
        where: { conversationId_userId: { conversationId, userId } },
      });
      // Left or removed: they keep their read-only history, but not the live channel.
      if (!membership || membership.leftAt) {
        socket.emit('conversation:error', { conversationId, message: 'You are not in this group any more.' });
        return;
      }
      // Age safety: a private chat between different age categories stays readable but is not
      // live for interaction (no typing signal), matching the API, which refuses new messages.
      const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { kind: true, members: { select: { userId: true } } } });
      if (conversation?.kind === 'DIRECT') {
        const otherId = conversation.members.find((m) => m.userId !== userId)?.userId;
        if (otherId) directPeer.set(room(conversationId), otherId);
      }
      socket.join(room(conversationId));
      socket.emit('conversation:joined', { conversationId });
    });

    socket.on('conversation:leave', (conversationId: string) => {
      socket.leave(room(conversationId));
    });

    socket.on('conversation:typing', async (conversationId: string) => {
      if (!socket.rooms.has(room(conversationId))) return;
      // Checked each time (not cached), so a corrected date of birth takes effect at once.
      const peer = directPeer.get(room(conversationId));
      if (peer && !(await mayPrivatelyInteract(userId, peer))) return;
      socket.to(room(conversationId)).emit('conversation:typing', { conversationId, userId });
    });
  });

  return io;
}

/** Pushes an already-persisted message to everyone in the group. */
export function broadcastMessage(conversationId: string, message: MessageDto) {
  io?.to(room(conversationId)).emit('message:new', { conversationId, message });
  // Group messages carry author.id; private messages carry authorId.
  void notifyInboxes(conversationId, message.author?.id ?? (message as { authorId?: string }).authorId ?? null);
}

/**
 * Tells every member's devices that this chat changed, so their inbox preview,
 * unread count and nav badge refresh without a reload. The author's own other
 * devices hear it too (their preview changes) but carry no unread count.
 */
export async function notifyInboxes(conversationId: string, authorId: string | null) {
  if (!io) return;
  try {
    const members = await prisma.conversationMember.findMany({ where: { conversationId, leftAt: null }, select: { userId: true } });
    for (const { userId } of members) io.to(userRoom(userId)).emit('inbox:changed', { conversationId, mine: userId === authorId });
  } catch (error) {
    console.error('[realtime] inbox notify failed', error);
  }
}

function userRoom(userId: string): string {
  return `user:${userId}`;
}

/** Takes someone off a chat's live channel at once (they left or were removed). */
export async function removeFromConversation(conversationId: string, userId: string) {
  if (!io) return;
  const sockets = await io.in(room(conversationId)).fetchSockets();
  for (const socket of sockets) if (socket.data.userId === userId) socket.leave(room(conversationId));
}

function room(conversationId: string): string {
  return `conversation:${conversationId}`;
}

/** Rooms someone is watching on the live-scores channel. */
export function watchedSportsRooms(): string[] {
  if (!io) return [];
  return [...io.of('/sports').adapter.rooms.entries()].filter(([name, members]) => !members.has(name) && members.size > 0).map(([name]) => name);
}

export function emitSports(roomName: string, event: string, payload: unknown) {
  io?.of('/sports').to(roomName).emit(event, payload);
}

/** Sends an event to every signed-in device of one member (their personal room). Carries no location. */
export function emitToUser(userId: string, event: string, payload: unknown) {
  io?.to(userRoom(userId)).emit(event, payload);
}
