'use client';

import { PendingBubbles } from '@/components/chat/ChatFrame';
import { useOutbox } from '@/lib/useOutbox';
import { askConfirm, askText } from '@/components/ui/AskSheet';
import Image from 'next/image';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { ConversationDetail, MessageDto } from '@enhakkore/shared';
import { Logo } from '@/components/brand/Logo';
import {
  EmptyState,
  Icon,
  Skeleton,
  cx,
} from '@/components/ui';
import { Avatar, Badge, Button, ButtonLink } from '@/components/ds';
import { ApiError, REALTIME_URL, api, getToken } from '@/lib/api';
import { uploadFile } from '@/lib/upload';
import { dateRange, daysUntil, formatDate, timeAgo } from '@/lib/format';
import { useSession } from '@/lib/session';

type Tab = 'chat' | 'overview' | 'members' | 'itinerary' | 'documents';

const TABS: { id: Tab; label: string }[] = [
  { id: 'chat', label: 'Chat' },
  { id: 'overview', label: 'Trip information' },
  { id: 'itinerary', label: 'Itinerary' },
  { id: 'members', label: 'Participants' },
  { id: 'documents', label: 'Documents' },
];

interface GroupTrip {
  title: string;
  summary: string;
  destination: string | null;
  meetingPoint: string | null;
  departureCity: string | null;
  accommodation: string | null;
  transport: string | null;
  includes: string[];
  excludes: string[];
  toConfirm: string[];
  stage: string;
  itinerary: { dayNumber: number; title: string; label: string | null; summary: string | null; accommodation: string | null; stops: { name: string; detail?: string }[] }[];
}

type Detail = ConversationDetail & {
  documents: MessageDto[];
  trip: GroupTrip;
  readOnly: boolean;
  archivedAt: string | null;
  canModerate: boolean;
};

/**
 * A trip's private group.
 *
 * Access is decided by the API — a traveller without a confirmed booking on this
 * departure gets a 404, not a login prompt. History comes over REST; new
 * messages arrive in real time over the authenticated socket, which only joins
 * a group the API says this account belongs to. If the socket drops, a slow
 * poll keeps the conversation current, and nothing is lost: every message is
 * saved before it is pushed.
 */
