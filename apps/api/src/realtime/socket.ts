import type { Server as HttpServer } from 'node:http';
import { Server as SocketServer, type Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import type { MessageDto } from '@enhakkore/shared';
import { env } from '../env';
import { prisma } from '../lib/prisma';
import { resolveUser, type AuthUser } from '../middleware/auth';
import { TEAM_ROLES, type ViewerGroup, type WithTeamRoles, ageGroup, appearsTo, inAgeCategoryCooldown, isTeamAccount, mayPrivatelyInteract } from '../services/ageSafety';
import { blockedEither, blockedSet } from '../services/social';
import { idSchema, logRealtimeError, onEvent, sportsRoomSchema, unwatchSchema } from './guard';
import { scheduler } from '../services/quietScheduler';

let io: SocketServer | null = null;

/** How often an open connection re-checks its session (revoked, expired, suspended, password changed). */
const SESSION_RECHECK_MS = 10 * 60_000;
/** Largest single message a client may send. Socket payloads here are ids and room names. */
const MAX_CLIENT_MESSAGE_BYTES = 16 * 1024;

/** Open connections one member may hold at once on this server (phones, tabs, laptops). */
export const MAX_SOCKETS_PER_USER = 20;

/** Per-socket session re-check, keyed by socket id. Kept off socket.data so the token never leaves this process. */
const sessionChecks = new Map<string, () => Promise<void>>();
/** Per-socket live viewer (permissions as of now), keyed by socket id, for the access checks on conversation:join. */
const liveViewers = new Map<string, () => Promise<AuthUser | null>>();

/**
 * Realtime layer for trip group chat.
 *
 * Sockets carry the same bearer token as the REST API and are authorised the
 * same way (resolveUser: the session row must exist, not be revoked or expired,
 * the account must be active and the password unchanged since the token was
 * issued). A client can only join a room for a conversation it is a member of
 * and was not banned from, and only while it still has its place in what the
 * chat belongs to (community or group membership, booking, registration,
 * guest list...), checked with the same rules as the REST chat routes. The REST endpoint remains the source of truth —
 * sockets only push messages that were already persisted, so a dropped
 * connection loses nothing.
 *
 * Every client event is validated, rate-limited and error-proofed by onEvent()
 * (see ./guard), so a malformed payload can never crash the process.
 */
export function attachRealtime(server: HttpServer) {
  io = new SocketServer(server, {
    cors: { origin: env.corsOrigins, credentials: true },
    path: '/realtime',
    maxHttpBufferSize: MAX_CLIENT_MESSAGE_BYTES,
  });

  // Live scores: public (no sign-in). Clients watch rooms such as "live:football",
  // "match:football:123" or "local:arusha-cup"; the server pushes changes.
  io.of('/sports').on('connection', (socket) => {
    onEvent(socket, 'watch', sportsRoomSchema, (name) => {
      if (socket.rooms.size < 12) socket.join(name);
    });
    onEvent(socket, 'unwatch', unwatchSchema, (name) => {
      if (name !== socket.id) socket.leave(name);
    });
  });

  io.use((socket, next) => {
    authenticate(socket).then(
      (refusal) => next(refusal ? new Error(refusal) : undefined),
      (error) => {
        logRealtimeError('handshake', error);
        next(new Error('unauthorized'));
      },
    );
  });

  io.on('connection', (socket) => {
    // Realtime use counts as activity, like a request (see quietScheduler).
    scheduler.noteActivity();
    socket.onAny(() => scheduler.noteActivity());
    try {
      onConnection(socket);
    } catch (error) {
      logRealtimeError('connection', error);
      socket.disconnect(true);
    }
  });

  return io;
}

/** The same checks as the REST API's bearer-token middleware. Returns why the handshake is refused, or null. */
async function authenticate(socket: Socket): Promise<string | null> {
  const token: unknown = socket.handshake.auth?.token;
  if (typeof token !== 'string' || token.length === 0 || token.length > 4096) return 'unauthorized';
  const user = await resolveUser(token);
  if (!user || user.status !== 'ACTIVE') return 'unauthorized';
  // A modest cap per member, so one account cannot hold an unbounded number of connections.
  if (localSocketsOf((s) => s.data.userId === user.id).length >= MAX_SOCKETS_PER_USER) return 'too_many_connections';
  socket.data.userId = user.id;
  socket.data.sid = user.sessionId;
  const exp = (jwt.decode(token) as { exp?: number } | null)?.exp;
  socket.data.tokenExpiresAt = typeof exp === 'number' ? exp * 1000 : null;
  // The token is kept in the re-check closure, never in socket.data.
  armSessionCheck(socket, token);
  return null;
}

/** Re-checks the session now and then (and at token expiry), and on demand via revalidateUserSockets(). */
function armSessionCheck(socket: Socket, token: string) {
  let timer: NodeJS.Timeout | null = null;
  const check = async () => {
    if (socket.disconnected) return;
    try {
      const user = await resolveUser(token);
      if (!user || user.status !== 'ACTIVE' || user.sessionId !== socket.data.sid) socket.disconnect(true);
    } catch (error) {
      logRealtimeError('session-check', error);
    }
  };
  const schedule = () => {
    const expiresAt = socket.data.tokenExpiresAt as number | null;
    const untilExpiry = expiresAt ? Math.max(0, expiresAt - Date.now()) + 1000 : SESSION_RECHECK_MS;
    timer = setTimeout(() => {
      void check().then(() => {
        if (!socket.disconnected) schedule();
      });
    }, Math.min(SESSION_RECHECK_MS, untilExpiry));
    timer.unref();
  };
  sessionChecks.set(socket.id, check);
  liveViewers.set(socket.id, () => resolveUser(token));
  schedule();
  socket.on('disconnect', () => {
    if (timer) clearTimeout(timer);
    sessionChecks.delete(socket.id);
    liveViewers.delete(socket.id);
  });
}

function onConnection(socket: Socket) {
  const userId = socket.data.userId as string;
  // A personal room, so inboxes and unread badges update on every signed-in device.
  socket.join(userRoom(userId));
  // Private (DIRECT) rooms this socket joined → the other member, re-checked on every typing signal.
  const directPeer = new Map<string, string>();

  onEvent(socket, 'conversation:join', idSchema, async (conversationId, ack) => {
    const refuse = () => {
      socket.leave(room(conversationId));
      directPeer.delete(room(conversationId));
      socket.emit('conversation:error', { conversationId, message: 'You are not in this group any more.' });
      ack?.({ ok: false, error: 'not_member' });
    };
    const membership = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
      select: { leftAt: true, bannedAt: true },
    });
    // Left, removed or banned from this chat: they keep (at most) their read-only history, but not the live channel.
    if (!membership || membership.leftAt || membership.bannedAt) return refuse();
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { kind: true, tripDateId: true, subjectType: true, subjectId: true, members: { select: { userId: true } } },
    });
    if (!conversation) {
      ack?.({ ok: false, error: 'not_found' });
      return;
    }
    // Defence in depth: the chat row alone is not enough. Declined, removed or cancelled people whose
    // chat row was missed by some path still do not get the live channel.
    if (!(await stillHasPlace(socket, conversationId, conversation))) return refuse();
    // Age safety: a private chat between different age categories stays readable but is not
    // live for interaction (no typing signal), matching the API, which refuses new messages.
    if (conversation.kind === 'DIRECT') {
      const otherId = conversation.members.find((m) => m.userId !== userId)?.userId;
      if (otherId) directPeer.set(room(conversationId), otherId);
    }
    // A Match Finder chat is a private 1:1 chat too: its typing signal re-checks the age rule (and blocks) live.
    if (conversation.subjectType === 'GAME_MATCH' && conversation.subjectId) {
      const match = await prisma.gameMatch.findUnique({ where: { id: conversation.subjectId }, select: { kind: true, homeUserId: true, awayUserId: true } });
      const otherId = match?.kind === 'PLAYER' ? (match.homeUserId === userId ? match.awayUserId : match.homeUserId) : null;
      if (otherId) directPeer.set(room(conversationId), otherId);
    }
    if (socket.disconnected) return;
    socket.join(room(conversationId));
    socket.emit('conversation:joined', { conversationId });
    ack?.({ ok: true });
  });

  onEvent(socket, 'conversation:leave', idSchema, (conversationId) => {
    socket.leave(room(conversationId));
    directPeer.delete(room(conversationId));
  });

  onEvent(socket, 'conversation:typing', idSchema, async (conversationId, ack) => {
    const name = room(conversationId);
    if (!socket.rooms.has(name)) {
      ack?.({ ok: false, error: 'not_joined' });
      return;
    }
    // Checked each time (not cached): removed, banned or silenced members send no typing signal.
    const membership = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
      select: { leftAt: true, bannedAt: true, silencedUntil: true },
    });
    if (!membership || membership.leftAt || membership.bannedAt) {
      socket.leave(name);
      ack?.({ ok: false, error: 'not_member' });
      return;
    }
    if (membership.silencedUntil && membership.silencedUntil.getTime() > Date.now()) {
      ack?.({ ok: false, error: 'silenced' });
      return;
    }
    const peer = directPeer.get(name);
    const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { kind: true, tripDateId: true, subjectType: true, subjectId: true } });
    // Match Finder, guild match and gaming invitation chats: the typist's own place is re-checked live
    // (age rule, roster, match still open, staff permission), and only people who still have access hear it.
    const checked = !!conversation && isLiveChecked(conversation.subjectType);
    if (checked && !peer && !(await stillHasPlace(socket, conversationId, conversation!))) {
      socket.leave(name);
      ack?.({ ok: false, error: 'not_member' });
      return;
    }
    const relay = async (except: string[]) => {
      const payload = { conversationId, userId };
      if (conversation?.tripDateId) {
        // Trip groups: the typist's id goes only to viewers who may see them by name (age rule, hidden
        // profiles: routes/conversations tripShows); everyone else hears that "a member" is typing.
        const others = (await io!.in(name).fetchSockets()).filter((other) => other.id !== socket.id && !except.includes(userRoom(other.data.userId as string)));
        const resolved = await Promise.all(others.map(async (other) => (await liveViewers.get(other.id)?.().catch(() => null)) ?? null));
        const { tripNamedViewers } = await import('../routes/conversations');
        const named = await tripNamedViewers(conversationId, userId, resolved.filter((v): v is AuthUser => !!v));
        others.forEach((other, index) => {
          const viewer = resolved[index];
          other.emit('conversation:typing', viewer && named.has(viewer.id) ? payload : { conversationId, userId: '', anonymous: true });
        });
        return;
      }
      if (!checked) {
        (except.length ? socket.to(name).except(except) : socket.to(name)).emit('conversation:typing', payload);
        return;
      }
      for (const other of await roomSocketsWithAccess(conversationId)) {
        if (other.id !== socket.id && !except.includes(userRoom(other.data.userId as string))) other.emit('conversation:typing', payload);
      }
    };
    if (peer) {
      // A corrected date of birth or a new block takes effect at once.
      if (!(await mayPrivatelyInteract(userId, peer))) {
        ack?.({ ok: false, error: 'not_allowed' });
        return;
      }
      // The match may have been closed, or the seat lost, since this socket joined.
      if (checked && !(await stillHasPlace(socket, conversationId, conversation!))) {
        socket.leave(name);
        ack?.({ ok: false, error: 'not_member' });
        return;
      }
      // A block is not revealed to the typist: the signal is simply not relayed.
      if (!(await blockedEither(userId, peer))) await relay([]);
      ack?.({ ok: true });
      return;
    }
    // Community chats: a member the community's admins muted cannot post, so sends no typing signal either.
    if (conversation?.subjectType === 'COMMUNITY' && conversation.subjectId) {
      const member = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: conversation.subjectId, userId } }, select: { mutedUntil: true } });
      if (member?.mutedUntil && member.mutedUntil.getTime() > Date.now()) {
        ack?.({ ok: false, error: 'silenced' });
        return;
      }
    }
    // Group chats: people who blocked the typist (or whom the typist blocked) do not see it.
    const blocked = [...(await blockedSet(userId))].map(userRoom);
    await relay(blocked);
    ack?.({ ok: true });
  });
}

