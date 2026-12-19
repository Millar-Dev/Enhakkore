'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { Bubble, ChatFrame, Composer, DayDivider, PendingBubbles, clock, nameColour } from '@/components/chat/ChatFrame';
import { useOutbox } from '@/lib/useOutbox';
import { useTyping } from '@/lib/useTyping';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { ApiError, REALTIME_URL, api, getToken } from '@/lib/api';
import { uploadFile } from '@/lib/upload';
import { useSession } from '@/lib/session';
import { ConfirmSheet, EmojiButton, EmojiTray, ForwardSheet, ICONS, MemberSheet, ReportSheet, Sheet, SheetButton, type SheetMember } from '@/components/chat/Sheets';

interface Message { id: string; clientId?: string | null; body: string; kind: string; attachments?: string[]; pinned: boolean; createdAt: string; author: { id: string; name: string; avatarUrl: string | null; isOrganizer: boolean; official?: boolean; anonymous?: boolean }; replyTo?: { id: string; body: string; author: string } | null; reactions?: { emoji: string; count: number; mine: boolean }[] }
const REACTIONS = ['👍', '❤️', '😂', '🔥', '🙏'];
/** Age safety: an author the viewer may not see by name ("Member") has no profile to open. */
function isAnonymous(author: { id: string; anonymous?: boolean }) {
  return !!author.anonymous || !author.id;
}
interface Chat { id: string; subjectType: string; image?: string | null; kindLabel?: string; communitySlug?: string | null; adminIds?: string[]; subjectId: string; title: string; href: string; enabled: boolean; archivedAt: string | null; historyUntil?: string | null; canPost: boolean; canModerate: boolean; muted?: boolean; viewerIsOrganiser: boolean; members: { id: string; name: string; groupRole?: string; silencedUntil?: string | null }[]; pinned: Message[]; viewerRole?: string | null; isStaff?: boolean; roles?: Record<string, string>; lifecycle?: string | null; readOnly?: boolean; startsAt?: string | null; viewerIsModerator?: boolean; moderatorIds?: string[]; silencedUntil?: string | null }

/**
 * A group chat for an event, activity or community. `open` resolves a listing
 * to its chat (creating it on first use); any other id is a chat.
 */
