'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { MemberSheet, type SheetMember } from '@/components/chat/Sheets';
import { Avatar, Badge, ButtonLink, DsIcon, EmptyState, Skeleton, type DsBadgeTone } from '@/components/ds';

/**
 * One inbox for every conversation: personal messages, communities and their
 * groups, events, activities, study groups, gaming chats and trip groups.
 * It only lists and links: each chat opens in the existing chat screen, so
 * there is still one messaging system underneath.
 */

interface FriendRequest { id: string; member: { id: string; name: string; username: string | null; avatarUrl: string | null } }
interface Found { id: string; name: string; username: string | null; avatarUrl: string | null; city: string | null; country: string | null; headline: string | null }

interface Row {
  key: string;
  kind: 'PERSONAL' | 'GROUP';
  title: string;
  href: string;
  image: string | null;
  initials: string;
  preview: string;
  at: string | null;
  unread: number;
  section: string | null;
  tag: string;
  request?: boolean;
  username?: string | null;
  muted?: boolean;
  memberId?: string;
  conversationId?: string;
  /** Gaming chats: GUILD | TOURNAMENT | COMPETITION | MATCH | COMMUNITY | SESSION. */
  gamingKind?: string;
  subjectType?: string;
  subjectId?: string;
  /** Which tab a group chat belongs to: Communities, or Activities & Events. */
  bucket?: 'COMMUNITY' | 'ACTIVITY';
  /** Activities & Events: type badge, when it starts, and where it is in its life. */
  badge?: string;
  startsAt?: string | null;
  lifecycle?: string | null;
  archived?: boolean;
}

interface Direct { id: string; member: { id: string; name: string; username: string | null; avatarUrl: string | null }; muted?: boolean; incomingRequest: boolean; unread: number; lastMessage: { mine: boolean; preview: string; createdAt: string } | null; updatedAt: string }
interface GroupChat { id: string | null; subjectType: string; subjectId: string; category: string; section: string | null; image: string | null; gaming: boolean; game: string | null; archived: boolean; title: string; unreadCount: number; lastMessage: { body: string; createdAt: string; author: { name: string } } | null; lifecycle?: string | null; startsAt?: string | null; readOnly?: boolean; lastAuthor?: string | null }
interface TripGroup { id: string; title: string; heroImage: string | null; unreadCount: number; lastMessage: { body: string; createdAt: string; author: { name: string } } | null }

const KIND: Record<string, string> = { ACTIVITY: 'Activity', EVENT: 'Event', COMMUNITY: 'Community', STUDY_GROUP: 'Study group', TEAM: 'Team', GUILD: 'Guild', TOURNAMENT: 'Tournament', GAMING_TEMP: 'Gaming', MATCH: 'Match', COMPETITION: 'Competition', SESSION: 'Gaming session', INVITE: 'Invitation', GROUP: 'Group' };
/** Older section keys, folded into the six Experiences categories. */
const SECTION: Record<string, string> = { PARTIES: 'NIGHTLIFE', OUTDOOR: 'SPORTS', COMMUNITIES: 'OTHER' };

const TABS = [
  { key: 'personal', label: 'Personal' },
  { key: 'communities', label: 'Communities' },
  { key: 'activities', label: 'Activities & Events' },
  { key: 'requests', label: 'Requests' },
] as const;

/** Communities and the groups inside them; everything with a date (activities, events, invitations, gaming sessions, matches, trips) goes under Activities & Events. */
const COMMUNITY_SUBJECTS = new Set(['COMMUNITY', 'GAMING_GROUP']);
const BADGE: Record<string, string> = { ACTIVITY: 'Activity', EVENT: 'Event', GATHERING: 'Invitation', TOURNAMENT: 'Tournament', GAMING_SESSION: 'Gaming session', GAME_INVITE: 'Gaming', GAME_MATCH: 'Match' };
const LIFECYCLE: Record<string, string> = { UPCOMING: 'Upcoming', ONGOING: 'Happening now', COMPLETED: 'Ended', CANCELLED: 'Cancelled', ARCHIVED: 'Archived' };

function dateLine(r: { startsAt?: string | null; lifecycle?: string | null; archived?: boolean }) {
  if (r.archived) return 'You left · read-only';
  const status = r.lifecycle ? LIFECYCLE[r.lifecycle] : null;
  const date = r.startsAt ? new Date(r.startsAt).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : null;
  return [date, status].filter(Boolean).join(' · ');
}