/**
 * Whether the member still has their place in what a chat belongs to, by the same rules as the REST
 * chat routes (routes/groupChats for events, activities, communities, gaming and gatherings;
 * routes/conversations for trip groups, plus a booking that still holds a seat). Private (DIRECT)
 * chats have nothing behind them: the participant row is the place. Chats with no subject at all
 * (older or system chats) are decided by the chat row, already checked by the caller.
 */
async function stillHasPlace(socket: { id: string }, conversationId: string, conversation: { kind: string; tripDateId: string | null; subjectType: string | null; subjectId: string | null }): Promise<boolean> {
  if (conversation.kind === 'DIRECT') return true;
  if (!conversation.tripDateId && !(conversation.subjectType && conversation.subjectId)) return true;
  const viewer = await liveViewers.get(socket.id)?.();
  if (!viewer || viewer.status !== 'ACTIVE') return false;
  if (conversation.tripDateId) {
    // Loaded when first needed: the route modules import this one.
    const { mayUseTripChatLive } = await import('../routes/conversations');
    return mayUseTripChatLive(conversationId, viewer);
  }
  const { maySeeSubjectChat } = await import('../routes/groupChats');
  const allowed = await maySeeSubjectChat(conversation.subjectType!, conversation.subjectId!, viewer);
  return allowed ?? true;
}