export default function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: param } = use(params);
  const router = useRouter();
  const { user } = useSession();
  const [id, setId] = useState<string | null>(param === 'open' ? null : param);
  const [chat, setChat] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const nameOf = (uid: string) => messages.find((m) => m.author.id === uid)?.author.name ?? null;
  const [text, setText] = useState('');
  const [reply, setReply] = useState<Message | null>(null);
  const [reacting, setReacting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [sock, setSock] = useState<Socket | null>(null);
  const { typingIds, ping } = useTyping(sock, id ?? null, user?.id);
  const [hasMore, setHasMore] = useState(false);
  const [older, setOlder] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  /** Adds messages from the server once (a live event and the send reply can both bring the same one). */
  const merge = useCallback((message: Message) => {
    setMessages((list) => (list.some((item) => item.id === message.id) ? list : [...list, message]));
  }, []);
  // A page that opened this chat directly (e.g. the predictions chat) is where Back returns.
  const [backParam, setBackParam] = useState<string | null>(null);
  useEffect(() => {
    const b = new URLSearchParams(window.location.search).get('back');
    if (b && b.startsWith('/') && !b.startsWith('//')) setBackParam(b);
  }, [id]);

  // /account/chats/open?type=ACTIVITY&id=… → the chat's own id.
  useEffect(() => {
    if (param !== 'open') return;
    const search = new URLSearchParams(window.location.search);
    api
      .post<{ id: string }>('/experience-chats/open', { subjectType: search.get('type'), subjectId: search.get('id') })
      .then((result) => {
        setId(result.id);
        const back = search.get('back');
        router.replace(`/account/chats/${result.id}${back?.startsWith('/') && !back.startsWith('//') ? `?back=${encodeURIComponent(back)}` : ''}`);
      })
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : 'Could not open this chat.'));
  }, [param, router]);

  const messagesLoaded = useRef(false);
  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [detail, list] = await Promise.all([api.get<Chat>(`/experience-chats/${id}`), api.get<{ items: Message[]; hasMore: boolean }>(`/experience-chats/${id}/messages`)]);
      setChat(detail);
      // Keep earlier pages already loaded above the newest ones.
      setMessages((current) => {
        const fresh = new Set(list.items.map((m) => m.id));
        const first = list.items[0]?.createdAt;
        const last = list.items[list.items.length - 1]?.createdAt ?? '';
        const kept = first ? current.filter((m) => !fresh.has(m.id) && m.createdAt < first) : [];
        // Anything that arrived while this was loading (a live message or a send just confirmed).
        const later = current.filter((m) => !fresh.has(m.id) && m.createdAt > last);
        return [...kept, ...list.items, ...later];
      });
      setHasMore((h) => (messagesLoaded.current ? h : list.hasMore));
      messagesLoaded.current = true;
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not load this chat.');
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  const outbox = useOutbox<Message>(
    id ? `chat:${id}` : null,
    async (item) => {
      try {
        return await api.post<Message>(`/experience-chats/${id}/messages`, { body: item.body, kind: item.kind, attachments: item.attachments, replyToId: item.replyToId ?? undefined, clientId: item.clientId }, { signal: AbortSignal.timeout(20000) });
      } catch (caught) {
        // Removed by the safety filter: the chat shows the warning instead, so the local copy goes.
        if (caught instanceof ApiError && caught.code === 'sexual_content') {
          setError(caught.message);
          void load();
          return { id: '', clientId: item.clientId } as Message;
        }
        throw caught;
      }
    },
    (message) => { if (message.id) merge(message); },
  );
  const settle = outbox.settle;
  useEffect(() => { settle(messages.map((m) => m.clientId)); }, [messages, settle]);

  useEffect(() => {
    const token = getToken();
    if (!id || !token) return;
    const socket: Socket = io(REALTIME_URL, { path: '/realtime', auth: { token }, transports: ['websocket', 'polling'] });
    setSock(socket);
    socket.on('connect', () => socket.emit('conversation:join', id));
    socket.on('conversation:joined', () => setLive(true));
    socket.on('disconnect', () => setLive(false));
    socket.on('message:new', (payload: { conversationId: string; message: Message }) => {
      if (payload.conversationId !== id) return;
      merge(payload.message);
    });
    return () => {
      setSock(null);
      socket.disconnect();
    };
  }, [id, merge]);

  // Slow fallback poll while the live connection is down.
  useEffect(() => {
    if (live || !id) return;
    const timer = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(timer);
  }, [live, id, load]);


  const [sendingFile, setSendingFile] = useState(false);
  const [recording, setRecording] = useState<MediaRecorder | null>(null);
  const [tab, setTab] = useState<'chat' | 'resources'>('chat');
  const [resources, setResources] = useState<Message[] | null>(null);

  /** Uploads a photo, video, document or voice note and posts it. */
  async function sendFile(file: File, kind: 'IMAGE' | 'VIDEO' | 'VOICE' | 'DOCUMENT', caption?: string) {
    if (!id) return;
    setSendingFile(true);
    setError(null);
    try {
      const stored = await uploadFile('CHAT_MEDIA', file);
      if (!stored.url) throw new Error('upload');
      outbox.enqueue({ body: caption || file.name || (kind === 'VOICE' ? 'Voice message' : 'File'), kind, attachments: [stored.url] });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The file could not be sent.');
      if (caught instanceof ApiError && caught.code === 'sexual_content') void load();
    } finally {
      setSendingFile(false);
    }
  }

  async function toggleVoice() {
    if (recording) {
      recording.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice messages are not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => chunks.push(event.data);
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        setRecording(null);
        const type = recorder.mimeType.split(';')[0] || 'audio/webm';
        const blob = new Blob(chunks, { type });
        if (blob.size > 0) void sendFile(new File([blob], `voice.${type.includes('mp4') ? 'm4a' : type.split('/')[1]}`, { type }), 'VOICE', 'Voice message');
      };
      recorder.start();
      setRecording(recorder);
      // Voice notes stop after two minutes.
      window.setTimeout(() => recorder.state === 'recording' && recorder.stop(), 120000);
    } catch {
      setError('Microphone permission was refused.');
    }
  }

  /** Queues the message on this device (it shows at once) and clears the composer; it is posted in the background. */
  function send(kind: 'TEXT' | 'ANNOUNCEMENT' = 'TEXT', raw?: string) {
    const body = (raw ?? text).trim();
    if (!id || !body) return;
    outbox.enqueue({ body, kind, attachments: [], replyToId: reply?.id ?? null, replyPreview: reply ? `${reply.author.name}: ${reply.body}` : null });
    setText('');
    setReply(null);
    setError(null);
  }

  /** Earlier messages, a page at a time, above what is shown. */
  async function loadOlder() {
    if (!id || !messages.length || older) return;
    setOlder(true);
    try {
      const page = await api.get<{ items: Message[]; hasMore: boolean }>(`/experience-chats/${id}/messages?before=${encodeURIComponent(messages[0]!.createdAt)}`);
      setMessages((list) => [...page.items.filter((m) => !list.some((c) => c.id === m.id)), ...list]);
      setHasMore(page.hasMore);
    } catch {
      setError('Could not load earlier messages.');
    } finally {
      setOlder(false);
    }
  }

  async function act(message: Message, action: 'remove' | 'pin') {
    try {
      if (action === 'remove') {
        await api.delete(`/experience-chats/${id}/messages/${message.id}`);
        setMessages((list) => list.filter((item) => item.id !== message.id));
      } else {
        await api.post(`/experience-chats/${id}/messages/${message.id}/pin`);
        void load();
      }
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'That did not work.');
    }
  }

  async function react(messageId: string, emoji: string) {
    await api.post(`/experience-chats/${id}/messages/${messageId}/react`, { emoji }).catch(() => undefined);
    setReacting(null);
    void load();
  }

  async function toggleChat() {
    if (!chat) return;
    await api.post('/experience-chats/settings', { subjectType: chat.subjectType, subjectId: chat.subjectId, enabled: !chat.enabled });
    void load();
  }

  const [openActions, setOpenActions] = useState<string | null>(null);
  const [reporting, setReporting] = useState<Message | null>(null);
  const [deleting, setDeleting] = useState<Message | null>(null);
  const [forwarding, setForwarding] = useState<Message | null>(null);
  const [person, setPerson] = useState<SheetMember | null>(null);
  const [emoji, setEmoji] = useState(false);
  const selected = messages.find((m) => m.id === openActions) ?? null;
  const roleOf = (userId: string) => chat?.roles?.[userId] ?? (chat?.adminIds?.includes(userId) ? 'ADMIN' : chat?.moderatorIds?.includes(userId) ? 'MODERATOR' : 'MEMBER');
  function copy(message: Message) {
    const text = message.attachments?.[0] ?? message.body;
    void navigator.clipboard?.writeText(text).then(() => setError('Copied.'), () => setError('Could not copy on this device.'));
  }
  function share(message: Message) {
    const text = message.attachments?.length ? `${message.body}\n${message.attachments[0]}` : message.body;
    if (navigator.share) void navigator.share({ text }).catch(() => undefined);
    else copy(message);
  }
  const memberCount = chat ? (chat as Chat & { memberCount?: number }).memberCount ?? chat.members.length : 0;

  const fileButton = (
    <label className="inline-flex h-12 w-10 shrink-0 cursor-pointer items-center justify-center text-[#333]" title="Send a photo, video or file" aria-label="Send a photo, video or file">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
      <input
        type="file"
        className="hidden"
        accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,application/pdf"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          const kind = file.type.startsWith('image/') ? 'IMAGE' : file.type.startsWith('video/') ? 'VIDEO' : 'DOCUMENT';
          void sendFile(file, kind, text.trim() || undefined);
          setText('');
        }}
      />
    </label>
  );

  let lastDay = '';
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES}>
      <ChatFrame
        title={chat?.title ?? 'Group chat'}
        subtitle={chat ? <>{chat.kindLabel ?? 'Group'} · {memberCount.toLocaleString()} {memberCount === 1 ? 'member' : 'members'}{!live && <span className="text-[#8a6630]"> · connecting…</span>}{typingIds.length ? <span className="font-semibold text-[#8a6630]" data-testid="typing"> · {typingIds.length === 1 ? `${nameOf(typingIds[0]!) ?? 'Someone'} is typing…` : `${typingIds.length} people are typing…`}</span> : null}</> : error ? 'Unavailable' : 'Loading…'}
        backHref={backParam ?? (chat?.communitySlug ? `/chats/c/${chat.communitySlug}` : '/chats')}
        backExact={!!backParam}
        avatar={chat?.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={chat.image} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
        ) : <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#e3c891] to-[#b38a52] text-lg font-bold text-white" aria-hidden>{(chat?.title ?? '#').slice(0, 1).toUpperCase()}</span>}
        scrollKey={`${messages[messages.length - 1]?.id ?? ''}-${outbox.items.length}-${tab}`}
        menu={chat ? [
          { label: 'Group details', href: chat.communitySlug ? `/chats/c/${chat.communitySlug}` : chat.href },
          { label: tab === 'chat' ? 'Shared files' : 'Back to chat', onClick: () => {
            if (tab === 'chat') {
              setTab('resources');
              api.get<{ items: Message[] }>(`/experience-chats/${id}/resources`).then((data) => setResources(data.items)).catch(() => setResources([]));
            } else setTab('chat');
          } },
          ...(chat.canModerate ? [{ label: chat.enabled ? 'Switch chat off' : 'Switch chat on', onClick: () => void toggleChat() }] : []),
        ] : undefined}
        banner={
          <>
            {chat && !chat.enabled && <p className="bg-[#fbf6ec] px-4 py-2 text-center text-xs text-ink-soft">The organiser has switched this chat off. You can still read it.</p>}
            {chat?.archivedAt && <p className="bg-[#fbf6ec] px-4 py-2 text-center text-xs text-ink-soft">This chat is closed and read-only.</p>}
            {chat?.readOnly && !chat.archivedAt && <p className="bg-[#fbf6ec] px-4 py-2 text-center text-xs text-ink-soft" data-testid="read-only">{chat.lifecycle === 'CANCELLED' ? 'This was cancelled. The chat is read-only.' : chat.lifecycle === 'ARCHIVED' ? 'This has been archived. The chat is read-only.' : 'This has ended. The organiser made the chat read-only.'}</p>}
            {chat && chat.pinned.length > 0 && <p className="truncate border-b border-line bg-white px-4 py-2 text-xs text-ink-soft">📌 {chat.pinned[0]!.body}</p>}
            {error && <p role="status" className="bg-white px-4 py-2 text-center text-xs text-ink-soft">{error} <button type="button" className="ml-1 underline" onClick={() => setError(null)}>OK</button></p>}
          </>
        }
        composer={
          chat?.canPost ? (
            <Composer
              value={text}
              onChange={(v) => { setText(v); if (v) ping(); }}
              onSend={(t) => void send('TEXT', t)}
              placeholder={recording ? 'Recording… tap ■ to send' : 'Type a message...'}
              onMic={toggleVoice}
              recording={!!recording}
              leading={<>{fileButton}<EmojiButton open={emoji} onToggle={() => setEmoji((v) => !v)} /></>}
              above={
                <>
                  <EmojiTray open={emoji} onPick={(e) => setText((t) => t + e)} />
                  {reply && (
                    <p className="mb-2 flex items-center justify-between gap-2 rounded-xl border-l-4 border-[#d4b07a] bg-[#fbf6ec] px-3 py-2 text-xs text-ink-muted">
                      <span className="truncate">Replying to <strong>{reply.author.name}</strong>: {reply.body}</span>
                      <button type="button" onClick={() => setReply(null)} aria-label="Cancel reply" className="h-8 w-8 shrink-0">✕</button>
                    </p>
                  )}
                  {sendingFile && <p className="mb-1 text-center text-xs text-ink-muted">Sending file…</p>}
                </>
              }
              extras={
                <>
                  {chat.viewerIsOrganiser && <button type="button" onClick={() => send('ANNOUNCEMENT')} disabled={!text.trim()} className="inline-flex h-12 w-10 shrink-0 items-center justify-center text-xl text-ink-muted disabled:opacity-40" aria-label="Send as an announcement" title="Send as an announcement">📣</button>}
                </>
              }
            />
          ) : chat?.historyUntil ? (
            <p className="py-2 text-center text-sm text-ink-soft">You are no longer in this group (since {new Date(chat.historyUntil).toLocaleDateString('en-GB')}). This is your read-only history.</p>
          ) : chat?.muted ? (
            <p className="py-2 text-center text-sm text-ink-soft">A moderator has muted you in this group{chat.silencedUntil ? ` until ${new Date(chat.silencedUntil).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ' for now'}. You can still read it.</p>
          ) : chat?.readOnly ? (
            <p className="py-2 text-center text-sm text-ink-soft">This chat is read-only now.</p>
          ) : chat ? (
            <p className="py-2 text-center text-sm text-ink-soft">Only members can send messages here.</p>
          ) : null
        }
      >
        {tab === 'resources' ? (
          <ul className="mx-auto grid max-w-3xl gap-2">
            {resources === null ? <li className="text-center text-sm text-ink-muted">Loading…</li> : resources.length === 0 ? <li className="text-center text-sm text-ink-muted">Nothing shared yet.</li> : resources.map((item) => (
              <li key={item.id} className="rounded-xl bg-white p-3 text-sm shadow-sm">
                <p className="text-xs text-ink-muted">{item.author.name} · {new Date(item.createdAt).toLocaleDateString('en-GB')}</p>
                <Attachment message={item} />
              </li>
            ))}
          </ul>
        ) : (
          <div className="mx-auto max-w-3xl">
            {hasMore && <p className="my-2 text-center"><button type="button" onClick={() => void loadOlder()} disabled={older} className="min-h-10 rounded-full bg-white px-4 text-xs font-bold text-[#333] shadow-sm">{older ? 'Loading…' : 'Load earlier messages'}</button></p>}
            {chat && messages.length === 0 && outbox.items.length === 0 && <p className="mt-10 text-center"><span className="rounded-xl bg-[#fbf6ec] px-4 py-2 text-sm text-ink-soft shadow-sm">No messages yet. Say hello 👋</span></p>}
            {messages.map((message) => {
              const mine = message.author.id === user?.id;
              const day = new Date(message.createdAt).toDateString();
              const divider = day !== lastDay;
              lastDay = day;
              return (
                <div key={message.id}>
                  {divider && <DayDivider iso={message.createdAt} />}
                  {message.kind === 'SYSTEM' ? (
                    <p className="my-2 text-center"><span className="inline-block max-w-[90%] rounded-xl bg-[#fbf6ec] px-3 py-1.5 text-[0.8rem] text-[#6b4f24] shadow-sm">{message.body}</span></p>
                  ) : (<>
                  <Bubble
                    mine={mine}
                    authorName={message.author.name}
                    avatar={message.author.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={message.author.avatarUrl} alt="" className="h-9 w-9 rounded-full object-cover" />
                    ) : <span aria-hidden className="inline-flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold text-white" style={{ background: nameColour(message.author.name) }}>{message.author.name.slice(0, 1).toUpperCase()}</span>}
                    author={<>{message.author.name}{(chat?.adminIds?.includes(message.author.id) || message.author.isOrganizer) && <span className="ml-1 font-medium text-[#555]">({chat?.subjectType === 'COMMUNITY' ? 'Admin' : 'Organiser'})</span>}</>}
                    time={clock(message.createdAt)}
                    tone={message.kind === 'ANNOUNCEMENT' ? 'announcement' : undefined}
                    onTap={() => setOpenActions(message.id)}
                    selected={openActions === message.id}
                    onAuthorTap={mine || isAnonymous(message.author) ? undefined : () => setPerson({ id: message.author.id, name: message.author.name, avatarUrl: message.author.avatarUrl, username: message.author.name.startsWith('@') ? message.author.name.slice(1) : null, role: roleOf(message.author.id), official: message.author.official })}
                    footer={
                      !!message.reactions?.length && (
                        <span className={`absolute -bottom-3 ${mine ? 'right-2' : 'left-2'} flex gap-0.5 rounded-full bg-white px-1.5 text-xs shadow`}>
                          {message.reactions.map((reaction) => <span key={reaction.emoji}>{reaction.emoji}{reaction.count > 1 ? reaction.count : ''}</span>)}
                        </span>
                      )
                    }
                  >
                    {message.replyTo && <span className={`mb-1 block truncate rounded-lg border-l-4 border-[#d4b07a] px-2 py-1 text-xs ${mine ? 'bg-white/10 text-white/80' : 'bg-sand text-ink-muted'}`}>{message.replyTo.author}: {message.replyTo.body}</span>}
                    {message.kind === 'ANNOUNCEMENT' ? '📣 ' : ''}
                    {message.attachments?.length ? <Attachment message={message} /> : message.body}
                    <ActivityCard body={message.body} />
                  </Bubble>
                  {message.reactions?.length ? <div className="h-2" /> : null}
                  </>)}
                </div>
              );
            })}
            <PendingBubbles items={outbox.items} onRetry={outbox.retry} onDiscard={outbox.discard} />
            <div ref={end} />
          </div>
        )}
      </ChatFrame>
      <Sheet open={!!selected} onClose={() => setOpenActions(null)} label="Message options">
        {selected && (() => {
          const mine = selected.author.id === user?.id;
          return (
            <>
              <div className="mb-2 flex justify-center gap-1.5">
                {REACTIONS.map((e) => <button key={e} type="button" onClick={() => { void react(selected.id, e); setOpenActions(null); }} className="h-12 w-12 rounded-full bg-[#f7f4ee] text-2xl" aria-label={`React ${e}`}>{e}</button>)}
              </div>
              <p className="mb-2 line-clamp-2 rounded-xl bg-[#f7f4ee] px-3 py-2 text-sm text-[#555]">{selected.body}</p>
              <div className="grid gap-0.5">
                {chat?.canPost && <SheetButton icon={ICONS.reply} onClick={() => { setReply(selected); setOpenActions(null); }}>Reply</SheetButton>}
                <SheetButton icon={ICONS.copy} onClick={() => { copy(selected); setOpenActions(null); }}>Copy</SheetButton>
                <SheetButton icon={ICONS.forward} onClick={() => { setForwarding(selected); setOpenActions(null); }}>Forward</SheetButton>
                <SheetButton icon={ICONS.share} onClick={() => { share(selected); setOpenActions(null); }}>Share</SheetButton>
                {chat?.canModerate && <SheetButton icon={ICONS.pin} onClick={() => { void act(selected, 'pin'); setOpenActions(null); }}>{selected.pinned ? 'Unpin' : 'Pin'}</SheetButton>}
                {!mine && !selected.author.official && !isAnonymous(selected.author) && <SheetButton icon={ICONS.person} onClick={() => { setOpenActions(null); setPerson({ id: selected.author.id, name: selected.author.name, avatarUrl: selected.author.avatarUrl, username: selected.author.name.startsWith('@') ? selected.author.name.slice(1) : null, role: roleOf(selected.author.id) }); }}>About {selected.author.name}</SheetButton>}
                {!mine && <SheetButton icon={ICONS.flag} onClick={() => { setReporting(selected); setOpenActions(null); }}>Report</SheetButton>}
                {(mine || chat?.canModerate) && <SheetButton tone="danger" icon={ICONS.trash} onClick={() => { setDeleting(selected); setOpenActions(null); }}>Delete{mine ? '' : ' for everyone'}</SheetButton>}
              </div>
            </>
          );
        })()}
      </Sheet>
      <ReportSheet open={!!reporting} onClose={() => setReporting(null)} onSubmit={async (reason) => { await api.post(`/experience-chats/${id}/messages/${reporting!.id}/report`, { reason }); setError('Reported. The safety team will review it.'); }} />
      <ConfirmSheet open={!!deleting} onClose={() => setDeleting(null)} title="Delete this message?" body={deleting && deleting.author.id === user?.id ? 'It will be removed for everyone in this chat.' : 'You are removing another member’s message as a moderator.'} confirm="Delete" danger onConfirm={async () => { if (deleting) await act(deleting, 'remove'); }} />
      <ForwardSheet message={forwarding} onClose={() => setForwarding(null)} />
      <MemberSheet member={person} onClose={() => setPerson(null)} meId={user?.id} community={chat?.subjectType === 'COMMUNITY' && chat.communitySlug ? { slug: chat.communitySlug, name: chat.title, myRole: chat.viewerRole ?? null, isStaff: chat.isStaff } : null} listing={chat && chat.canModerate && ['ACTIVITY', 'EVENT', 'GATHERING'].includes(chat.subjectType) ? { chatId: chat.id, title: chat.title, runs: chat.viewerIsOrganiser || !!chat.isStaff, organiserId: chat.adminIds?.[0] ?? null, moderatorIds: chat.moderatorIds ?? [], silenced: Object.fromEntries(chat.members.map((m) => [m.id, m.silencedUntil])) } : null} onChanged={() => void load()} />
    </DashboardShell>
  );
}