function when(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const days = Math.floor((now.getTime() - d.getTime()) / 86_400_000);
  if (days < 1) return 'Yesterday';
  if (days < 7) return d.toLocaleDateString('en-GB', { weekday: 'short' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '•';


interface MyCommunity { id: string; slug: string; name: string; image: string | null; logo?: string | null; members: number; groups: number; official: boolean }

const ICON = 'inline-flex h-11 w-11 items-center justify-center rounded-full text-ds-ink transition-colors hover:bg-ds-surface-sunken';

export function ChatsInbox() {
  const { status, user } = useSession();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [requests, setRequests] = useState<Row[]>([]);
  const [friendReqs, setFriendReqs] = useState<FriendRequest[]>([]);
  const [answering, setAnswering] = useState<string | null>(null);
  const [reqNote, setReqNote] = useState('');
  const router = useRouter();
  const [communities, setCommunities] = useState<MyCommunity[] | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('personal');
  const [section, setSection] = useState('');
  const [gamingKind, setGamingKind] = useState('');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Found[] | null>(null);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [person, setPerson] = useState<SheetMember | null>(null);
  // Find anyone on Enhakkore by name or @username, worldwide (people who hide their profile are not listed).
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setFound(null); return; }
    let live = true;
    const t = setTimeout(() => {
      api.get<{ items: Found[] }>(`/social/players?q=${encodeURIComponent(term)}`)
        .then((r) => { if (live) { setSearchNote(null); setFound(r.items); } })
        // Without a valid date of birth the server refuses people search (age safety) and says why.
        .catch((e) => { if (live) { setSearchNote(e instanceof ApiError && e.code === 'dob_required' ? e.message : null); setFound([]); } });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  const [unreadNotes, setUnreadNotes] = useState(0);

  // Saved inbox for this tab session: shown at once on a revisit, then refreshed in the background.
  // sessionStorage (not localStorage), so message previews do not outlive the browser tab.
  const cacheKey = status === 'authenticated' && user?.id ? `enh.chats.inbox.v1:${user.id}` : null;
  useEffect(() => {
    if (!cacheKey) return;
    try {
      const raw = window.sessionStorage.getItem(cacheKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as { rows?: Row[]; requests?: Row[]; friendReqs?: FriendRequest[]; communities?: MyCommunity[] | null };
      if (Array.isArray(saved.rows)) setRows((current) => current ?? saved.rows!);
      if (Array.isArray(saved.requests)) setRequests((current) => (current.length ? current : saved.requests!));
      if (Array.isArray(saved.friendReqs)) setFriendReqs((current) => (current.length ? current : saved.friendReqs!));
      if (Array.isArray(saved.communities)) setCommunities((current) => current ?? saved.communities!);
    } catch { /* private mode or bad JSON: load normally */ }
  }, [cacheKey]);
  useEffect(() => {
    if (!cacheKey || rows === null) return;
    try { window.sessionStorage.setItem(cacheKey, JSON.stringify({ rows, requests, friendReqs, communities })); } catch { /* storage full or blocked */ }
  }, [cacheKey, rows, requests, friendReqs, communities]);

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get('tab');
    // Older links: ?tab=groups / ?tab=all → Communities and groups.
    if (t === 'groups' || t === 'communities') setTab('communities');
    else if (t === 'activities' || t === 'events') setTab('activities');
    else if (t === 'requests') setTab('requests');
    // /chats?section=GAMING&kind=GUILD — the Gaming Hub's "Gaming Chats" opens here.
    if (sp.get('section')) { setSection(sp.get('section')!.toUpperCase()); setTab('communities'); }
    if (sp.get('kind')) setGamingKind(sp.get('kind')!.toUpperCase());
  }, []);

  useEffect(() => {
    if (status !== 'authenticated') return;
    let live = true;
    void api.get<{ unread: number }>('/me/notifications?tab=unread').then((r) => live && setUnreadNotes(r.unread ?? 0)).catch(() => undefined);
    void api.get<{ items: MyCommunity[] }>('/community/xp/my-communities').then((r) => live && setCommunities(r.items)).catch(() => live && setCommunities([]));
    const load = async () => {
      const [direct, pending, groups, trips, friends] = await Promise.all([
        api.get<{ items: Direct[] }>('/messages?box=all').catch(() => ({ items: [] as Direct[] })),
        api.get<{ items: Direct[] }>('/messages?box=requests').catch(() => ({ items: [] as Direct[] })),
        api.get<{ items: GroupChat[] }>('/experience-chats').catch(() => ({ items: [] as GroupChat[] })),
        api.get<{ items: TripGroup[] }>('/conversations').catch(() => ({ items: [] as TripGroup[] })),
        api.get<{ incoming: FriendRequest[] }>('/social/friends').catch(() => null),
      ]);
      const personal = (d: Direct, request = false): Row => ({ key: `d-${d.id}`, kind: 'PERSONAL', title: d.member.name, href: `/account/messages/${d.id}`, image: d.member.avatarUrl, initials: initialsOf(d.member.name), preview: d.lastMessage ? `${d.lastMessage.mine ? 'You: ' : ''}${d.lastMessage.preview}` : request ? 'Wants to message you' : 'Say hello', at: d.lastMessage?.createdAt ?? d.updatedAt, unread: d.unread, section: null, tag: 'Personal', request, username: d.member.username, muted: !!d.muted, memberId: d.member.id, conversationId: d.id });
      const all: Row[] = [
        ...direct.items.map((d) => personal(d)),
        ...groups.items.map((g) => {
          const sec = g.gaming ? 'GAMING' : g.section ? SECTION[g.section] ?? g.section : null;
          return {
            key: `g-${g.subjectType}-${g.subjectId}`,
            kind: 'GROUP' as const,
            title: g.title,
            href: g.id ? `/account/chats/${g.id}` : `/account/chats/open?type=${g.subjectType}&id=${g.subjectId}`,
            image: g.image,
            initials: initialsOf(g.title),
            // The sender as the chat shows them (@username, or first name), never a full name.
            preview: g.lastMessage ? `${g.lastAuthor ?? g.lastMessage.author.name}: ${g.lastMessage.body}` : g.archived ? 'You left this chat' : 'No messages yet',
            at: g.lastMessage?.createdAt ?? null,
            unread: g.unreadCount,
            section: sec,
            tag: [g.game, KIND[g.category] ?? 'Group'].filter(Boolean).join(' · '),
            subjectType: g.subjectType,
            subjectId: g.subjectId,
            bucket: COMMUNITY_SUBJECTS.has(g.subjectType) ? 'COMMUNITY' as const : 'ACTIVITY' as const,
            badge: BADGE[g.subjectType] ?? KIND[g.category] ?? 'Group',
            startsAt: g.startsAt ?? null,
            lifecycle: g.lifecycle ?? null,
            archived: g.archived,
            gamingKind: g.gaming ? ({ GAMING_GROUP: g.category === 'TEAM' ? 'COMMUNITY' : 'GUILD', TOURNAMENT: 'TOURNAMENT', GAME_MATCH: g.category === 'COMPETITION' ? 'COMPETITION' : 'MATCH', COMMUNITY: 'COMMUNITY', GAMING_SESSION: 'SESSION', GAME_INVITE: 'SESSION' } as Record<string, string>)[g.subjectType] : undefined,
          };
        }),
        ...trips.items.map((t) => ({ key: `t-${t.id}`, kind: 'GROUP' as const, title: t.title, href: `/account/groups/${t.id}`, image: t.heroImage, initials: initialsOf(t.title), preview: t.lastMessage ? `${t.lastMessage.author.name}: ${t.lastMessage.body}` : 'Trip group', at: t.lastMessage?.createdAt ?? null, unread: t.unreadCount, section: 'TRAVEL', tag: 'Trip group', bucket: 'ACTIVITY' as const, badge: 'Trip' })),
      ];
      all.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
      if (!live) return;
      setRows(all);
      setRequests(pending.items.map((d) => personal(d, true)));
      if (friends) setFriendReqs(friends.incoming);
    };
    void load();
    // MessageBuzz hears the server's realtime "inbox changed" and passes it on.
    const onChange = () => void load();
    window.addEventListener('enh:inbox-changed', onChange);
    const timer = setInterval(() => void load(), 20_000);
    return () => {
      live = false;
      window.removeEventListener('enh:inbox-changed', onChange);
      clearInterval(timer);
    };
  }, [status]);

  // ✓ accepts: you become friends and your chat opens. ✗ declines: the request disappears (they are not told).
  async function answer(r: FriendRequest, accept: boolean) {
    setAnswering(r.id);
    setReqNote('');
    try {
      const res = await api.post<{ conversationId: string | null }>(`/social/friends/${r.id}/respond`, { accept });
      setFriendReqs((list) => list.filter((x) => x.id !== r.id));
      if (accept) {
        if (res.conversationId) router.push(`/account/messages/${res.conversationId}`);
        else setReqNote(`You and ${r.member.name} are friends. Find your chat under Personal.`);
      }
    } catch {
      setFriendReqs((list) => list.filter((x) => x.id !== r.id));
      setReqNote('That request is no longer open.');
    } finally { setAnswering(null); }
  }

  // Message requests: Accept moves the chat to Personal; Delete declines quietly; Block also stops them messaging you; Report goes to the safety team.
  async function handleRequest(r: Row, action: 'accept' | 'delete' | 'block' | 'report') {
    if (!r.conversationId) return;
    if (action === 'block' && !window.confirm(`Block ${r.title}? They will not be able to message you.`)) return;
    if (action === 'report' && !window.confirm(`Report ${r.title}'s request to the safety team? The request is removed from your list.`)) return;
    setAnswering(r.key);
    setReqNote('');
    try {
      if (action === 'report') await api.post(`/messages/${r.conversationId}/report`, { reason: 'Unwanted message request', block: false });
      if (action === 'block' && r.memberId) await api.post('/community/blocks', { userId: r.memberId });
      await api.post(`/messages/${r.conversationId}/respond`, { accept: action === 'accept' }).catch((error) => { if (action === 'accept') throw error; });
      setRequests((list) => list.filter((x) => x.key !== r.key));
      if (action === 'accept') {
        setRows((list) => [{ ...r, request: false, tag: 'Personal' }, ...(list ?? []).filter((x) => x.key !== r.key)]);
        setReqNote(`${r.title} is now in your Personal chats.`);
      } else setReqNote(action === 'block' ? `${r.title} is blocked and cannot message you.` : action === 'report' ? 'Thank you. The safety team will review it.' : 'Request deleted.');
    } catch {
      setReqNote('That did not go through. Check your connection and try again.');
    } finally { setAnswering(null); }
  }

  const needle = q.trim().toLowerCase();
  const match = (text: string) => !needle || text.toLowerCase().includes(needle);
  // A community's own chat is its announcements channel; it is shown on the community's row, not again below.
  const announcementsOf = useMemo(() => new Map((rows ?? []).filter((r) => r.subjectType === 'COMMUNITY' && r.subjectId).map((r) => [r.subjectId!, r])), [rows]);
  const communityIds = useMemo(() => new Set((communities ?? []).map((c) => c.id)), [communities]);
  const personalRows = (rows ?? []).filter((r) => r.kind === 'PERSONAL' && match(`${r.title} ${r.username ?? ''} ${r.preview}`));
  // A filtered view (e.g. Gaming Hub → Gaming chats) lists every matching group chat; otherwise Communities shows community groups only.
  const groupRows = (rows ?? []).filter((r) => r.kind === 'GROUP' && (section || r.bucket === 'COMMUNITY') && !(r.subjectId && communityIds.has(r.subjectId)) && (!section || r.section === section) && (section !== 'GAMING' || !gamingKind || r.gamingKind === gamingKind) && match(`${r.title} ${r.preview}`));
  // Activities & Events: one row per activity or event, never combined; most recent first.
  const activityRows = (rows ?? []).filter((r) => r.kind === 'GROUP' && r.bucket === 'ACTIVITY' && match(`${r.title} ${r.preview} ${r.badge ?? ''}`));
  const communityRows = (communities ?? []).filter((c) => !section && match(c.name));
  const requestRows = requests.filter((r) => match(`${r.title} ${r.username ?? ''} ${r.preview}`));
  const personalUnread = (rows ?? []).filter((r) => r.kind === 'PERSONAL').reduce((n, r) => n + r.unread, 0);
  const groupUnread = (rows ?? []).filter((r) => r.kind === 'GROUP' && r.bucket === 'COMMUNITY').reduce((n, r) => n + r.unread, 0);
  const activityUnread = (rows ?? []).filter((r) => r.kind === 'GROUP' && r.bucket === 'ACTIVITY').reduce((n, r) => n + r.unread, 0);

  if (status === 'loading') return <InboxSkeleton />;
  if (status !== 'authenticated') {
    return (
      <div className="min-h-[100svh] bg-ds-surface px-[var(--ds-gutter)] pt-[calc(env(safe-area-inset-top)+1rem)] text-ds-ink">
        <div className="mx-auto max-w-3xl">
          <h1 className="text-h2">Chats</h1>
          <EmptyState
            className="mt-10 rounded-ds-lg border border-ds-line bg-ds-surface-raised"
            icon={<DsIcon.chats size={22} />}
            title="Your conversations, in one place"
            body="Sign in to see your personal chats, communities and groups in one place."
            action={<ButtonLink href="/signin?next=/chats">Sign in</ButtonLink>}
          />
        </div>
      </div>
    );
  }

  const requestCount = requests.length + friendReqs.length;
  return (
    <div className="min-h-[100svh] bg-ds-surface text-ds-ink">
      <div className="mx-auto max-w-3xl">
        <header className="sticky top-0 z-30 border-b border-ds-line bg-ds-surface/95 px-[var(--ds-gutter)] pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] backdrop-blur-xl">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-h2">Chats</h1>
            <nav aria-label="Shortcuts" className="-mr-2 flex items-center">
              <Link href="/discovery" className={ICON} aria-label="Discover"><DsIcon.explore size={22} /></Link>
              <Link href="/account/notifications" className={`relative ${ICON}`} aria-label={unreadNotes ? `Notifications, ${unreadNotes} unread` : 'Notifications'}>
                <DsIcon.bell size={22} />
                {unreadNotes > 0 && <span className="absolute right-1 top-1 inline-flex h-[1.1rem] min-w-[1.1rem] items-center justify-center rounded-full bg-ds-coral px-1 text-[0.625rem] font-bold text-ds-on-accent ring-2 ring-ds-surface">{unreadNotes > 9 ? '9+' : unreadNotes}</span>}
              </Link>
              <Link href="/account" className={ICON} aria-label="My Account">
                <Avatar name={user?.name ?? 'Me'} src={user?.avatarUrl} size="xs" />
              </Link>
            </nav>
          </div>
          <label className="mt-2.5 flex h-11 items-center gap-2.5 rounded-full border border-ds-line bg-ds-surface-raised px-4 text-ds-ink-muted transition-colors focus-within:border-ds-primary focus-within:ring-2 focus-within:ring-ds-primary/20">
            <DsIcon.search size={19} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats or find people…" aria-label="Search chats or find people by name or username" className="h-full min-w-0 flex-1 bg-transparent text-[0.9375rem] text-ds-ink outline-none placeholder:text-ds-ink-muted focus-visible:outline-none" />
            {q && <button type="button" onClick={() => setQ('')} aria-label="Clear search" className="-mr-2 inline-flex h-9 w-9 items-center justify-center rounded-full hover:bg-ds-surface-sunken"><DsIcon.close size={16} /></button>}
          </label>
          {/* Scrolls sideways on small phones so no label is cut. */}
          <div role="tablist" aria-label="Chats" className="no-scrollbar -mx-1 mt-3 flex gap-1 overflow-x-auto rounded-full bg-ds-surface-sunken p-1">
            {TABS.map((t) => {
              const on = tab === t.key;
              const dot = t.key === 'requests' ? requestCount > 0 : t.key === 'personal' ? !on && personalUnread > 0 : t.key === 'activities' ? !on && activityUnread > 0 : !on && groupUnread > 0;
              return (
                <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => setTab(t.key)} data-tab={t.key} className={`relative inline-flex h-9 flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[0.8125rem] font-semibold transition-[background-color,color,box-shadow] duration-[var(--ds-dur-base)] ease-ds-standard ${on ? 'bg-ds-surface-raised text-ds-ink shadow-ds-1' : 'text-ds-ink-muted hover:text-ds-ink'}`}>
                  {t.label}
                  {t.key === 'requests' && requestCount > 0 ? (
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-ds-coral px-1 text-[0.6875rem] font-bold text-ds-on-accent">{requestCount}<span className="sr-only"> waiting</span></span>
                  ) : dot ? <span aria-hidden className="h-2 w-2 rounded-full bg-ds-primary" /> : null}
                </button>
              );
            })}
          </div>
        </header>

        <MemberSheet member={person} onClose={() => setPerson(null)} meId={user?.id} />
        <div className="px-[var(--ds-gutter)] pb-24 pt-3">
          {rows === null ? (
            <ul className="space-y-1 pt-2" aria-busy="true">{[0, 1, 2, 3, 4].map((i) => <li key={i} className="flex items-center gap-3 py-2.5"><Skeleton className="h-12 w-12 shrink-0" rounded="full" /><span className="flex-1 space-y-2"><Skeleton className="h-3.5 w-2/5" rounded="sm" /><Skeleton className="h-3 w-4/5" rounded="sm" /></span></li>)}</ul>
          ) : tab === 'personal' ? (
            <section>
              {found !== null && (
                <div className="mb-5">
                  <Head title="People on Enhakkore" />
                  {found.length ? (
                    <ul className="divide-y divide-ds-line">
                      {found.map((p) => (
                        <li key={p.id}>
                          <button type="button" onClick={() => setPerson({ id: p.id, name: p.name, username: p.username, avatarUrl: p.avatarUrl })} className={ROW}>
                            <Avatar name={p.name} src={p.avatarUrl} size="md" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[0.9375rem] font-semibold">{p.name}</span>
                              <span className="block truncate text-[0.8125rem] text-ds-ink-muted">{[p.username ? `@${p.username}` : null, [p.city, p.country].filter(Boolean).join(', ') || null].filter(Boolean).join(' · ')}</span>
                            </span>
                            <span className="inline-flex h-8 shrink-0 items-center rounded-full bg-ds-primary-soft px-3 text-xs font-semibold text-ds-primary-strong">View</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : searchNote ? (
                    <p className="py-4 text-center text-sm text-ds-ink-muted">{searchNote} <a href="/account/profile" className="font-semibold text-ds-primary-strong underline">Open my profile</a></p>
                  ) : <p className="py-4 text-center text-sm text-ds-ink-muted">No one found with that name or username.</p>}
                </div>
              )}
              <Head title="Personal chats" href="/account/messages" link="New message" />
              {personalRows.length ? <ul className="divide-y divide-ds-line">{personalRows.map((r) => <PersonRow key={r.key} r={r} />)}</ul> : (
                <Empty title={needle ? 'No chats match your search' : 'No personal chats yet'} body="Find people by name or @username in the search box above, add them as friends, and your chats appear here." href="/account/messages" cta="New message" />
              )}
            </section>
          ) : tab === 'activities' ? (
            <section data-testid="activities-tab">
              <Head title="Activities & Events" href="/" link="Find more" />
              {activityRows.length ? (
                <ul className="divide-y divide-ds-line">
                  {activityRows.map((r) => (
                    <li key={r.key}>
                      <Link href={r.href} className={ROW} data-testid="activity-chat-row">
                        <Thumb image={r.image} name={r.title} square />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-[0.9375rem] font-semibold">{r.title}</span>
                            <Time at={r.at} unread={r.unread} />
                          </span>
                          <span className="mt-1 flex items-center gap-1.5 text-[0.75rem]">
                            <Badge tone={BADGE_TONE[r.badge ?? ''] ?? 'neutral'} className="shrink-0">{r.badge}</Badge>
                            <span className="truncate text-ds-ink-muted">{dateLine(r)}</span>
                          </span>
                          <span className="mt-1 flex items-center justify-between gap-2">
                            <Preview text={r.preview} unread={r.unread} />
                            <Count n={r.unread} />
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <Empty title={needle ? 'No chats match your search' : 'No activity or event chats yet'} body="Join an activity or register for an event, and its group chat appears here. Each one has its own chat." href="/" cta="Find activities and events" />}
            </section>
          ) : tab === 'requests' ? (
            <section>
              <Head title="Friend requests" />
              {reqNote && <p role="status" className="mb-2 rounded-ds-md bg-ds-surface-sunken px-3 py-2 text-sm text-ds-ink">{reqNote}</p>}
              {friendReqs.length ? (
                <ul className="mb-6 divide-y divide-ds-line">
                  {friendReqs.filter((r) => match(`${r.member.name} ${r.member.username ?? ''}`)).map((r) => (
                    <li key={r.id} className="flex min-h-[4.25rem] items-center gap-3 py-2.5">
                      <Avatar name={r.member.name} src={r.member.avatarUrl} size="md" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[0.9375rem] font-semibold">{r.member.name}</span>
                        <span className="block truncate text-[0.8125rem] text-ds-ink-muted">{r.member.username ? `@${r.member.username} · ` : ''}wants to be friends</span>
                      </span>
                      <button type="button" disabled={answering === r.id} onClick={() => void answer(r, true)} aria-label={`Accept ${r.member.name}`} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ds-primary text-ds-primary-ink shadow-ds-1 transition-transform active:scale-95 disabled:opacity-50">
                        <DsIcon.check size={20} strokeWidth={2.6} />
                      </button>
                      <button type="button" disabled={answering === r.id} onClick={() => void answer(r, false)} aria-label={`Decline ${r.member.name}`} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-ds-line bg-ds-surface-raised text-ds-ink transition-transform active:scale-95 disabled:opacity-50">
                        <DsIcon.close size={18} strokeWidth={2.4} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="mb-6 text-sm text-ds-ink-muted">No friend requests right now.</p>}
              <Head title="Message requests" />
              {requestRows.length ? <ul className="divide-y divide-ds-line">{requestRows.map((r) => <RequestRow key={r.key} r={r} busy={answering === r.key} onAct={(a) => void handleRequest(r, a)} />)}</ul> : <Empty title="No message requests" body="When someone you don't follow messages you, it waits here until you accept." />}
            </section>
          ) : (
            <section>
              {section ? (
                <div className="mb-3 flex items-center gap-2 text-sm">
                  <span className="inline-flex h-9 items-center gap-1.5 rounded-full bg-ds-primary-soft px-3.5 font-semibold text-ds-primary-strong"><DsIcon.check size={15} strokeWidth={2.2} />{section === 'GAMING' ? 'Gaming chats' : 'Filtered'}{gamingKind ? ` · ${gamingKind.toLowerCase()}` : ''}</span>
                  <button type="button" onClick={() => { setSection(''); setGamingKind(''); }} className="inline-flex h-9 items-center rounded-full border border-ds-line bg-ds-surface-raised px-3.5 font-semibold text-ds-ink hover:border-ds-line-strong">Show all</button>
                </div>
              ) : (
                <>
                  <Head title={`My communities (${communities?.length ?? 0})`} href="/experiences/communities" link="Find more" />
                  {communities === null ? (
                    <ul className="space-y-1" aria-busy="true">{[0, 1].map((i) => <li key={i} className="flex items-center gap-3 py-2.5"><Skeleton className="h-12 w-12 shrink-0" rounded="full" /><Skeleton className="h-4 w-1/2" rounded="sm" /></li>)}</ul>
                  ) : communityRows.length ? (
                    <ul className="divide-y divide-ds-line">
                      {communityRows.map((c) => {
                        const chat = announcementsOf.get(c.id);
                        return (
                          <li key={c.id}>
                            {/* Opens the community's home inside Chats. */}
                            <Link href={`/chats/c/${c.slug}`} className={ROW}>
                              <Thumb image={c.logo ?? c.image} name={c.name} square />
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5">
                                  <span className="truncate text-[0.9375rem] font-semibold">{c.name}</span>
                                  {c.official && <Badge tone="primary" className="shrink-0">Official</Badge>}
                                </span>
                                <span className="block truncate text-[0.8125rem] text-ds-ink-muted">{c.members.toLocaleString()} {c.members === 1 ? 'member' : 'members'}{c.groups ? ` · ${c.groups} ${c.groups === 1 ? 'group' : 'groups'}` : ''}</span>
                              </span>
                              {chat?.unread ? (
                                <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-ds-primary px-1.5 text-xs font-bold text-ds-primary-ink">{chat.unread > 99 ? '99+' : chat.unread}<span className="sr-only"> new announcements</span></span>
                              ) : <DsIcon.chevronRight size={20} className="shrink-0 text-ds-ink-muted" />}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  ) : <Empty title={needle ? 'No communities match your search' : 'You haven’t joined a community yet'} body="Join a community to get its announcements, chats and groups here." href="/experiences/communities" cta="Find communities" />}
                </>
              )}

              {(groupRows.length > 0 || section) && (
                <div className={section ? '' : 'mt-6'}>
                  <Head title={section ? 'Chats' : 'Groups'} />
                  {groupRows.length ? (
                    <ul className="divide-y divide-ds-line">
                      {groupRows.map((r) => (
                        <li key={r.key}>
                          <Link href={r.href} className={ROW}>
                            <Thumb image={r.image} name={r.title} square />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-baseline justify-between gap-2">
                                <span className="truncate text-[0.9375rem] font-semibold">{r.title}</span>
                                <Time at={r.at} unread={r.unread} />
                              </span>
                              <span className="mt-0.5 flex items-center gap-1.5 text-[0.8125rem] text-ds-ink-muted">
                                <DsIcon.chats size={14} className="shrink-0" />
                                <span className="shrink-0">{r.tag}</span>
                                <span aria-hidden>·</span>
                                {r.unread ? <><b className="font-semibold text-ds-ink">{r.unread} new</b><span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-ds-primary" /></> : <span className="truncate">{r.preview}</span>}
                              </span>
                            </span>
                            <DsIcon.chevronRight size={20} className="shrink-0 text-ds-ink-muted" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : <Empty title="No chats here yet" body="Join a group and its chat appears here." href="/experiences/communities" cta="Find communities" />}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

const ROW = '-mx-2 flex min-h-[4.5rem] w-[calc(100%+1rem)] items-center gap-3 rounded-ds-md px-2 py-2.5 text-left transition-colors hover:bg-ds-surface-raised focus-visible:bg-ds-surface-raised';
const BADGE_TONE: Record<string, DsBadgeTone> = { Event: 'coral', Activity: 'sky', Trip: 'lavender', Invitation: 'citrus', Tournament: 'primary', Match: 'primary', Gaming: 'primary', 'Gaming session': 'primary' };

function InboxSkeleton() {
  return (
    <div className="min-h-[60svh] bg-ds-surface px-[var(--ds-gutter)] pt-[calc(env(safe-area-inset-top)+1rem)]" aria-busy="true">
      <div className="mx-auto max-w-3xl space-y-3">
        <Skeleton className="h-6 w-24" rounded="sm" />
        <Skeleton className="h-11 w-full" rounded="full" />
        <Skeleton className="h-11 w-full" rounded="full" />
      </div>
    </div>
  );
}

function Head({ title, href, link }: { title: string; href?: string; link?: string }) {
  return (
    <div className="mb-1 flex min-h-10 items-center justify-between gap-3">
      <h2 className="text-[0.9375rem] font-bold tracking-tight">{title}</h2>
      {href && link && <Link href={href} className="inline-flex min-h-10 items-center gap-1 text-[0.8125rem] font-semibold text-ds-primary-strong hover:underline">{link}<DsIcon.chevronRight size={15} /></Link>}
    </div>
  );
}

/** A person's or a group's picture, with the initials on a tint when there is none or it fails to load. */
function Thumb({ image, name, square }: { image: string | null; name: string; square?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [image]);
  if (!square) return <Avatar name={name} src={image} size="md" />;
  if (image && !failed) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img ref={(img) => { if (img && img.complete && img.naturalWidth === 0) setFailed(true); }} src={image} alt="" loading="lazy" onError={() => setFailed(true)} className="h-12 w-12 shrink-0 rounded-ds-md bg-ds-surface-sunken object-cover" />;
  }
  return <span aria-hidden className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-ds-md bg-ds-primary-soft text-[0.8125rem] font-bold text-ds-primary-strong">{initialsOf(name)}</span>;
}

function Time({ at, unread }: { at: string | null; unread: number }) {
  return <span className={`shrink-0 text-[0.75rem] ${unread ? 'font-semibold text-ds-primary-strong' : 'text-ds-ink-muted'}`}>{when(at)}</span>;
}
function Preview({ text, unread }: { text: string; unread: number }) {
  return <span className={`truncate text-[0.8125rem] ${unread ? 'font-medium text-ds-ink' : 'text-ds-ink-muted'}`}>{text}</span>;
}
function Count({ n }: { n: number }) {
  if (n <= 0) return null;
  return <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-ds-primary px-1.5 text-[0.6875rem] font-bold text-ds-primary-ink">{n > 99 ? '99+' : n}</span>;
}

function PersonRow({ r }: { r: Row }) {
  return (
    <li>
      <Link href={r.href} className={ROW}>
        <Thumb image={r.image} name={r.title} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="flex min-w-0 items-baseline gap-1.5">
              <span className="truncate text-[0.9375rem] font-semibold">{r.title}</span>
              {r.username && <span className="truncate text-[0.75rem] text-ds-ink-muted">@{r.username}</span>}
              {r.muted && <span title="Muted" aria-label="Muted" data-testid="muted" className="shrink-0 self-center text-ds-ink-muted"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M11 5 6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6" /></svg></span>}
            </span>
            <Time at={r.at} unread={r.unread} />
          </span>
          <span className="mt-0.5 flex items-center justify-between gap-2">
            <Preview text={r.preview} unread={r.unread} />
            <Count n={r.unread} />
          </span>
        </span>
      </Link>
    </li>
  );
}

function RequestRow({ r, busy, onAct }: { r: Row; busy: boolean; onAct: (action: 'accept' | 'delete' | 'block' | 'report') => void }) {
  const btn = 'inline-flex h-9 flex-1 items-center justify-center rounded-full px-3 text-[0.8125rem] font-semibold transition-colors disabled:opacity-50';
  return (
    <li className="py-3" data-testid="message-request">
      <Link href={r.href} className="flex items-center gap-3">
        <Thumb image={r.image} name={r.title} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.9375rem] font-semibold">{r.title}{r.username && <span className="ml-1.5 text-[0.75rem] font-normal text-ds-ink-muted">@{r.username}</span>}</span>
          <span className="block truncate text-[0.8125rem] text-ds-ink-muted">{r.preview}</span>
        </span>
        <span className="shrink-0 text-[0.75rem] text-ds-ink-muted">{when(r.at)}</span>
      </Link>
      <div className="mt-2.5 flex gap-2 pl-14">
        <button type="button" disabled={busy} onClick={() => onAct('accept')} className={`${btn} bg-ds-primary text-ds-primary-ink hover:bg-ds-primary-hover`}>Accept</button>
        <button type="button" disabled={busy} onClick={() => onAct('delete')} className={`${btn} border border-ds-line bg-ds-surface-raised text-ds-ink hover:border-ds-line-strong`}>Delete</button>
        <button type="button" disabled={busy} onClick={() => onAct('block')} className={`${btn} border border-ds-line bg-ds-surface-raised text-ds-danger hover:border-ds-line-strong`}>Block</button>
        <button type="button" disabled={busy} onClick={() => onAct('report')} className={`${btn} border border-ds-line bg-ds-surface-raised text-ds-ink hover:border-ds-line-strong`}>Report</button>
      </div>
    </li>
  );
}

function Empty({ title, body, href, cta }: { title: string; body: string; href?: string; cta?: string }) {
  return (
    <EmptyState
      className="my-4 rounded-ds-lg border border-dashed border-ds-line bg-ds-surface-raised/60"
      icon={<DsIcon.chats size={22} />}
      title={title}
      body={body}
      action={href && cta ? <ButtonLink href={href} size="sm">{cta}</ButtonLink> : undefined}
    />
  );
}