/* ---------------------------- Session enforcement ---------------------------- */

/** Every open socket of one member on this server. Safe before attachRealtime() (returns none). */
function localSocketsOf(predicate: (socket: Socket) => boolean): Socket[] {
  if (!io) return [];
  return [...io.of('/').sockets.values()].filter(predicate);
}

/**
 * Closes every live connection of a member at once: suspension, account deletion,
 * sign-out everywhere. Never throws; a no-op when realtime is not running.
 */
export async function disconnectUser(userId: string): Promise<void> {
  try {
    if (!io || !userId) return;
    for (const socket of localSocketsOf((s) => s.data.userId === userId)) socket.disconnect(true);
    io.in(userRoom(userId)).disconnectSockets(true);
  } catch (error) {
    logRealtimeError('disconnectUser', error);
  }
}

/** Closes the live connections opened with one session (sign-out on one device, a revoked session). Never throws. */
export async function disconnectSession(sessionId: string): Promise<void> {
  try {
    if (!io || !sessionId) return;
    for (const socket of localSocketsOf((s) => s.data.sid === sessionId)) socket.disconnect(true);
  } catch (error) {
    logRealtimeError('disconnectSession', error);
  }
}

/**
 * Re-runs the REST session checks for every open socket of a member and closes
 * the ones that no longer pass — e.g. after "sign out other devices" (the current
 * device stays connected) or a password change. Never throws.
 */