export default function TripGroupPage() {
  const params = useParams<{ id: string }>();
  const { user, status } = useSession();

  const [tab, setTab] = useState<Tab>('chat');
  const [conversation, setConversation] = useState<Detail | null>(null);
  const [messages, setMessages] = useState<MessageDto[]>([]);
  const [live, setLive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const trip = conversation?.trip ?? null;
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [announcement, setAnnouncement] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const outbox = useOutbox<MessageDto>(
    `group:${params.id}`,
    (item) => api.post<MessageDto>(`/conversations/${params.id}/messages`, { body: item.body, kind: item.kind, attachments: item.attachments, clientId: item.clientId }, { signal: AbortSignal.timeout(20000) }),
    (message) => setMessages((current) => (current.some((m) => m.id === message.id) ? current : [...current, message])),
  );

  const loadMessages = useCallback(async () => {
    const result = await api.get<{ items: MessageDto[] }>(`/conversations/${params.id}/messages?limit=80`);
    // Keep anything that arrived while this was loading (a live message or a send just confirmed).
    setMessages((current) => {
      const ids = new Set(result.items.map((m) => m.id));
      const last = result.items[result.items.length - 1]?.createdAt ?? '';
      return [...result.items, ...current.filter((m) => !ids.has(m.id) && m.createdAt > last)];
    });
  }, [params.id]);

  useEffect(() => {
    if (status !== 'authenticated') return;
    let cancelled = false;

    (async () => {
      try {
        const detail = await api.get<Detail>(`/conversations/${params.id}`);
        if (cancelled) return;
        setConversation(detail);
        await loadMessages();
      } catch (caught) {
        if (!cancelled) {
          setError(
            caught instanceof ApiError
              ? caught.message
              : 'We could not open this trip group.',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [params.id, status, loadMessages]);

  const reloadDetail = useCallback(async () => {
    setConversation(await api.get<Detail>(`/conversations/${params.id}`));
  }, [params.id]);

  // Real-time delivery over the authenticated socket.
  const conversationId = conversation?.id;
  useEffect(() => {
    if (!conversationId) return;
    const token = getToken();
    if (!token) return;
    const socket: Socket = io(REALTIME_URL, { path: '/realtime', auth: { token }, transports: ['websocket', 'polling'] });
    socket.on('connect', () => socket.emit('conversation:join', conversationId));
    socket.on('conversation:joined', () => setLive(true));
    socket.on('disconnect', () => setLive(false));
    socket.on('message:new', (payload: { conversationId: string; message: MessageDto }) => {
      if (payload.conversationId !== conversationId) return;
      setMessages((current) => (current.some((item) => item.id === payload.message.id) ? current : [...current, payload.message]));
      void api.post(`/conversations/${conversationId}/read`, {}).catch(() => undefined);
    });
    return () => {
      socket.disconnect();
    };
  }, [conversationId]);

  // A slow fallback poll while the socket is not connected.
  useEffect(() => {
    if (!conversation || tab !== 'chat' || live) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void loadMessages().catch(() => undefined);
    }, 15000);
    return () => clearInterval(timer);
  }, [conversation, tab, live, loadMessages]);

  async function share(file: File) {
    setUploading(true);
    setError(null);
    try {
      const stored = await uploadFile('CHAT_FILE', file);
      if (!stored.url) throw new Error('no url');
      const message = await api.post<MessageDto>(`/conversations/${params.id}/messages`, {
        body: file.name.slice(0, 200),
        kind: file.type.startsWith('image/') ? 'IMAGE' : 'DOCUMENT',
        attachments: [stored.url],
      });
      setMessages((current) => (current.some((item) => item.id === message.id) ? current : [...current, message]));
      void reloadDetail();
    } catch (caught) {
      setNotice(caught instanceof ApiError ? caught.message : 'The file could not be shared. Images and PDFs up to 10 MB.');
    } finally {
      setUploading(false);
    }
  }

  async function moderate(message: MessageDto, action: 'report' | 'remove' | 'pin') {
    try {
      if (action === 'report') {
        const reason = (await askText('Why are you reporting this message?'));
        if (!reason) return;
        await api.post(`/conversations/${params.id}/messages/${message.id}/report`, { reason: reason.slice(0, 200) });
        setNotice('Reported. The Enhakkore team will review it.');
      } else if (action === 'remove') {
        if (!(await askConfirm('Remove this message for everyone?'))) return;
        await api.delete(`/conversations/${params.id}/messages/${message.id}`);
        setMessages((current) => current.filter((item) => item.id !== message.id));
      } else {
        await api.post(`/conversations/${params.id}/messages/${message.id}/pin`, {});
        await reloadDetail();
      }
    } catch (caught) {
      setNotice(caught instanceof ApiError ? caught.message : 'That did not work.');
    }
  }

  // Only auto-scroll when the reader is already at the bottom — yanking someone
  // away from a message they are reading is worse than a missed scroll.
  useEffect(() => {
    if (tab !== 'chat' || !atBottomRef.current) return;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, tab, outbox.items.length]);

  /** Queues the message on this device (it shows at once) and clears the composer; it is posted in the background. */
  function send(event: React.FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (!body) return;
    outbox.enqueue({ body, kind: announcement ? 'ANNOUNCEMENT' : 'TEXT', attachments: [] });
    setDraft('');
    atBottomRef.current = true;
  }

  const grouped = useMemo(() => groupByDay(messages), [messages]);
  const settle = outbox.settle;
  useEffect(() => { settle(messages.map((m) => m.clientId)); }, [messages, settle]);
  const countdown = conversation ? daysUntil(conversation.departure.startDate) : null;

  if (error) {
    return (
      <GroupFrame>
        <div className="shell-narrow py-20">
          <EmptyState
            icon={<Icon.chat size={34} />}
            title="This trip group is not available"
            description={error}
            action={
              <ButtonLink href="/account/groups" variant="secondary">
                Back to my groups
              </ButtonLink>
            }
          />
        </div>
      </GroupFrame>
    );
  }

  if (!conversation) {
    return (
      <GroupFrame>
        <div className="shell py-10">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="mt-6 h-96 w-full" />
        </div>
      </GroupFrame>
    );
  }

  return (
    <GroupFrame>
      {/* Trip banner */}
      <div className="relative">
        <div className="media relative h-40 md:h-56">
          <Image
            src={conversation.heroImage}
            alt=""
            fill
            sizes="100vw"
            priority
            className="object-cover"
          />
          <div className="absolute inset-0 scrim" />
        </div>

        <div className="shell relative -mt-16 pb-0">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <Link
                href={`/travel/${conversation.tripSlug}`}
                className="text-[1.5rem] font-bold leading-tight tracking-tight text-white hover:underline md:text-[2rem]"
              >
                {conversation.title}
              </Link>
              <p className="mt-1.5 text-[0.875rem] font-medium text-white/80">
                {dateRange(conversation.departure.startDate, conversation.departure.endDate)} ·{' '}
                {conversation.memberCount} {conversation.memberCount === 1 ? 'member' : 'members'}
              </p>
            </div>
            {countdown !== null && countdown <= 30 && (
              <Badge tone="neutral" className="mb-1">
                {countdown === 0 ? 'Departing today' : `${countdown} days to go`}
              </Badge>
            )}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="sticky top-16 z-30 mt-6 border-b border-ds-line bg-ds-surface-raised/95 backdrop-blur-xl">
        <div className="shell flex gap-1 overflow-x-auto no-scrollbar">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              aria-current={tab === item.id ? 'page' : undefined}
              className={cx(
                'shrink-0 border-b-2 px-3.5 py-3 text-[0.875rem] font-semibold transition-colors',
                tab === item.id ? 'border-ds-primary text-ds-ink' : 'border-transparent text-ds-ink-muted hover:text-ds-ink',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="shell py-6 md:py-8">
        {tab === 'chat' && (
          <div className="grid gap-8 lg:grid-cols-[1fr_18rem]">
            <div className="flex min-h-[32rem] flex-col overflow-hidden rounded-ds-lg border border-ds-line bg-ds-surface-raised">
              {/* Pinned */}
              {conversation.pinned.length > 0 && (
                <div className="border-b border-ds-line bg-ds-coral-soft/50 p-4">
                  {conversation.pinned.map((message) => (
                    <div key={message.id} className="flex gap-3">
                      <Icon.pin size={15} className="mt-0.5 shrink-0 text-ds-coral-ink" />
                      <div className="min-w-0">
                        <p className="text-[0.6875rem] font-bold uppercase tracking-wider text-ds-coral-ink">
                          Pinned by {message.author.name}
                        </p>
                        <p className="mt-1 text-[0.875rem] leading-relaxed text-ds-ink">{message.body}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Messages */}
              <div
                ref={scrollRef}
                onScroll={(event) => {
                  const element = event.currentTarget;
                  atBottomRef.current =
                    element.scrollHeight - element.scrollTop - element.clientHeight < 80;
                }}
                className="flex-1 space-y-5 overflow-y-auto p-4 md:p-6"
                style={{ maxHeight: '60vh' }}
              >
                {messages.length === 0 && outbox.items.length === 0 ? (
                  <div className="flex h-full items-center justify-center py-16 text-center">
                    <div>
                      <Icon.chat size={30} className="mx-auto text-ds-ink-muted" />
                      <p className="mt-4 text-[0.9375rem] font-semibold">No messages yet</p>
                      <p className="mt-1.5 text-[0.875rem] text-ds-ink-muted">
                        Say hello — you are travelling with these people.
                      </p>
                    </div>
                  </div>
                ) : (
                  grouped.map(([day, items]) => (
                    <div key={day}>
                      <div className="my-4 flex items-center gap-3">
                        <hr className="flex-1 border-0 border-t border-ds-line" />
                        <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-ds-ink-muted">
                          {day}
                        </span>
                        <hr className="flex-1 border-0 border-t border-ds-line" />
                      </div>
                      <div className="space-y-4">
                        {items.map((message) => (
                          <MessageRow
                            key={message.id}
                            message={message}
                            mine={message.author.id === user?.id}
                            canModerate={conversation.canModerate}
                            onAction={(action) => void moderate(message, action)}
                          />
                        ))}
                      </div>
                    </div>
                  ))
                )}
                <PendingBubbles items={outbox.items} onRetry={outbox.retry} onDiscard={outbox.discard} />
              </div>

              {notice && <p className="border-t border-ds-line bg-ds-surface-sunken px-4 py-2 text-[0.8125rem] text-ds-ink">{notice}</p>}
              {/* Composer */}
              {conversation.readOnly ? (
                <div className="border-t border-ds-line p-4">
                  <Note>This group has been archived after the trip. You can still read its history, but no new messages can be sent.</Note>
                </div>
              ) : conversation.canPost ? (
                <form onSubmit={send} className="border-t border-ds-line p-3 md:p-4">
                  {conversation.viewerIsOrganizer && (
                    <label className="mb-2.5 inline-flex cursor-pointer items-center gap-2 text-[0.8125rem] font-medium text-ds-ink-muted">
                      <input
                        type="checkbox"
                        checked={announcement}
                        onChange={(event) => setAnnouncement(event.target.checked)}
                        className="h-4 w-4 accent-[var(--ds-primary)]"
                      />
                      Post as an announcement — everyone gets notified
                    </label>
                  )}
                  <div className="flex items-end gap-2">
                    <label className="inline-flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center rounded-full border border-ds-line-strong text-ds-ink-muted hover:border-ds-primary" aria-label="Share a photo or PDF" title="Share a photo or PDF">
                      {uploading ? '…' : '📎'}
                      <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" disabled={uploading} onChange={(event) => { const file = event.target.files?.[0]; if (file) void share(file); event.target.value = ''; }} />
                    </label>
                    <textarea
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={(event) => {
                        // Enter sends, Shift+Enter breaks the line.
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          void send(event as unknown as React.FormEvent);
                        }
                      }}
                      rows={1}
                      placeholder={
                        announcement ? 'Write an announcement for the group…' : 'Write a message…'
                      }
                      className="max-h-32 min-h-12 flex-1 resize-none rounded-[var(--radius-field)] border border-ds-line-strong bg-ds-surface-raised px-3.5 py-3 text-[0.9375rem] leading-snug focus:border-ds-primary focus:outline-none focus:ring-4 focus:ring-ds-primary/10"
                    />
                    <Button
                      type="submit"
                      disabled={draft.trim().length === 0}
                      className="shrink-0"
                      variant="primary"
                    >
                      Send
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="border-t border-ds-line p-4">
                  <Note>
                    You have read access to this group for moderation. Only travellers on this departure and
                    the organizer can post.
                  </Note>
                </div>
              )}
            </div>

            {/* Group context */}
            <aside className="space-y-5">
              <Card className="p-5">
                <h2 className="text-[0.8125rem] font-bold tracking-tight">This departure</h2>
                <dl className="mt-4 space-y-3 text-[0.8125rem]">
                  <div>
                    <dt className="text-ds-ink-muted">Dates</dt>
                    <dd className="mt-0.5 font-semibold">
                      {dateRange(conversation.departure.startDate, conversation.departure.endDate)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ds-ink-muted">Travellers</dt>
                    <dd className="mt-0.5 font-semibold">
                      {conversation.departure.seatsBooked} of {conversation.departure.capacity}
                    </dd>
                  </div>
                </dl>
                <ButtonLink
                  href={`/travel/${conversation.tripSlug}`}
                  variant="secondary"
                  size="sm"
                  full
                  className="mt-5"
                >
                  Trip details
                </ButtonLink>
                <p className="mt-4 text-[0.75rem] text-ds-ink-muted">{live ? '● Live — new messages appear instantly' : '○ Reconnecting — messages still arrive every few seconds'}</p>
                {conversation.canModerate && (
                  <button
                    type="button"
                    onClick={async () => {
                      const archive = !conversation.archivedAt;
                      if (!(await askConfirm(archive ? 'Archive this group? It becomes read-only; history is kept.' : 'Reopen this group?'))) return;
                      await api.post(`/conversations/${params.id}/archive`, { archive });
                      await reloadDetail();
                    }}
                    className="mt-3 text-[0.8125rem] font-semibold text-ds-ink-muted underline"
                  >
                    {conversation.archivedAt ? 'Reopen group' : 'Archive group (read-only)'}
                  </button>
                )}
              </Card>

              <Card className="p-5">
                <h2 className="text-[0.8125rem] font-bold tracking-tight">
                  Members ({conversation.members.length})
                </h2>
                <ul className="mt-4 space-y-3">
                  {conversation.members.slice(0, 8).map((member) => (
                    <li key={member.id} className="flex items-center gap-3">
                      <Avatar name={member.name} src={member.avatarUrl} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[0.8125rem] font-semibold">{member.name}</p>
                        {member.country && (
                          <p className="truncate text-[0.75rem] text-ds-ink-muted">{member.country}</p>
                        )}
                      </div>
                      {member.role === 'ORGANIZER' && <Badge tone="primary">Organizer</Badge>}
                    </li>
                  ))}
                </ul>
                {conversation.members.length > 8 && (
                  <button
                    type="button"
                    onClick={() => setTab('members')}
                    className="mt-4 text-[0.8125rem] font-semibold text-ds-ink hover:underline"
                  >
                    See all {conversation.members.length} members
                  </button>
                )}
              </Card>
            </aside>
          </div>
        )}

        {tab === 'overview' && trip && (
          <div className="mx-auto max-w-3xl space-y-6">
            <h2 className="text-h2">{trip.title}</h2>
            <p className="text-[0.9375rem] leading-relaxed text-ds-ink">{trip.summary}</p>
            <Card className="p-6">
              <dl className="grid gap-3 text-[0.875rem] sm:grid-cols-2">
                {[
                  ['Destination', trip.destination],
                  ['Departs', trip.departureCity],
                  ['Meeting point', trip.meetingPoint],
                  ['Accommodation', trip.accommodation],
                  ['Transport', trip.transport],
                ].filter(([, value]) => value).map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-ds-ink-muted">{label}</dt>
                    <dd className="mt-0.5 font-semibold">{value}</dd>
                  </div>
                ))}
              </dl>
            </Card>
            {trip.includes.length > 0 && (
              <Card className="p-6">
                <h3 className="text-[0.9375rem] font-bold tracking-tight">What&rsquo;s included</h3>
                <ul className="mt-4 space-y-2.5">
                  {trip.includes.map((item) => (
                    <li key={item} className="flex gap-3 text-[0.875rem] text-ds-ink">
                      <Icon.check size={16} className="mt-0.5 shrink-0 text-ds-primary-strong" />
                      {item}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            {trip.toConfirm.length > 0 && (
              <Note>Still being confirmed: {trip.toConfirm.join(' ')}</Note>
            )}
          </div>
        )}

        {tab === 'members' && (
          <div className="mx-auto max-w-3xl">
            <h2 className="text-h2">Who&rsquo;s coming</h2>
            <p className="mt-2 text-[0.9375rem] text-ds-ink-muted">
              {conversation.members.length} people on this departure. Only names, photos and countries are
              shared here — nothing else from anyone&rsquo;s account.
            </p>
            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              {conversation.members.map((member) => (
                <Card key={member.id} className="flex items-center gap-4 p-4">
                  <Avatar name={member.name} src={member.avatarUrl} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[0.9375rem] font-bold tracking-tight">{member.name}</p>
                    <p className="truncate text-[0.8125rem] text-ds-ink-muted">
                      {member.country ?? 'Traveller'} · joined {formatDate(member.joinedAt)}
                    </p>
                  </div>
                  {member.role === 'ORGANIZER' && <Badge tone="primary">Organizer</Badge>}
                  {conversation.canModerate && member.id !== user?.id && member.role !== 'ORGANIZER' && (
                    <button
                      type="button"
                      onClick={async () => {
                        const reason = (await askText(`Remove ${member.name} from this group? Give the reason (kept in the audit log).`));
                        if (!reason) return;
                        try {
                          await api.post(`/conversations/${params.id}/members/${member.id}/remove`, { reason });
                          await reloadDetail();
                        } catch (caught) {
                          setNotice(caught instanceof ApiError ? caught.message : 'Could not remove.');
                        }
                      }}
                      className="text-xs font-semibold text-ds-danger underline"
                    >
                      Remove
                    </button>
                  )}
                </Card>
              ))}
            </div>
          </div>
        )}

        {tab === 'itinerary' && trip && (
          <div className="mx-auto max-w-3xl">
            <h2 className="text-h2">Day by day</h2>
            {trip.itinerary.length === 0 && <p className="mt-4 text-ds-ink-muted">The itinerary has not been added yet.</p>}
            <ol className="mt-8 space-y-6">
              {trip.itinerary.map((day) => (
                <li key={day.dayNumber} className="rounded-[var(--radius-card)] border border-ds-line bg-ds-surface-raised p-6">
                  <p className="text-[0.6875rem] font-bold uppercase tracking-wider text-ds-ink-muted">
                    Day {day.dayNumber}{day.label ? ` · ${day.label}` : ''}
                  </p>
                  <h3 className="mt-1.5 text-[1.0625rem] font-bold tracking-tight">{day.title}</h3>
                  {day.summary && <p className="mt-2 text-[0.875rem] text-ds-ink-muted">{day.summary}</p>}
                  <ul className="mt-4 space-y-2">
                    {day.stops.map((stop, index) => (
                      <li key={index} className="flex gap-3 text-[0.875rem] text-ds-ink">
                        <span className="mt-[0.5rem] h-1 w-1 shrink-0 rounded-full bg-line-strong" />
                        <span><strong className="text-ds-ink">{stop.name}</strong>{stop.detail ? ` — ${stop.detail}` : ''}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          </div>
        )}

        {tab === 'documents' && (
          <div className="mx-auto max-w-3xl">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-h2">Documents & photos</h2>
              {conversation.canPost && (
                <label className="inline-flex h-10 cursor-pointer items-center rounded-full bg-ds-primary px-4 text-sm font-bold text-ds-primary-ink">
                  {uploading ? 'Uploading…' : 'Share a file'}
                  <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" disabled={uploading} onChange={(event) => { const file = event.target.files?.[0]; if (file) void share(file); event.target.value = ''; }} />
                </label>
              )}
            </div>
            {conversation.documents.length === 0 ? (
              <p className="mt-6 text-ds-ink-muted">Nothing shared yet. Kit lists, permits, tickets and photos shared in the chat appear here.</p>
            ) : (
              <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                {conversation.documents.map((message) => (
                  <li key={message.id} className="rounded-xl border border-ds-line bg-ds-surface-raised p-4">
                    <a href={message.attachments[0]} target="_blank" rel="noreferrer noopener" className="font-semibold text-ds-ink underline">{message.kind === 'IMAGE' ? '🖼️' : '📄'} {message.body}</a>
                    <p className="mt-1 text-xs text-ds-ink-muted">Shared by {message.author.name} · {timeAgo(message.createdAt)}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </GroupFrame>
  );
}

/* -------------------------------------------------------------------------- */

function MessageRow({ message, mine, canModerate, onAction }: { message: MessageDto; mine: boolean; canModerate: boolean; onAction: (action: 'report' | 'remove' | 'pin') => void }) {
  if (message.kind === 'SYSTEM') {
    return (
      <p className="text-center text-[0.8125rem] italic leading-relaxed text-ds-ink-muted">{message.body}</p>
    );
  }

  const isAnnouncement = message.kind === 'ANNOUNCEMENT';

  return (
    <div className={cx('flex gap-3', mine && 'flex-row-reverse')}>
      <Avatar name={message.author.name} src={message.author.avatarUrl} size="sm" className="mt-0.5" />

      <div className={cx('min-w-0 max-w-[80%]', mine && 'items-end text-right')}>
        <div className={cx('flex items-center gap-2', mine && 'flex-row-reverse')}>
          <span className="text-[0.8125rem] font-bold">{mine ? 'You' : message.author.name}</span>
          {message.author.isOrganizer && <Badge tone="primary">Organizer</Badge>}
          <span className="text-[0.6875rem] text-ds-ink-muted">{timeAgo(message.createdAt)}</span>
        </div>

        <div
          className={cx(
            'mt-1.5 inline-block rounded-[var(--radius-card)] px-4 py-2.5 text-left text-[0.9375rem] leading-relaxed',
            isAnnouncement
              ? 'border border-ds-line bg-ds-coral-soft text-ds-ink'
              : mine
                ? 'bg-ds-primary text-ds-primary-ink'
                : 'bg-ds-surface-sunken text-ds-ink',
          )}
        >
          {isAnnouncement && (
            <p className="mb-1.5 text-[0.6875rem] font-bold uppercase tracking-wider text-ds-coral-ink">
              Announcement
            </p>
          )}
          {message.kind === 'IMAGE' && message.attachments[0] ? (
            <a href={message.attachments[0]} target="_blank" rel="noreferrer noopener">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={message.attachments[0]} alt={message.body} className="max-h-64 rounded-lg" />
            </a>
          ) : message.kind === 'DOCUMENT' && message.attachments[0] ? (
            <a href={message.attachments[0]} target="_blank" rel="noreferrer noopener" className="font-semibold underline">📄 {message.body}</a>
          ) : (
            <p className="whitespace-pre-wrap">{message.body}</p>
          )}
        </div>
        <div className={cx('mt-1 flex gap-3 text-[0.6875rem] font-semibold text-ds-ink-muted', mine && 'justify-end')}>
          {!mine && <button type="button" onClick={() => onAction('report')} className="hover:text-ds-danger">Report</button>}
          {canModerate && <button type="button" onClick={() => onAction('pin')} className="hover:text-ds-ink">{message.pinned ? 'Unpin' : 'Pin'}</button>}
          {(canModerate || mine) && <button type="button" onClick={() => onAction('remove')} className="hover:text-ds-danger">Remove</button>}
        </div>
      </div>
    </div>
  );
}

function groupByDay(messages: MessageDto[]): [string, MessageDto[]][] {
  const groups = new Map<string, MessageDto[]>();
  for (const message of messages) {
    const date = new Date(message.createdAt);
    const today = new Date();
    const yesterday = new Date(Date.now() - 86_400_000);

    let key: string;
    if (date.toDateString() === today.toDateString()) key = 'Today';
    else if (date.toDateString() === yesterday.toDateString()) key = 'Yesterday';
    else key = formatDate(date, 'long');

    const existing = groups.get(key);
    if (existing) existing.push(message);
    else groups.set(key, [message]);
  }
  return [...groups.entries()];
}

/** A plain raised panel in the design-system tokens (follows light and dark). */
function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cx('rounded-ds-lg border border-ds-line bg-ds-surface-raised', className)}>{children}</div>;
}

/** A short neutral notice. */
function Note({ children }: { children: React.ReactNode }) {
  return <p role="status" className="rounded-ds-md bg-ds-surface-sunken px-4 py-3 text-[0.875rem] text-ds-ink">{children}</p>;
}

function GroupFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-ds-surface text-ds-ink">
      <header className="sticky top-0 z-40 border-b border-ds-line bg-ds-surface-raised/95 backdrop-blur-xl">
        <div className="shell flex h-16 items-center justify-between">
          <Link href="/" aria-label="Enhakkore — home">
            <Logo size="sm" />
          </Link>
          <Link
            href="/account/groups"
            className="text-[0.875rem] font-semibold text-ds-ink-muted transition-colors hover:text-ds-ink"
          >
            All groups
          </Link>
        </div>
      </header>
      <main id="main">{children}</main>
    </div>
  );
}
