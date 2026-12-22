'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { MemberSheet, type SheetMember } from '@/components/chat/Sheets';
import { CommunityTile, type CommunityTileData } from '@/components/xp/XpUI';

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

const PURPLE = 'bg-[radial-gradient(120%_90%_at_10%_0%,#1a2030_0%,#111521_45%,#07090f_100%)]';
const ICON = 'inline-flex h-11 w-11 items-center justify-center rounded-full text-white/90 hover:bg-white/10 hover:text-white';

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

  if (status === 'loading') return <div className={`th-bar min-h-[60svh] ${PURPLE}`} />;
  if (status !== 'authenticated') {
    return (
      <div className={`th-bar min-h-[100svh] ${PURPLE} px-6 py-16 text-center text-white`}>
        <h1 className="text-3xl font-extrabold tracking-tight">Messages</h1>
        <p className="mx-auto mt-2 max-w-sm text-white/75">Sign in to see your personal chats, communities and groups in one place.</p>
        <Link href="/signin?next=/chats" className="mt-6 inline-flex min-h-12 items-center rounded-full bg-[#d4b07a] px-6 font-semibold text-[#0b0d14]">Sign in</Link>
      </div>
    );
  }

  return (
    <div className={`th-bar min-h-[100svh] ${PURPLE}`}>
      <div className="mx-auto max-w-3xl">
        <header className="px-4 pb-4 pt-[calc(env(safe-area-inset-top)+1rem)] sm:px-6">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[1.85rem] font-extrabold tracking-tight text-white">Messages</h1>
            <nav aria-label="Shortcuts" className="flex items-center gap-1">
              <Link href="/discovery" className={ICON} aria-label="Discover">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2 5-5 2 2-5z" /></svg>
              </Link>
              <Link href="/account/notifications" className={`relative ${ICON}`} aria-label={unreadNotes ? `Notifications, ${unreadNotes} unread` : 'Notifications'}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" /></svg>
                {unreadNotes > 0 && <span className="absolute right-0.5 top-0.5 inline-flex h-[1.1rem] min-w-[1.1rem] items-center justify-center rounded-full bg-[#d4b07a] px-1 text-[0.625rem] font-bold text-[#0b0d14]">{unreadNotes > 9 ? '9+' : unreadNotes}</span>}
              </Link>
              <Link href="/account" className={ICON} aria-label="My Account">
                {user?.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={user.avatarUrl} alt="" className="h-7 w-7 rounded-full object-cover ring-2 ring-white/80" />
                ) : <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white text-xs font-bold text-[#111521]">{user?.name.slice(0, 1).toUpperCase()}</span>}
              </Link>
            </nav>
          </div>
          <label className="mt-4 flex h-12 items-center gap-3 rounded-2xl bg-white px-4 shadow-sm">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--t-muted, #555)" strokeWidth="2.2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats or find people…" aria-label="Search chats or find people by name or username" className="h-full min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none placeholder:text-[#777]" />
          </label>
        </header>

        <MemberSheet member={person} onClose={() => setPerson(null)} meId={user?.id} />
        <div className="min-h-[calc(100svh-9.5rem)] rounded-t-[1.75rem] bg-white pb-24 text-[#0b0e16]">
          {/* Scrolls sideways on small phones so no label is cut. */}
          <div role="tablist" aria-label="Chats" className="flex gap-2 overflow-x-auto rounded-t-[1.75rem] bg-[#f7f4ee] px-3 py-3 [scrollbar-width:none] sm:px-5 [&::-webkit-scrollbar]:hidden">
            {TABS.map((t) => {
              const on = tab === t.key;
              const dot = t.key === 'requests' ? requests.length + friendReqs.length > 0 : t.key === 'personal' ? !on && personalUnread > 0 : t.key === 'activities' ? !on && activityUnread > 0 : !on && groupUnread > 0;
              return (
                <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => setTab(t.key)} data-tab={t.key} className={`relative min-h-11 flex-1 shrink-0 whitespace-nowrap rounded-2xl px-3.5 text-[0.8125rem] font-bold min-[400px]:text-[0.875rem] transition ${on ? 'bg-[#d4b07a] text-[#0b0d14] shadow-[0_6px_16px_-6px_rgba(212,176,122,0.7)]' : 'bg-white text-[#0b0e16] ring-1 ring-black/[0.04] hover:bg-[#fbf9f5]'}`}>
                  {t.label}
                  {dot && <span aria-hidden className="absolute right-2 top-1.5 h-2.5 w-2.5 rounded-full bg-[#d4b07a] ring-2 ring-white" />}
                  {t.key === 'requests' && requests.length + friendReqs.length > 0 && <span className="sr-only"> ({requests.length + friendReqs.length})</span>}
                </button>
              );
            })}
          </div>

          {rows === null ? (
            <ul className="space-y-4 px-4 pt-5" aria-busy="true">{[0, 1, 2, 3].map((i) => <li key={i} className="flex items-center gap-3"><span className="h-14 w-14 animate-pulse rounded-full bg-[#f4efe6]" /><span className="h-10 flex-1 animate-pulse rounded-lg bg-[#f4efe6]" /></li>)}</ul>
          ) : tab === 'personal' ? (
            <section className="px-4 pt-4 sm:px-6">
              {found !== null && (
                <div className="mb-4">
                  <Head title="People on Enhakkore" />
                  {found.length ? (
                    <ul>
                      {found.map((p) => (
                        <li key={p.id}>
                          <button type="button" onClick={() => setPerson({ id: p.id, name: p.name, username: p.username, avatarUrl: p.avatarUrl })} className="flex min-h-[4.25rem] w-full items-center gap-3 border-b border-[#f7f4ee] py-2.5 text-left">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            {p.avatarUrl ? <img src={p.avatarUrl} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover" /> : <span aria-hidden className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#e3c891] to-[#b38a52] text-lg font-bold text-white">{p.name.slice(0, 1).toUpperCase()}</span>}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-bold">{p.name}</span>
                              <span className="block truncate text-[0.8125rem] text-[#666]">{[p.username ? `@${p.username}` : null, [p.city, p.country].filter(Boolean).join(', ') || null].filter(Boolean).join(' · ')}</span>
                            </span>
                            <span className="shrink-0 rounded-full bg-[#fbf6ec] px-3 py-1.5 text-xs font-bold text-[#8a6630]">View</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : searchNote ? (
                    <p className="py-4 text-center text-sm text-[#5d6474]">{searchNote} <a href="/account/profile" className="font-semibold underline">Open my profile</a></p>
                  ) : <p className="py-4 text-center text-sm text-[#5d6474]">No one found with that name or username.</p>}
                </div>
              )}
              <Head title="Personal Chats" href="/account/messages" link="New message" />
              {personalRows.length ? <ul>{personalRows.map((r) => <PersonRow key={r.key} r={r} />)}</ul> : (
                <Empty title={needle ? 'No chats match your search' : 'No personal chats yet'} body="Find people by name or @username in the search box above, add them as friends, and your chats appear here." href="/account/messages" cta="New message" />
              )}
            </section>
          ) : tab === 'activities' ? (
            <section className="px-4 pt-4 sm:px-6" data-testid="activities-tab">
              <Head title="Activities & Events" href="/" link="Find more" />
              {activityRows.length ? (
                <ul>
                  {activityRows.map((r) => (
                    <li key={r.key} className="border-b border-[#f4efe6] last:border-0">
                      <Link href={r.href} className="flex min-h-[5.25rem] items-center gap-3 py-3" data-testid="activity-chat-row">
                        <Thumb image={r.image} initials={r.initials} square />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-[1rem] font-bold">{r.title}</span>
                            <span className={`shrink-0 text-xs ${r.unread ? 'font-semibold text-[#8a6630]' : 'text-[#8d93a1]'}`}>{when(r.at)}</span>
                          </span>
                          <span className="mt-0.5 flex items-center gap-1.5 text-[0.75rem]">
                            <span className={`shrink-0 rounded-full px-2 py-0.5 font-bold ${r.badge === 'Event' ? 'bg-[#0b1a33] text-[#e3c891]' : 'bg-[#fbf3e3] text-[#8a6630]'}`}>{r.badge}</span>
                            <span className="truncate text-[#8d93a1]">{dateLine(r)}</span>
                          </span>
                          <span className="mt-0.5 flex items-center justify-between gap-2">
                            <span className={`truncate text-[0.875rem] ${r.unread ? 'font-medium text-[#0b0e16]' : 'text-[#5d6474]'}`}>{r.preview}</span>
                            {r.unread > 0 && <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-[#d4b07a] px-1.5 text-xs font-bold text-[#0b0d14]">{r.unread > 99 ? '99+' : r.unread}</span>}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <Empty title={needle ? 'No chats match your search' : 'No activity or event chats yet'} body="Join an activity or register for an event, and its group chat appears here. Each one has its own chat." href="/" cta="Find activities and events" />}
            </section>
          ) : tab === 'requests' ? (
            <section className="px-4 pt-4 sm:px-6">
              <Head title="Friend requests" />
              {reqNote && <p role="status" className="mb-2 rounded-xl bg-[#fbf9f5] px-3 py-2 text-sm text-[#555]">{reqNote}</p>}
              {friendReqs.length ? (
                <ul className="mb-5">
                  {friendReqs.filter((r) => match(`${r.member.name} ${r.member.username ?? ''}`)).map((r) => (
                    <li key={r.id} className="flex min-h-[4.75rem] items-center gap-3 border-b border-[#f4efe6] py-3 last:border-0">
                      <Thumb image={r.member.avatarUrl} initials={initialsOf(r.member.name)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[1rem] font-bold">{r.member.name}</span>
                        <span className="block truncate text-[0.875rem] text-[#5d6474]">{r.member.username ? `@${r.member.username} · ` : ''}wants to be friends</span>
                      </span>
                      <button type="button" disabled={answering === r.id} onClick={() => void answer(r, true)} aria-label={`Accept ${r.member.name}`} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#d4b07a] text-[#0b0d14] disabled:opacity-60">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                      </button>
                      <button type="button" disabled={answering === r.id} onClick={() => void answer(r, false)} aria-label={`Decline ${r.member.name}`} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#f4efe6] text-[#333] disabled:opacity-60">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="mb-5 text-sm text-[#5d6474]">No friend requests right now.</p>}
              <Head title="Message requests" />
              {requestRows.length ? <ul>{requestRows.map((r) => <RequestRow key={r.key} r={r} busy={answering === r.key} onAct={(a) => void handleRequest(r, a)} />)}</ul> : <Empty title="No message requests" body="When someone you don't follow messages you, it waits here until you accept." />}
            </section>
          ) : (
            <section className="px-4 pt-4 sm:px-6">
              {section ? (
                <p className="mb-3 flex items-center gap-2 text-sm">
                  <span className="inline-flex h-9 items-center gap-2 rounded-full bg-[#0b0e16] px-3 font-semibold text-white">{section === 'GAMING' ? 'Gaming chats' : 'Filtered'}{gamingKind ? ` · ${gamingKind.toLowerCase()}` : ''}</span>
                  <button type="button" onClick={() => { setSection(''); setGamingKind(''); }} className="inline-flex h-9 items-center rounded-full border border-[#ddd] px-3 font-semibold">Show all</button>
                </p>
              ) : (
                <>
                  <Head title={`My Communities (${communities?.length ?? 0})`} href="/experiences/communities" link="Find more" />
                  {communities === null ? <p className="py-4 text-sm text-[#5d6474]">Loading…</p> : communityRows.length ? (
                    <ul className="grid gap-2.5">
                      {communityRows.map((c) => {
                        const chat = announcementsOf.get(c.id);
                        return (
                          <li key={c.id}>
                            {/* The same card as the Communities pages; opens the community's home inside Chats. */}
                            <CommunityTile
                              c={{ ...(c as unknown as CommunityTileData), href: `/chats/c/${c.slug}` }}
                              action={chat?.unread ? (
                                <Link href={`/chats/c/${c.slug}`} aria-label={`${chat.unread} new announcements`} className="inline-flex h-8 min-w-8 shrink-0 items-center justify-center rounded-full bg-[#d4b07a] px-2 text-xs font-bold text-[#0b0d14]">{chat.unread > 99 ? '99+' : chat.unread}</Link>
                              ) : <Chevron />}
                            />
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
                    <ul>
                      {groupRows.map((r) => (
                        <li key={r.key} className="border-b border-[#f4efe6] last:border-0">
                          <Link href={r.href} className="flex min-h-[4.75rem] items-center gap-3 py-3">
                            <Thumb image={r.image} initials={r.initials} square />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-baseline justify-between gap-2">
                                <span className="truncate text-[1rem] font-bold">{r.title}</span>
                                <span className={`shrink-0 text-xs ${r.unread ? 'font-semibold text-[#8a6630]' : 'text-[#8d93a1]'}`}>{when(r.at)}</span>
                              </span>
                              <span className="mt-0.5 flex items-center gap-1.5 text-[0.8125rem] text-[#5d6474]">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" /></svg>
                                <span className="shrink-0">{r.tag}</span>
                                <span aria-hidden>·</span>
                                {r.unread ? <><b className="font-bold text-[#0b0e16]">{r.unread} new</b><span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[#d4b07a]" /></> : <span className="truncate">{r.preview}</span>}
                              </span>
                            </span>
                            <Chevron />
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

function Head({ title, href, link }: { title: string; href?: string; link?: string }) {
  return (
    <div className="mb-1 flex items-center justify-between">
      <h2 className="text-[1.15rem] font-extrabold tracking-tight">{title}</h2>
      {href && link && <Link href={href} className="text-[0.9375rem] font-bold text-[#8a6630]">{link}</Link>}
    </div>
  );
}

function Thumb({ image, initials, square }: { image: string | null; initials: string; square?: boolean }) {
  const shape = square ? 'rounded-2xl' : 'rounded-full';
  // eslint-disable-next-line @next/next/no-img-element
  if (image) return <img src={image} alt="" className={`h-14 w-14 shrink-0 object-cover ${shape}`} />;
  return <span aria-hidden className={`inline-flex h-14 w-14 shrink-0 items-center justify-center bg-gradient-to-br from-[#e3c891] to-[#b38a52] text-base font-bold text-white ${shape}`}>{initials}</span>;
}

function PersonRow({ r }: { r: Row }) {
  return (
    <li className="border-b border-[#f4efe6] last:border-0">
      <Link href={r.href} className="flex min-h-[4.75rem] items-center gap-3 py-3">
        <Thumb image={r.image} initials={r.initials} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="flex min-w-0 items-baseline gap-1.5">
              <span className="truncate text-[1rem] font-bold">{r.title}</span>
              {r.username && <span className="truncate text-[0.8125rem] text-[#8d93a1]">@{r.username}</span>}
              {r.muted && <span title="Muted" aria-label="Muted" data-testid="muted" className="shrink-0 text-[#8d93a1]"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M11 5 6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6" /></svg></span>}
            </span>
            <span className={`shrink-0 text-[0.8125rem] ${r.unread ? 'font-semibold text-[#8a6630]' : 'text-[#8d93a1]'}`}>{when(r.at)}</span>
          </span>
          <span className="mt-0.5 flex items-center justify-between gap-2">
            <span className={`truncate text-[0.875rem] ${r.unread ? 'font-medium text-[#0b0e16]' : 'text-[#5d6474]'}`}>{r.preview}</span>
            {r.unread > 0 && <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-[#d4b07a] px-1.5 text-xs font-bold text-[#0b0d14]">{r.unread > 99 ? '99+' : r.unread}</span>}
          </span>
        </span>
      </Link>
    </li>
  );
}

function RequestRow({ r, busy, onAct }: { r: Row; busy: boolean; onAct: (action: 'accept' | 'delete' | 'block' | 'report') => void }) {
  const btn = 'inline-flex min-h-10 flex-1 items-center justify-center rounded-full px-3 text-sm font-semibold disabled:opacity-60';
  return (
    <li className="border-b border-[#f4efe6] py-3 last:border-0" data-testid="message-request">
      <Link href={r.href} className="flex items-center gap-3">
        <Thumb image={r.image} initials={r.initials} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[1rem] font-bold">{r.title}{r.username && <span className="ml-1.5 text-[0.8125rem] font-normal text-[#8d93a1]">@{r.username}</span>}</span>
          <span className="block truncate text-[0.875rem] text-[#5d6474]">{r.preview}</span>
        </span>
        <span className="shrink-0 text-[0.8125rem] text-[#8d93a1]">{when(r.at)}</span>
      </Link>
      <div className="mt-2.5 flex gap-2 pl-[4.25rem]">
        <button type="button" disabled={busy} onClick={() => onAct('accept')} className={`${btn} bg-gradient-to-r from-[#e3c891] to-[#b38a52] text-white`}>Accept</button>
        <button type="button" disabled={busy} onClick={() => onAct('delete')} className={`${btn} bg-[#f4efe6] text-danger`}>Delete</button>
        <button type="button" disabled={busy} onClick={() => onAct('block')} className={`${btn} bg-[#f4efe6] text-[#b42318]`}>Block</button>
        <button type="button" disabled={busy} onClick={() => onAct('report')} className={`${btn} bg-[#f4efe6] text-[#0b0e16]`}>Report</button>
      </div>
    </li>
  );
}

function Empty({ title, body, href, cta }: { title: string; body: string; href?: string; cta?: string }) {
  return (
    <div className="my-6 rounded-3xl bg-[#fbf9f5] p-7 text-center">
      <p className="font-bold">{title}</p>
      <p className="mt-1 text-sm text-[#5d6474]">{body}</p>
      {href && cta && <Link href={href} className="mt-4 inline-flex min-h-11 items-center rounded-full bg-[#d4b07a] px-5 text-sm font-semibold text-[#0b0d14]">{cta}</Link>}
    </div>
  );
}

const Chevron = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--t-ink, #333)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0"><path d="m9 6 6 6-6 6" /></svg>;