export async function revalidateUserSockets(userId: string): Promise<void> {
  try {
    if (!io || !userId) return;
    const checks = localSocketsOf((s) => s.data.userId === userId)
      .map((s) => sessionChecks.get(s.id))
      .filter((check): check is () => Promise<void> => !!check);
    await Promise.all(checks.map((check) => check()));
  } catch (error) {
    logRealtimeError('revalidateUserSockets', error);
  }
}

/** Pushes an already-persisted message to everyone in the group. */
/**
 * Age safety for live group-chat copies: viewers who may not see the author by name (another
 * category, or inside their pause) get `anonymous` as the author instead, with no id or username.
 * The author, the team (STAFF / ADMIN accounts) and `seesAllIds` (the organiser of an approved
 * mixed-age space) get the full copy.
 */
export interface AuthorRedaction {
  author: { id: string; dateOfBirth?: Date | null };
  seesAllIds: string[];
  anonymous: Record<string, unknown>;
  /**
   * The author of the message being replied to, when there is one: its name in `replyTo.author` is checked
   * per viewer on its own (a viewer may see the author but not whom they reply to). Without it, the reply
   * preview is redacted together with the author.
   */
  replyAuthor?: { id: string; dateOfBirth?: Date | null } | null;
  /**
   * When set, the author is named only to themselves, `seesAllIds` and viewers (as of now, with their
   * current permissions) for whom this returns true: the age rule alone is not enough. Used for hidden
   * profiles and safety notices in trip groups.
   */
  restrictedTo?: (viewer: AuthUser) => boolean;
}

