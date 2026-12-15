'use client';

import Link from 'next/link';
import { use, useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { Bubble, ChatFrame, Composer, DayDivider, PendingBubbles, clock } from '@/components/chat/ChatFrame';
import { useOutbox } from '@/lib/useOutbox';
import { useTyping } from '@/lib/useTyping';
import { useSession } from '@/lib/session';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { Avatar } from '@/components/ds';
import { ApiError, REALTIME_URL, api, getToken } from '@/lib/api';
import { uploadFile } from '@/lib/upload';
import { ConfirmSheet, EmojiButton, EmojiTray, ForwardSheet, ICONS, ReportSheet, Sheet, SheetButton } from '@/components/chat/Sheets';

interface Message {
  id: string;
  clientId?: string | null;
  authorId: string;
  mine: boolean;
  kind: string;
  body: string;
  attachments: string[];
  createdAt: string;
  removed: boolean;
  replyTo: { id: string; authorId: string; body: string; kind: string } | null;
  reactions: { emoji: string; count: number; mine: boolean }[];
}
interface Thread {
  id: string;
  member: { id: string; name: string; username: string | null; avatarUrl: string | null; available: boolean };
  requestStatus: 'PENDING' | 'ACCEPTED' | 'DECLINED' | null;
  incomingRequest: boolean;
  canSend: boolean;
  ageRestricted?: boolean;
  pendingLimit: number;
  unsendMinutes: number;
  muted: boolean;
  archived: boolean;
  blocked: boolean;
  otherReadAt: string | null;
  items: Message[];
  hasMore: boolean;
}

const REACTIONS = ['👍', '❤️', '😂', '😮', '🙏', '🔥'];

/** Turns plain links in text into links (text only — no HTML from messages is ever rendered). */
function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>"]+)/g);
  return (
    <>
      {parts.map((part, index) =>
        /^https?:\/\//.test(part) ? (
          <a key={index} href={part} target="_blank" rel="noreferrer noopener nofollow" className="underline [overflow-wrap:anywhere]">
            {part}
          </a>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

function Media({ message }: { message: Message }) {
  const url = message.attachments[0];
  if (!url) return null;
  if (message.kind === 'IMAGE') {
    // eslint-disable-next-line @next/next/no-img-element
    return <a href={url} target="_blank" rel="noreferrer noopener"><img src={url} alt={message.body || 'Photo'} className="max-h-72 max-w-full rounded-xl" loading="lazy" /></a>;
  }
  if (message.kind === 'VIDEO') return <video src={url} controls preload="metadata" className="max-h-72 max-w-full rounded-xl" />;
  return <a href={url} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-ds-line bg-ds-surface-raised px-3 text-sm font-semibold text-ds-ink">📄 {message.body || 'Document'}</a>;
}

export default function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [thread, setThread] = useState<Thread | null>(null);
  const [text, setText] = useState('');
  const [reply, setReply] = useState<Message | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [tab, setTab] = useState<'chat' | 'media'>('chat');
  const [media, setMedia] = useState<{ media: { url: string; kind: string; createdAt: string }[]; links: { url: string; createdAt: string }[] } | null>(null);
  const [live, setLive] = useState(false);
  const [sock, setSock] = useState<Socket | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const { user } = useSession();
  const meId = user?.id;
  const { typingIds, ping } = useTyping(sock, id, meId);
  const [older, setOlder] = useState(false);
  const early = useRef<Message[]>([]);

  /** Adds a message from the server once (a live event and the send reply can both bring it). */
  const merge = useCallback((message: Message) => {
    setThread((current) => {
      // Not loaded yet: keep it for when the conversation arrives.
      if (!current) { early.current.push(message); return current; }
      if (current.items.some((m) => m.id === message.id)) return current;
      const mine = message.authorId === meId;
      const incoming = { ...message, mine };
      // Their new message means they have the chat open: what came before is read (only when both allow receipts).
      const otherReadAt = !mine && current.otherReadAt !== null ? message.createdAt : current.otherReadAt;
      return { ...current, otherReadAt, items: [...current.items, incoming] };
    });
  }, [meId]);

  const outbox = useOutbox<Message>(
    `dm:${id}`,
    (item) => api.post<Message>(`/messages/${id}/messages`, { body: item.body, kind: item.kind, attachments: item.attachments, replyToId: item.replyToId ?? undefined, clientId: item.clientId }, { signal: AbortSignal.timeout(20000) }),
    (message) => merge({ ...message, mine: true }),
  );
  const settle = outbox.settle;

  const load = useCallback(async () => {
    try {
      const next = await api.get<Thread>(`/messages/${id}`);
      // Keep anything that arrived while this was loading (a live message or a send just confirmed).
      setThread((current) => {
        const ids = new Set(next.items.map((m) => m.id));
        const last = next.items[next.items.length - 1]?.createdAt ?? '';
        const later = [...(current?.items ?? []), ...early.current].filter((m, i, all) => !ids.has(m.id) && m.createdAt > last && all.findIndex((x) => x.id === m.id) === i);
        early.current = [];
        return { ...next, items: [...next.items, ...later.map((m) => ({ ...m, mine: m.authorId === meId }))] };
      });
      settle(next.items.map((m) => m.clientId));
      setError(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not load this conversation.');
    }
  }, [id, settle, meId]);
  useEffect(() => {
    void load();
  }, [load]);

  /** Earlier messages, a page at a time, above what is shown. */
  async function loadOlder() {
    if (!thread?.items.length || older) return;
    setOlder(true);
    try {
      const page = await api.get<Thread>(`/messages/${id}?before=${encodeURIComponent(thread.items[0]!.createdAt)}`);
      setThread((current) => current ? { ...current, hasMore: page.hasMore, items: [...page.items.filter((m) => !current.items.some((c) => c.id === m.id)), ...current.items] } : current);
    } catch {
      setError('Could not load earlier messages.');
    } finally {
      setOlder(false);
    }
  }

  useEffect(() => {
    const token = getToken();
    if (!token) return;
    const socket: Socket = io(REALTIME_URL, { path: '/realtime', auth: { token }, transports: ['websocket', 'polling'] });
    setSock(socket);
    socket.on('connect', () => socket.emit('conversation:join', id));
    socket.on('conversation:joined', () => setLive(true));
    socket.on('disconnect', () => setLive(false));
    // A new message arrives already shaped for members: add it in place, no reload.
    socket.on('message:new', (payload: { conversationId: string; message?: Message }) => {
      if (payload.conversationId !== id) return;
      if (!payload.message) return void load();
      merge(payload.message);
      if (payload.message.authorId !== meId) void api.post(`/messages/${id}/read`).catch(() => undefined);
    });
    return () => {
      setSock(null);
      socket.disconnect();
    };
  }, [id, load, merge, meId]);
  useEffect(() => {
    if (live) return;
    const timer = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(timer);
  }, [live, load]);
  // Newest message or a new send: go to the bottom (loading earlier messages does not).
  const lastId = thread?.items[thread.items.length - 1]?.id;
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [lastId, outbox.items.length]);

  /** Queues the message on this device (so it shows at once) and clears the composer; it is posted in the background. */
  function send(kind: 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT' = 'TEXT', attachments: string[] = [], caption?: string, raw?: string) {
    const body = kind === 'TEXT' ? (raw ?? text).trim() : caption ?? '';
    if (kind === 'TEXT' && !body) return;
    outbox.enqueue({ body, kind, attachments, replyToId: reply?.id ?? null, replyPreview: reply ? reply.body || '[media]' : null });
    if (kind === 'TEXT') setText('');
    setReply(null);
  }

  async function sendFile(file: File) {
    const kind = file.type.startsWith('image/') ? 'IMAGE' : file.type.startsWith('video/') ? 'VIDEO' : 'DOCUMENT';
    setBusy(true);
    try {
      const stored = await uploadFile('CHAT_MEDIA', file);
      if (!stored.url) throw new Error('upload');
      send(kind, [stored.url], text.trim() || file.name);
      setText('');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The file could not be sent.');
    } finally {
      setBusy(false);
    }
  }

  async function act(path: string, body: unknown, method: 'post' | 'delete' = 'post') {
    try {
      if (method === 'delete') await api.delete(path);
      else await api.post(path, body);
      setMenu(null);
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'That did not work.');
    }
  }

  async function respond(accept: boolean) {
    await act(`/messages/${id}/respond`, { accept });
    if (!accept) window.location.href = '/account/messages';
  }

  const [reporting, setReporting] = useState<{ messageId?: string } | null>(null);
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [ask, setAsk] = useState<null | { title: string; body: string; label: string; run: () => Promise<void> }>(null);
  const [forwarding, setForwarding] = useState<Message | null>(null);
  const [emoji, setEmoji] = useState(false);
  const report = (messageId?: string) => { setAlsoBlock(false); setReporting({ messageId }); };
  function copy(message: Message) {
    void navigator.clipboard?.writeText(message.attachments[0] ?? message.body).then(() => setError('Copied.'), () => setError('Could not copy on this device.'));
    setMenu(null);
  }
  function share(message: Message) {
    const text = message.attachments.length ? `${message.body}\n${message.attachments[0]}` : message.body;
    if (navigator.share) void navigator.share({ text }).catch(() => undefined); else copy(message);
    setMenu(null);
  }

  const other = thread?.member;
  const lastMine = thread ? [...thread.items].reverse().find((m) => m.mine) : null;
  const seen = !!(lastMine && thread?.otherReadAt && new Date(thread.otherReadAt) >= new Date(lastMine.createdAt));

  const name = other ? (other.username ? `@${other.username}` : other.name) : 'Conversation';
  let lastDay = '';
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES}>
      <ChatFrame
        title={name}
        subtitle={thread?.blocked ? 'Blocked' : thread?.requestStatus === 'PENDING' ? 'Message request' : typingIds.length ? <span className="font-semibold text-ds-primary-strong" data-testid="typing">typing…</span> : live ? 'Personal chat' : <span className="text-ds-primary-strong">connecting…</span>}
        backHref="/chats"
        avatar={other ? <Avatar name={other.name} src={other.avatarUrl} size="sm" /> : undefined}
        scrollKey={`${lastId ?? ''}-${outbox.items.length}-${tab}`}
        menu={thread ? [
          ...(other?.username ? [{ label: 'View profile', href: `/u/${other.username}` }] : []),
          { label: tab === 'chat' ? 'Media, files and links' : 'Back to chat', onClick: () => {
            if (tab === 'chat') { setTab('media'); api.get<typeof media>(`/messages/${id}/media`).then(setMedia).catch(() => setMedia({ media: [], links: [] })); } else setTab('chat');
          } },
          { label: thread.muted ? 'Unmute' : 'Mute notifications', onClick: () => void act(`/messages/${id}/settings`, { muted: !thread.muted }) },
          { label: thread.archived ? 'Move back to inbox' : 'Archive', onClick: () => void act(`/messages/${id}/settings`, { archived: !thread.archived }) },
          { label: 'Delete chat for me', onClick: () => setAsk({ title: 'Delete this chat for you?', body: 'The other person keeps their copy.', label: 'Delete', run: () => act(`/messages/${id}/settings`, { clear: true }) }) },
          { label: 'Block', danger: true, onClick: () => setAsk({ title: 'Block this member?', body: 'They will not be able to message you.', label: 'Block', run: () => act('/community/blocks', { userId: thread.member.id }) }) },
          { label: 'Report conversation', danger: true, onClick: () => void report() },
        ] : undefined}
        banner={
          <>
            {error && <p role="status" className="bg-ds-surface-raised px-4 py-2 text-center text-xs text-ds-ink">{error} <button type="button" className="ml-1 underline" onClick={() => setError(null)}>OK</button></p>}
            {thread?.blocked && <p className="bg-ds-primary-soft px-4 py-2 text-center text-xs text-ds-ink">You cannot message each other. Unblock them in Settings if this was a mistake.</p>}
            {thread?.incomingRequest && (
              <div className="bg-ds-primary-soft px-4 py-3 text-sm">
                <p className="font-semibold">{other?.name} wants to message you.</p>
                <p className="text-xs text-ds-ink">Accept to reply. If you decline, they are not told.</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" onClick={() => respond(true)} className="h-10 rounded-full bg-ds-primary px-5 text-sm font-bold text-ds-primary-ink">Accept</button>
                  <button type="button" onClick={() => respond(false)} className="h-10 rounded-full border border-ds-line bg-ds-surface-raised px-5 text-sm font-semibold">Decline</button>
                  <button type="button" onClick={() => report()} className="h-10 rounded-full px-3 text-sm font-semibold text-ds-danger">Report</button>
                </div>
              </div>
            )}
            {thread?.requestStatus === 'PENDING' && !thread.incomingRequest && <p className="bg-ds-primary-soft px-4 py-2 text-center text-xs text-ds-ink">Message request sent. You can send up to {thread.pendingLimit} messages until {other?.name.split(' ')[0]} accepts.</p>}
          </>
        }
        composer={
          thread?.canSend ? (
            <Composer
              value={text}
              onChange={(v) => { setText(v); if (v) ping(); }}
              onSend={(t) => void send('TEXT', [], undefined, t)}
              disabled={busy}
              above={<><EmojiTray open={emoji} onPick={(e) => setText((t) => t + e)} />{reply && (
                <p className="mb-2 flex items-center justify-between gap-2 rounded-ds-md border-l-4 border-ds-primary bg-ds-surface-sunken px-3 py-2 text-xs text-ds-ink-muted">
                  <span className="truncate">Replying to: {reply.body || '[media]'}</span>
                  <button type="button" onClick={() => setReply(null)} aria-label="Cancel reply" className="h-8 w-8 shrink-0">✕</button>
                </p>
              )}</>}
              placeholder="Type a message..."
              leading={<>
                <label className="inline-flex h-12 w-10 shrink-0 cursor-pointer items-center justify-center text-ds-ink" title="Send a photo, video or document" aria-label="Send a photo, video or document">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
                  <input type="file" className="hidden" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,application/pdf" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void sendFile(file); }} />
                </label>
                <EmojiButton open={emoji} onToggle={() => setEmoji((v) => !v)} />
              </>}
            />
          ) : thread?.ageRestricted ? (
            <p className="border-t border-ds-line bg-ds-primary-soft px-4 py-3 text-center text-xs text-ds-ink">For safety, private messages between members under 16 and members aged 16 or over are closed. Your earlier messages stay here. You can still talk in the groups and communities you share.</p>
          ) : null
        }
      >
        {tab === 'media' ? (
          <div className="mx-auto max-w-3xl rounded-xl bg-ds-surface-raised p-3 text-sm shadow-ds-1">
            {!media ? 'Loading…' : media.media.length + media.links.length === 0 ? <p className="text-ds-ink-muted">Nothing shared yet.</p> : (
              <>
                <div className="grid grid-cols-3 gap-2">
                  {media.media.map((item, index) =>
                    item.kind === 'IMAGE' ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <a key={index} href={item.url} target="_blank" rel="noreferrer noopener"><img src={item.url} alt="" className="aspect-square w-full rounded-lg object-cover" loading="lazy" /></a>
                    ) : (
                      <a key={index} href={item.url} target="_blank" rel="noreferrer noopener" className="flex aspect-square items-center justify-center rounded-lg bg-ds-surface-sunken text-2xl">{item.kind === 'VIDEO' ? '🎬' : '📄'}</a>
                    ),
                  )}
                </div>
                {media.links.length > 0 && <ul className="mt-3 grid gap-1">{media.links.map((link, index) => <li key={index}><a href={link.url} target="_blank" rel="noreferrer noopener nofollow" className="underline [overflow-wrap:anywhere]">{link.url}</a></li>)}</ul>}
              </>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-3xl">
            {thread?.hasMore && <p className="my-2 text-center"><button type="button" onClick={() => void loadOlder()} disabled={older} className="min-h-10 rounded-full bg-ds-surface-raised px-4 text-xs font-bold text-ds-ink shadow-ds-1">{older ? 'Loading…' : 'Load earlier messages'}</button></p>}
            {thread === null ? <p className="mt-10 text-center text-sm text-ds-ink-muted">Loading…</p> : thread.items.length === 0 && outbox.items.length === 0 ? <p className="mt-10 text-center"><span className="rounded-full bg-ds-surface-raised px-4 py-2 text-sm text-ds-ink-muted ring-1 ring-ds-line shadow-ds-1">Messages are private and stored encrypted. Say hello 👋</span></p> : null}
            {thread?.items.map((message) => {
              const canUnsend = message.mine && !message.removed && Date.now() - new Date(message.createdAt).getTime() < thread.unsendMinutes * 60_000;
              const day = new Date(message.createdAt).toDateString();
              const divider = day !== lastDay;
              lastDay = day;
              const isLast = message.id === lastMine?.id;
              return (
                <div key={message.id}>
                  {divider && <DayDivider iso={message.createdAt} />}
                  <Bubble
                    mine={message.mine}
                    time={clock(message.createdAt)}
                    status={message.mine && isLast && seen ? 'read' : undefined}
                    onTap={message.removed ? undefined : () => setMenu(message.id)}
                    selected={menu === message.id}
                    footer={message.reactions.length > 0 && (
                      <span className={`absolute -bottom-3 ${message.mine ? 'right-2' : 'left-2'} flex gap-0.5 rounded-full bg-ds-surface-raised px-1.5 py-0.5 text-xs text-ds-ink shadow-ds-1 ring-1 ring-ds-line`}>{message.reactions.map((r) => <span key={r.emoji}>{r.emoji}{r.count > 1 ? r.count : ''}</span>)}</span>
                    )}
                  >
                    {message.replyTo && <span className={`mb-1 block truncate rounded-lg border-l-4 border-ds-primary px-2 py-1 text-xs ${message.mine ? 'bg-ds-surface-raised/60 text-ds-ink-muted' : 'bg-ds-surface-sunken text-ds-ink-muted'}`}>{message.replyTo.body || '[media]'}</span>}
                    {message.removed ? <em className="opacity-70">Message unsent</em> : message.attachments.length ? (
                      <span className="grid gap-1"><Media message={message} />{message.body && message.kind !== 'DOCUMENT' && <Linkified text={message.body} />}</span>
                    ) : <Linkified text={message.body} />}
                  </Bubble>
                  {message.reactions.length > 0 && <div className="h-2" />}
                </div>
              );
            })}
            <PendingBubbles items={outbox.items} onRetry={outbox.retry} onDiscard={outbox.discard} />
            <div ref={end} />
          </div>
        )}
      </ChatFrame>
      <Sheet open={!!thread && !!menu} onClose={() => setMenu(null)} label="Message options">
        {(() => {
          const message = thread?.items.find((m) => m.id === menu);
          if (!message || !thread) return null;
          const canUnsend = message.mine && !message.removed && Date.now() - new Date(message.createdAt).getTime() < thread.unsendMinutes * 60_000;
          return (
            <>
              <div className="mb-2 flex justify-center gap-1.5">
                {REACTIONS.map((e) => <button key={e} type="button" onClick={() => void act(`/messages/${id}/messages/${message.id}/react`, { emoji: e })} className="h-12 w-12 rounded-full bg-ds-surface-sunken text-2xl" aria-label={`React ${e}`}>{e}</button>)}
              </div>
              {message.body && <p className="mb-2 line-clamp-2 rounded-xl bg-ds-surface-sunken px-3 py-2 text-sm text-ds-ink-muted">{message.body}</p>}
              <div className="grid gap-0.5">
                {thread.canSend && <SheetButton icon={ICONS.reply} onClick={() => { setReply(message); setMenu(null); }}>Reply</SheetButton>}
                <SheetButton icon={ICONS.copy} onClick={() => copy(message)}>Copy</SheetButton>
                <SheetButton icon={ICONS.forward} onClick={() => { setForwarding(message); setMenu(null); }}>Forward</SheetButton>
                <SheetButton icon={ICONS.share} onClick={() => share(message)}>Share</SheetButton>
                {!message.mine && <SheetButton icon={ICONS.flag} onClick={() => { setMenu(null); report(message.id); }}>Report</SheetButton>}
                {canUnsend && <SheetButton tone="danger" icon={ICONS.trash} onClick={() => { setMenu(null); setAsk({ title: 'Delete for everyone?', body: 'The message is removed from both sides of the chat.', label: 'Delete', run: () => act(`/messages/${id}/messages/${message.id}?for=everyone`, null, 'delete') }); }}>Delete for everyone</SheetButton>}
                <SheetButton tone="danger" icon={ICONS.trash} onClick={() => void act(`/messages/${id}/messages/${message.id}?for=me`, null, 'delete')}>Delete for me</SheetButton>
              </div>
            </>
          );
        })()}
      </Sheet>
      <ReportSheet
        open={!!reporting}
        onClose={() => setReporting(null)}
        what={reporting?.messageId ? 'message' : 'conversation'}
        extra={<label className="mt-3 flex min-h-11 items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={alsoBlock} onChange={(e) => setAlsoBlock(e.target.checked)} className="h-5 w-5 accent-[var(--ds-primary)]" /> Also block this member</label>}
        onSubmit={async (reason) => { await api.post(`/messages/${id}/report`, { messageId: reporting?.messageId, reason, block: alsoBlock }); setError('Thank you. The safety team will review it.'); await load(); }}
      />
      <ConfirmSheet open={!!ask} onClose={() => setAsk(null)} title={ask?.title ?? ''} body={ask?.body} confirm={ask?.label ?? 'OK'} danger onConfirm={async () => { await ask?.run(); }} />
      <ForwardSheet message={forwarding} onClose={() => setForwarding(null)} />
    </DashboardShell>
  );
}