/** A photo, video, voice note or document in the chat. */
function Attachment({ message }: { message: Message }) {
  const url = message.attachments?.[0];
  if (!url) return null;
  if (message.kind === 'IMAGE') {
    // eslint-disable-next-line @next/next/no-img-element
    return <a href={url} target="_blank" rel="noreferrer noopener" className="mt-1 inline-block"><img src={url} alt={message.body} className="max-h-72 max-w-full rounded-xl" loading="lazy" /></a>;
  }
  if (message.kind === 'VIDEO') return <video src={url} controls preload="metadata" className="mt-1 max-h-72 max-w-full rounded-xl" />;
  if (message.kind === 'VOICE') return <audio src={url} controls preload="metadata" className="mt-1 max-w-full" aria-label="Voice message" />;
  return <a href={url} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex min-h-10 items-center gap-2 rounded-xl border border-line px-3 text-sm font-semibold text-acacia-700">📄 {message.body}</a>;
}

/** A shared activity link becomes a card with its picture, date, place and "View Activity". */
const activityCache = new Map<string, Promise<{ title: string; image: string | null; when: string | null; where: string | null } | null>>();
function ActivityCard({ body }: { body: string }) {
  const slug = /\/activities\/([a-z0-9-]+)/i.exec(body)?.[1];
  const [a, setA] = useState<{ title: string; image: string | null; when: string | null; where: string | null } | null>(null);
  useEffect(() => {
    if (!slug) return;
    if (!activityCache.has(slug)) {
      activityCache.set(slug, api.get<{ activity: Record<string, unknown> }>(`/public/activities/${slug}`).then(({ activity: x }) => ({
        title: String(x.title),
        image: (x.coverImage as string | null) ?? null,
        when: x.startsAt ? new Date(String(x.startsAt)).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', ' ·') : null,
        where: [x.meetingPoint, (x.city as { name?: string } | null)?.name].filter(Boolean).join(', ') || null,
      })).catch(() => null));
    }
    let live = true;
    void activityCache.get(slug)!.then((v) => live && setA(v));
    return () => { live = false; };
  }, [slug]);
  if (!slug || !a) return null;
  return (
    <span className="mt-2 block overflow-hidden rounded-2xl bg-[#07090f] text-white">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {a.image && <img src={a.image} alt="" className="h-28 w-full object-cover" />}
      <span className="block space-y-1 p-3">
        <span className="flex items-center gap-2 font-bold">📅 {a.title}</span>
        {a.when && <span className="block text-sm text-white/85">🗓️ {a.when}</span>}
        {a.where && <span className="block text-sm text-white/85">📍 {a.where}</span>}
        <Link href={`/activities/${slug}`} onClick={(e) => e.stopPropagation()} className="mt-2 flex h-11 items-center justify-center gap-2 rounded-full bg-[#d4b07a] text-sm font-bold">View Activity →</Link>
      </span>
    </span>
  );
}