/** What redaction needs to know about a viewer. */
export type RedactionViewer = WithTeamRoles & { id: string; dateOfBirth: Date | null; ageCategoryChangedAt: Date | null };

/**
 * Whether `viewer` may see `subject` by name in a mixed-age chat: themselves, the team (isTeamAccount:
 * not partner accounts), `seesAllIds` (the organiser of an approved mixed-age space), or the same category by
 * appearsTo(); a viewer inside the pause after a change of category sees nobody else. Used for live copies
 * and for the per-recipient text of chat notifications, so both follow one rule.
 */
export function namedToViewer(viewer: RedactionViewer | undefined, viewerId: string, subject: { id: string; dateOfBirth?: Date | null }, seesAllIds: string[]): boolean {
  if (viewerId === subject.id || seesAllIds.includes(viewerId) || (viewer && isTeamAccount(viewer))) return true;
  const group: ViewerGroup = !viewer ? 'UNKNOWN' : inAgeCategoryCooldown(viewer.ageCategoryChangedAt) ? 'PAUSED' : ageGroup(viewer.dateOfBirth);
  return appearsTo(group, subject.dateOfBirth ?? null);
}

/** S-2: the members who blocked this author. They do not receive the author's new messages live. */
async function blockersOf(authorId: string | null): Promise<string[]> {
  if (!authorId) return [];
  const rows = await prisma.block.findMany({ where: { blockedId: authorId }, select: { blockerId: true } });
  return rows.map((r) => r.blockerId);
}

export function broadcastMessage(conversationId: string, message: MessageDto, redact?: AuthorRedaction) {
  // Group messages carry author.id; private messages carry authorId.
  const authorId = message.author?.id ?? (message as { authorId?: string }).authorId ?? null;
  void (async () => {
    const skip = await blockersOf(authorId);
    if (redact) await redactedBroadcast(conversationId, message, redact, skip);
    else if (skip.length) io?.to(room(conversationId)).except(skip.map(userRoom)).emit('message:new', { conversationId, message });
    else io?.to(room(conversationId)).emit('message:new', { conversationId, message });
  })().catch((error) => console.error('[realtime] broadcast failed', error));
  void notifyInboxes(conversationId, authorId);
}

/** Whether the live viewer behind a socket (resolved now, with current permissions) passes `check`. Fails closed. */
async function liveViewerPasses(socketId: string, check: (viewer: AuthUser) => boolean) {
  try {
    const live = await liveViewers.get(socketId)?.();
    return !!live && live.status === 'ACTIVE' && check(live);
  } catch {
    return false;
  }
}

async function redactedBroadcast(conversationId: string, message: MessageDto, redact: AuthorRedaction, skip: string[] = []) {
  if (!io) return;
  const sockets = (await roomSocketsWithAccess(conversationId)).filter((socket) => !skip.includes(socket.data.userId as string));
  const ids = [...new Set(sockets.map((socket) => socket.data.userId as string).filter(Boolean))];
  const viewers = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, role: true, ...TEAM_ROLES, dateOfBirth: true, ageCategoryChangedAt: true } })).map((u) => [u.id, u]));
  const reply = (message as unknown as { replyTo?: Record<string, unknown> | null }).replyTo;
  const anonymousName = (redact.anonymous as { name?: string }).name ?? 'Member';
  for (const socket of sockets) {
    const uid = socket.data.userId as string;
    const viewer = viewers.get(uid);
    const fullAuthor = redact.restrictedTo
      ? uid === redact.author.id || redact.seesAllIds.includes(uid) || (await liveViewerPasses(socket.id, redact.restrictedTo))
      : namedToViewer(viewer, uid, redact.author, redact.seesAllIds);
    const fullReply = !reply ? true : redact.replyAuthor !== undefined ? !redact.replyAuthor || namedToViewer(viewer, uid, redact.replyAuthor, redact.seesAllIds) : fullAuthor;
    const copy = fullAuthor && fullReply
      ? message
      : ({ ...message, ...(fullAuthor ? {} : { author: redact.anonymous }), ...(reply && !fullReply ? { replyTo: { ...reply, author: anonymousName } } : {}) } as unknown as MessageDto);
    socket.emit('message:new', { conversationId, message: copy });
  }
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

/**
 * Small private chats whose access can end with nothing to react to: a Match Finder chat when a player's
 * 16th birthday arrives, a guild match chat when someone stops running the guild's competitions, a
 * gaming invitation chat when a guest crosses categories, any of them when the match is closed or a staff
 * member's permission is taken away. Their recipients are re-checked on every live copy.
 */
const LIVE_CHECKED_SUBJECTS = new Set(['GAME_MATCH', 'GAME_INVITE']);
function isLiveChecked(subjectType: string | null | undefined) {
  return !!subjectType && LIVE_CHECKED_SUBJECTS.has(subjectType);
}

/**
 * The sockets in a chat's room that may receive its live copies now. For the chats above each one is
 * re-checked with the conversation:join rules (a live seat, not left or removed, and stillHasPlace with the
 * viewer's current permissions); a socket that fails is taken off the channel at once, so it receives
 * nothing more, players and staff alike. Other chats keep their room as it is (their access changes go
 * through removeFromConversation / recheckSubjectChatLive).
 */
async function roomSocketsWithAccess(conversationId: string) {
  if (!io) return [];
  const sockets = await io.in(room(conversationId)).fetchSockets();
  if (sockets.length === 0) return sockets;
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { kind: true, tripDateId: true, subjectType: true, subjectId: true } });
  if (!conversation || !isLiveChecked(conversation.subjectType)) return sockets;
  const ids = [...new Set(sockets.map((socket) => socket.data.userId as string).filter(Boolean))];
  const seats = new Map((await prisma.conversationMember.findMany({ where: { conversationId, userId: { in: ids } }, select: { userId: true, leftAt: true, bannedAt: true } })).map((m) => [m.userId, m]));
  const verdicts = await Promise.all(
    sockets.map(async (socket) => {
      const seat = seats.get(socket.data.userId as string);
      if (!seat || seat.leftAt || seat.bannedAt) return false;
      return stillHasPlace(socket, conversationId, conversation).catch(() => false);
    }),
  );
  const kept: typeof sockets = [];
  sockets.forEach((socket, index) => {
    if (verdicts[index]) kept.push(socket);
    else socket.leave(room(conversationId));
  });
  return kept;
}

/** Takes someone off a chat's live channel at once (they left or were removed). */
export async function removeFromConversation(conversationId: string, userId: string) {
  if (!io) return;
  const sockets = await io.in(room(conversationId)).fetchSockets();
  for (const socket of sockets) if (socket.data.userId === userId) socket.leave(room(conversationId));
}

/**
 * Someone lost their place in what a subject chat belongs to (withdrew from a tournament, cancelled
 * their last session, was disqualified...): re-runs the conversation:join checks for each of their
 * live sockets in that chat and takes the ones that no longer pass off the channel at once. People who
 * keep access another way (organiser, staff, another registration) stay connected. Never throws.
 */
export async function recheckSubjectChatLive(subjectType: string, subjectId: string, userIds: (string | null | undefined)[]): Promise<void> {
  try {
    if (!io) return;
    const ids = new Set(userIds.filter((id): id is string => !!id));
    if (ids.size === 0) return;
    const conversation = await prisma.conversation.findUnique({
      where: { subjectType_subjectId: { subjectType, subjectId } },
      select: { id: true, kind: true, tripDateId: true, subjectType: true, subjectId: true },
    });
    if (!conversation) return;
    const name = room(conversation.id);
    for (const socket of localSocketsOf((s) => ids.has(s.data.userId) && s.rooms.has(name))) {
      if (!(await stillHasPlace(socket, conversation.id, conversation))) await removeFromConversation(conversation.id, socket.data.userId);
    }
  } catch (error) {
    logRealtimeError('recheckSubjectChatLive', error);
  }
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
