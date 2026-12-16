'use client';

import { askConfirm, askText } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ESPORTS_STATUS_LABELS, GAMING_PLATFORMS, PLAY_STYLES } from '@enhakkore/shared';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { Avatar, EmptyState } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { useQueryParam } from '@/lib/useApi';
import { MyGamingCards, MyGuilds, MyMatches } from '@/components/gaming/HubClient';
import { Select } from '@/components/ui/Select';

interface Registered { slug: string; title: string; game: string | null; startsAt: string | null; status: string; phase: 'UPCOMING' | 'CURRENT' | 'COMPLETED'; reference: string; teamName: string | null; nextMatch: { round: number; stage: string } | null; played: number; won: number; result: string | null }
interface Created { slug: string; title: string; game: string | null; startsAt: string | null; status: string; phase: string; entries: number; slots: number | null; checked: boolean; registrationRestricted: boolean }
interface Member { id: string; name: string; username: string | null; avatarUrl: string | null; city: string | null; games: string[]; platforms: string[] }
interface Friend { id: string; status: string; member: Member; distance: string | null }
interface GroupRow { slug: string; name: string; kind: string; game: string | null; role: string; status: string; members: number; squads: number; guild: { name: string; slug: string } | null }
interface InviteView { id: string; kind: string; game: string; platform: string; slotsNeeded: number; slotsRemaining: number; status: string; expiresAt: string; isRequester: boolean; myResponse: string | null; accepted: { id: string; name: string }[]; requester: { name: string } | null }

const PHASE_LABEL = { UPCOMING: 'Upcoming', CURRENT: 'Current', COMPLETED: 'Completed' } as const;
const STATUS_LABEL: Record<string, string> = { REGISTRATION_OPEN: 'Registration open', REGISTRATION_CLOSED: 'Registration closed', IN_PROGRESS: 'In progress', COMPLETED: 'Completed', CANCELLED: 'Cancelled', HIDDEN: 'Hidden by the team', SUSPENDED: 'Suspended by the team', DRAFT: 'Draft' };

function name(member: { name: string; username: string | null }) {
  return member.username ? `@${member.username}` : member.name;
}

/**
 * Gaming Hub (Account Centre): the member's personal gaming area — gaming
 * chats, cards, guilds, tournaments, matches, guild competitions and game
 * friends. The public Gaming Hub under Experiences is for discovery; both use
 * the same records.
 */
type Tab = 'cards' | 'guilds' | 'tournaments' | 'matches' | 'competitions' | 'sessions' | 'friends' | 'more';
const TABS: { key: Tab; label: string }[] = [
  { key: 'cards', label: '🪪 My Gaming Cards' },
  { key: 'guilds', label: '🛡️ My Guilds' },
  { key: 'tournaments', label: '🏆 My Tournaments' },
  { key: 'matches', label: '⚔️ My Matches' },
  { key: 'competitions', label: '🏟️ Guild Competitions' },
  { key: 'sessions', label: '🎮 My Gaming Sessions' },
  { key: 'friends', label: '👥 Game Friends' },
  { key: 'more', label: '💬 Chats, alerts & history' },
];

export default function GamingHubPage() {
  const tabParam = useQueryParam('tab');
  const viewParam = useQueryParam('view');
  const [tab, setTab] = useState<Tab>('cards');
  useEffect(() => {
    if (tabParam && TABS.some((t) => t.key === tabParam)) setTab(tabParam as Tab);
  }, [tabParam]);
  const choose = (key: Tab) => {
    setTab(key);
    window.history.replaceState(null, '', `/account/gaming?tab=${key}`);
  };

  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="Gaming Hub">
      <div className="zone zone-bg mx-auto max-w-4xl overflow-hidden rounded-3xl p-3 sm:p-4">
        <div className="zone-card overflow-hidden p-5 text-white">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-zone-cyan">Gaming Hub</p>
              <h1 className="zone-glow mt-1 text-2xl font-bold">Compete. Connect. Play.</h1>
            </div>
            <Link href="/experiences/gaming" className="inline-flex min-h-10 items-center rounded-full border border-white/25 px-3 text-xs font-semibold hover:bg-white/10">Public Gaming Hub →</Link>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4" role="tablist" aria-label="Gaming Hub">
            {TABS.map((t) => (
              <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => choose(t.key)} className={`min-h-14 rounded-xl px-3 py-2 text-left text-sm font-bold leading-tight [overflow-wrap:anywhere] ${tab === t.key ? 'bg-zone-cyan text-zone-bg shadow-[0_0_16px_rgba(212,176,122,.45)]' : 'bg-white/5 text-white ring-1 ring-white/10 hover:ring-zone-cyan/50'}`}>{t.label}</button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <Link href="/experiences/gaming/sessions" className="inline-flex min-h-10 items-center rounded-full bg-white/5 px-3 hover:bg-white/10">🎮 Gaming sessions</Link>
            <Link href="/experiences/gaming/communities" className="inline-flex min-h-10 items-center rounded-full bg-white/5 px-3 hover:bg-white/10">👥 Gaming communities</Link>
            <Link href="/experiences/gaming/match-finder" className="inline-flex min-h-10 items-center rounded-full bg-white/5 px-3 hover:bg-white/10">🔎 Match Finder</Link>
            <Link href="/account/notifications" className="inline-flex min-h-10 items-center rounded-full bg-white/5 px-3 hover:bg-white/10">🔔 Gaming notifications</Link>
          </div>
        </div>
        <div className="mt-4 p-1 text-white sm:p-2" role="tabpanel" aria-label={TABS.find((t) => t.key === tab)?.label}>
          {tab === 'cards' && <MyGamingCards />}
          {tab === 'guilds' && <MyGuilds />}
          {tab === 'matches' && <MyMatches kind="PLAYER" />}
          {tab === 'competitions' && <MyMatches kind="GUILD" />}
          {tab === 'tournaments' && <MyTournaments view={viewParam} />}
          {tab === 'friends' && <GameFriends initialView={viewParam} />}
          {tab === 'sessions' && <MySessions />}
          {tab === 'more' && <GamingLinks />}
        </div>
      </div>
    </DashboardShell>
  );
}

/* --------------------------------- My Tournaments -------------------------------- */

function MyTournaments({ view }: { view: string | null }) {
  const [q, setQ] = useState('');
  const [phase, setPhase] = useState<'UPCOMING' | 'CURRENT' | 'COMPLETED' | 'CREATED'>('UPCOMING');
  const [data, setData] = useState<{ registered: Registered[]; created: Created[] } | null>(null);
  const [esports, setEsports] = useState<{ id: string; organisationName: string; status: string; reviewNote: string | null }[]>([]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      api.get<{ registered: Registered[]; created: Created[] }>(`/gaming/tournaments/mine?q=${encodeURIComponent(q)}`).then(setData).catch(() => setData({ registered: [], created: [] }));
    }, q ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [q]);
  useEffect(() => {
    api.get<{ items: typeof esports }>('/gaming/esports-organisers/mine').then((d) => setEsports(d.items)).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (view === 'created') setPhase('CREATED');
  }, [view]);

  const list = phase === 'CREATED' ? [] : (data?.registered ?? []).filter((item) => item.phase === phase);
  return (
    <section>
      <div className="flex items-center gap-2">
        <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search my tournaments…" aria-label="Search my tournaments" className="h-11 min-w-0 flex-1 rounded-full border border-line bg-ds-surface-raised px-4 text-[0.9375rem] outline-none focus:border-ds-primary" />
        <Link href="/experiences/gaming/tournaments" aria-label="Discover tournaments" title="Discover tournaments" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-ds-primary/30 bg-ds-surface-raised text-lg">🧭</Link>
        <Link href="/experiences/gaming/tournaments/new" aria-label="Create a tournament" title="Create a tournament" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zone-cyan text-2xl font-light text-acacia-700">+</Link>
      </div>
      <div className="mt-3 flex gap-2 overflow-x-auto pb-1 no-scrollbar" role="tablist">
        {(['UPCOMING', 'CURRENT', 'COMPLETED', 'CREATED'] as const).map((key) => (
          <button key={key} type="button" role="tab" aria-selected={phase === key} onClick={() => setPhase(key)} className={`chip shrink-0 ${phase === key ? 'chip-active' : ''}`}>
            {key === 'CREATED' ? `Created (${data?.created.length ?? 0})` : `${PHASE_LABEL[key]} (${(data?.registered ?? []).filter((item) => item.phase === key).length})`}
          </button>
        ))}
      </div>

      {data === null ? <p className="mt-4 text-sm text-ink-muted">Loading…</p> : phase === 'CREATED' ? (
        data.created.length === 0 ? <EmptyState className="mt-4" title="You have not created a tournament" description="Create one with the + button. It is published straight away; the Enhakkore team can contact you about it." /> : (
          <ul className="mt-4 grid gap-2">
            {data.created.map((item) => (
              <li key={item.slug}>
                <Link href={`/experiences/gaming/${item.slug}`} className="block rounded-xl border border-line bg-ds-surface-raised px-4 py-3">
                  <span className="flex items-start justify-between gap-2"><span className="font-semibold">{item.title}</span><span className="shrink-0 text-xs font-bold text-acacia-700">{STATUS_LABEL[item.status] ?? item.status}</span></span>
                  <span className="mt-0.5 block text-sm text-ink-muted">{item.game ?? 'Game'} · {item.entries}{item.slots ? `/${item.slots}` : ''} entries{item.startsAt ? ` · ${new Date(item.startsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}{item.registrationRestricted ? ' · registration restricted by the team' : ''}</span>
                  <span className="mt-1 block text-xs font-semibold text-acacia-700">Manage entries, fixtures and results ›</span>
                </Link>
              </li>
            ))}
          </ul>
        )
      ) : list.length === 0 ? (
        <EmptyState className="mt-4" title={`No ${PHASE_LABEL[phase].toLowerCase()} tournaments`} description="Find one to join in Discover." action={<Link href="/experiences/gaming/tournaments" className="inline-flex h-11 items-center rounded-full bg-zone-cyan px-5 text-sm font-bold text-acacia-700">Discover tournaments</Link>} />
      ) : (
        <ul className="mt-4 grid gap-2">
          {list.map((item) => (
            <li key={item.slug}>
              <Link href={`/experiences/gaming/${item.slug}`} className="block rounded-xl border border-line bg-ds-surface-raised px-4 py-3">
                <span className="flex items-start justify-between gap-2"><span className="font-semibold">{item.title}</span><span className="shrink-0 text-xs font-bold text-acacia-700">{STATUS_LABEL[item.status] ?? item.status}</span></span>
                <span className="mt-0.5 block text-sm text-ink-muted">{item.game ?? 'Game'}{item.teamName ? ` · ${item.teamName}` : ''} · ref {item.reference}</span>
                {item.nextMatch && <span className="mt-1 block text-sm font-semibold text-ds-primary-strong">Next: round {item.nextMatch.round}{item.nextMatch.stage === 'LOSERS' ? ' (losers bracket)' : item.nextMatch.stage === 'GRAND_FINAL' ? ' — grand final' : ''}</span>}
                {item.played > 0 && <span className="block text-xs text-ink-muted">Played {item.played} · won {item.won}</span>}
                {item.result && <span className="mt-1 block text-sm font-semibold">{item.result === 'Winner' ? '🏆 Winner' : item.result}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-6 rounded-2xl border border-line bg-ds-surface-raised p-4 text-sm">
        <p className="font-semibold">Esports organiser verification</p>
        {esports.length === 0 ? (
          <p className="mt-1 text-ink-muted">Run esports competitions? <Link href="/experiences/gaming/organisers/apply" className="font-semibold text-acacia-700 underline">Register as an Esports Organiser</Link>. Your esports tournaments show a verified badge only after the team checks your application.</p>
        ) : (
          <ul className="mt-2 grid gap-1">
            {esports.map((row) => (
              <li key={row.id}>{row.organisationName}: <strong>{ESPORTS_STATUS_LABELS[row.status] ?? row.status}</strong>{row.reviewNote ? <span className="block text-ink-muted">Team note: {row.reviewNote}</span> : null}{row.status === 'MORE_INFO' && <Link href={`/experiences/gaming/organisers/apply?update=${row.id}`} className="ml-1 font-semibold text-acacia-700 underline">Add information</Link>}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/* ---------------------------------- Game Friends -------------------------------- */

const FRIEND_VIEWS = [
  { key: 'friends', label: 'My Friends' },
  { key: 'requests', label: 'Requests' },
  { key: 'discover', label: 'Discover Players' },
  { key: 'squads', label: 'Squads & Guilds' },
  { key: 'find', label: 'Find Players' },
] as const;
type FriendView = (typeof FRIEND_VIEWS)[number]['key'];

function GameFriends({ initialView }: { initialView: string | null }) {
  const [view, setView] = useState<FriendView>('friends');
  const [friends, setFriends] = useState<{ friends: Friend[]; incoming: Friend[]; outgoing: Friend[] } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (initialView && FRIEND_VIEWS.some((v) => v.key === initialView)) setView(initialView as FriendView);
  }, [initialView]);
  const load = useCallback(() => api.get<NonNullable<typeof friends>>('/social/friends').then(setFriends).catch(() => setFriends({ friends: [], incoming: [], outgoing: [] })), []);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(run: () => Promise<unknown>, done?: string) {
    try {
      await run();
      if (done) setMessage(done);
      await load();
    } catch (caught) {
      setMessage(caught instanceof ApiError ? caught.message : 'That did not work.');
    }
  }
  async function messageFriend(userId: string) {
    try {
      const result = await api.post<{ id: string }>('/messages/start', { userId });
      window.location.href = `/account/messages/${result.id}`;
    } catch (caught) {
      setMessage(caught instanceof ApiError ? caught.message : 'Could not open the conversation.');
    }
  }

  return (
    <section>
      <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar" role="tablist" aria-label="Game Friends">
        {FRIEND_VIEWS.map((item) => (
          <button key={item.key} type="button" role="tab" aria-selected={view === item.key} onClick={() => setView(item.key)} className={`chip shrink-0 ${view === item.key ? 'chip-active' : ''}`}>
            {item.label}
            {item.key === 'requests' && (friends?.incoming.length ?? 0) > 0 && <span className="rounded-full bg-zone-cyan px-1.5 text-[0.6875rem] font-bold text-acacia-700">{friends!.incoming.length}</span>}
          </button>
        ))}
      </div>
      {message && <p role="status" className="mt-3 rounded-xl bg-ds-surface-sunken p-3 text-sm text-ink-soft">{message}</p>}

      {view === 'friends' && (
        <ul className="mt-4 grid gap-2">
          {friends === null ? <li className="text-sm text-ink-muted">Loading…</li> : friends.friends.length === 0 ? (
            <li><EmptyState title="No game friends yet" description="Find players in Discover Players, or send a friend request after you play together." /></li>
          ) : friends.friends.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-ds-surface-raised px-4 py-3">
              <Avatar name={row.member.name} src={row.member.avatarUrl} size="md" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{name(row.member)}</span>
                <span className="block truncate text-xs text-ink-muted">{[row.member.games.slice(0, 3).join(', '), row.distance ? `≈ ${row.distance} away` : null].filter(Boolean).join(' · ') || 'Game friend'}</span>
              </span>
              <span className="flex flex-wrap gap-2">
                <button type="button" onClick={() => messageFriend(row.member.id)} className="h-10 rounded-full bg-ds-primary px-4 text-sm font-bold text-ds-primary-ink">Message</button>
                {row.member.username && <Link href={`/u/${row.member.username}`} className="inline-flex h-10 items-center rounded-full border border-line px-3 text-sm font-semibold">Profile</Link>}
                <button type="button" onClick={async () => (await askConfirm(`Remove ${name(row.member)} from your friends?`)) && act(() => api.delete(`/social/friends/${row.id}`), 'Removed.')} className="h-10 rounded-full px-2 text-sm text-ink-muted underline">Remove</button>
                <button type="button" onClick={async () => (await askConfirm('Block this member?')) && act(() => api.post('/community/blocks', { userId: row.member.id }), 'Blocked.')} className="h-10 rounded-full px-2 text-sm text-danger underline">Block</button>
                <button type="button" onClick={async () => { const reason = (await askText('What is wrong?')); if (reason) void act(() => api.post('/community/reports', { targetType: 'USER', targetId: row.member.id, reason }), 'Reported. Thank you.'); }} className="h-10 rounded-full px-2 text-sm text-danger underline">Report</button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {view === 'requests' && (
        <div className="mt-4 grid gap-4">
          <div>
            <h3 className="text-sm font-bold uppercase tracking-wider text-ink-muted">Received</h3>
            <ul className="mt-2 grid gap-2">
              {(friends?.incoming ?? []).length === 0 ? <li className="text-sm text-ink-muted">No requests.</li> : friends!.incoming.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-ds-surface-raised px-4 py-3">
                  <Avatar name={row.member.name} src={row.member.avatarUrl} size="sm" />
                  <span className="min-w-0 flex-1 truncate font-semibold">{name(row.member)}</span>
                  <button type="button" onClick={() => act(() => api.post(`/social/friends/${row.id}/respond`, { accept: true }), 'You are now friends.')} className="h-10 rounded-full bg-ds-primary px-4 text-sm font-bold text-ds-primary-ink">Accept</button>
                  <button type="button" onClick={() => act(() => api.post(`/social/friends/${row.id}/respond`, { accept: false }))} className="h-10 rounded-full border border-line px-4 text-sm font-semibold">Decline</button>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-sm font-bold uppercase tracking-wider text-ink-muted">Sent</h3>
            <ul className="mt-2 grid gap-2">
              {(friends?.outgoing ?? []).length === 0 ? <li className="text-sm text-ink-muted">None waiting.</li> : friends!.outgoing.map((row) => (
                <li key={row.id} className="flex items-center gap-3 rounded-xl border border-line bg-ds-surface-raised px-4 py-3">
                  <span className="min-w-0 flex-1 truncate font-semibold">{name(row.member)}</span>
                  <button type="button" onClick={() => act(() => api.delete(`/social/friends/${row.id}`), 'Request cancelled.')} className="h-10 rounded-full border border-line px-4 text-sm font-semibold">Cancel</button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {view === 'discover' && <DiscoverPlayers onAction={act} />}
      {view === 'squads' && <SquadsAndGuilds />}
      {view === 'find' && <FindPlayers friends={friends?.friends ?? []} />}
    </section>
  );
}

function DiscoverPlayers({ onAction }: { onAction: (run: () => Promise<unknown>, done?: string) => Promise<void> }) {
  const [q, setQ] = useState('');
  const [game, setGame] = useState('');
  const [items, setItems] = useState<Member[] | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      api.get<{ items: Member[] }>(`/social/players?q=${encodeURIComponent(q)}&game=${encodeURIComponent(game)}`).then((d) => setItems(d.items)).catch(() => setItems([]));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [q, game]);
  return (
    <div className="mt-4">
      <div className="grid gap-2 sm:grid-cols-2">
        <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search by username or name…" aria-label="Search players" className="h-11 rounded-full border border-line bg-ds-surface-raised px-4 text-[0.9375rem] outline-none" />
        <input value={game} onChange={(event) => setGame(event.target.value)} placeholder="Game (e.g. Free Fire)" aria-label="Game" className="h-11 rounded-full border border-line bg-ds-surface-raised px-4 text-[0.9375rem] outline-none" />
      </div>
      <p className="mt-2 text-xs text-ink-muted">Only members whose profile is visible are listed. Nobody’s location is shown here.</p>
      <ul className="mt-3 grid gap-2">
        {items === null ? <li className="text-sm text-ink-muted">Loading…</li> : items.length === 0 ? <li className="text-sm text-ink-muted">No players found. Add your games under Find Players → My gaming profile so others can find you too.</li> : items.map((player) => (
          <li key={player.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-ds-surface-raised px-4 py-3">
            <Avatar name={player.name} src={player.avatarUrl} size="md" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{name(player)}</span>
              <span className="block truncate text-xs text-ink-muted">{[player.games.slice(0, 3).join(', '), player.platforms.join(', ')].filter(Boolean).join(' · ') || player.city || 'Member'}</span>
            </span>
            <button type="button" onClick={() => onAction(() => api.post('/social/friends', { userId: player.id }), 'Friend request sent.')} className="h-10 rounded-full bg-zone-cyan px-4 text-sm font-bold text-acacia-700">Add friend</button>
            <button type="button" onClick={() => onAction(() => api.post(`/social/follows/${player.id}`), 'Following.')} className="h-10 rounded-full border border-line px-4 text-sm font-semibold">Follow</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SquadsAndGuilds() {
  const [items, setItems] = useState<GroupRow[] | null>(null);
  const [form, setForm] = useState({ kind: 'SQUAD', name: '', game: '', description: '', privacy: 'PUBLIC', joinMode: 'INSTANT', guildSlug: '' });
  const [message, setMessage] = useState<string | null>(null);
  const load = () => api.get<{ items: GroupRow[] }>('/gaming/groups/mine').then((d) => setItems(d.items)).catch(() => setItems([]));
  useEffect(() => {
    void load();
  }, []);
  const guilds = (items ?? []).filter((g) => g.kind === 'GUILD' && ['OWNER', 'CAPTAIN'].includes(g.role) && g.status === 'ACTIVE');
  async function create(event: React.FormEvent) {
    event.preventDefault();
    try {
      const result = await api.post<{ slug: string }>('/gaming/groups', { ...form, guildSlug: form.kind === 'SQUAD' && form.guildSlug ? form.guildSlug : undefined });
      window.location.href = `/experiences/gaming/groups/${result.slug}`;
    } catch (caught) {
      setMessage(caught instanceof ApiError ? caught.message : 'Could not create it.');
    }
  }
  return (
    <div className="mt-4 grid gap-5">
      <ul className="grid gap-2">
        {items === null ? <li className="text-sm text-ink-muted">Loading…</li> : items.length === 0 ? <li className="text-sm text-ink-muted">You are not in a squad, guild or team yet. <Link href="/experiences/gaming/groups" className="font-semibold text-acacia-700 underline">Browse them</Link> or create one below.</li> : items.map((g) => (
          <li key={g.slug}>
            <Link href={`/experiences/gaming/groups/${g.slug}`} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-ds-surface-raised px-4 py-3">
              <span className="min-w-0">
                <span className="block truncate font-semibold">{g.name}</span>
                <span className="block truncate text-xs text-ink-muted">{g.kind === 'GUILD' ? 'Guild' : g.kind === 'SQUAD' ? 'Squad' : 'Team'}{g.guild ? ` in ${g.guild.name}` : ''} · {g.members} members{g.kind === 'GUILD' ? ` · ${g.squads} squads` : ''}{g.game ? ` · ${g.game}` : ''}</span>
              </span>
              <span className="shrink-0 text-xs font-bold text-acacia-700">{g.status === 'INVITED' ? 'Invitation' : g.status === 'PENDING' ? 'Requested' : g.role === 'OWNER' ? 'Owner' : g.role === 'CAPTAIN' ? 'Captain' : 'Member'}</span>
            </Link>
          </li>
        ))}
      </ul>
      <form onSubmit={create} className="grid gap-3 rounded-2xl border border-line bg-ds-surface-raised p-4">
        <h3 className="font-bold">Create a squad, guild or team</h3>
        <p className="text-xs text-ink-muted">A guild can contain several squads. A team stands on its own.</p>
        {message && <p className="text-sm text-danger">{message}</p>}
        <div className="grid gap-2 sm:grid-cols-3">
          {(['SQUAD', 'GUILD', 'TEAM'] as const).map((kind) => (
            <label key={kind} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm ${form.kind === kind ? 'border-ds-primary bg-ds-primary-soft' : 'border-line'}`}>
              <input type="radio" name="kind" checked={form.kind === kind} onChange={() => setForm((f) => ({ ...f, kind }))} /> {kind === 'SQUAD' ? 'Squad' : kind === 'GUILD' ? 'Guild' : 'Team'}
            </label>
          ))}
        </div>
        <label className="grid gap-1 text-sm font-semibold">Name<input required minLength={2} maxLength={60} value={form.name} onChange={(event) => setForm((f) => ({ ...f, name: event.target.value }))} className="field" /></label>
        <label className="grid gap-1 text-sm font-semibold">Main game<input maxLength={60} value={form.game} onChange={(event) => setForm((f) => ({ ...f, game: event.target.value }))} className="field" placeholder="Free Fire, eFootball…" /></label>
        {form.kind === 'SQUAD' && guilds.length > 0 && (
          <label className="grid gap-1 text-sm font-semibold">Inside a guild (optional)
            <Select value={form.guildSlug} onChange={(event) => setForm((f) => ({ ...f, guildSlug: event.target.value }))} className="field"><option value="">Independent squad</option>{guilds.map((g) => <option key={g.slug} value={g.slug}>{g.name}</option>)}</Select>
          </label>
        )}
        <label className="grid gap-1 text-sm font-semibold">Description<textarea maxLength={1000} rows={2} value={form.description} onChange={(event) => setForm((f) => ({ ...f, description: event.target.value }))} className="field" /></label>
        <label className="grid gap-1 text-sm font-semibold">Who can join
          <Select value={form.privacy} onChange={(event) => setForm((f) => ({ ...f, privacy: event.target.value }))} className="field"><option value="PUBLIC">Anyone can join</option><option value="INVITE">Invitation only</option></Select>
        </label>
        {form.privacy === 'PUBLIC' && (
          <label className="grid gap-1 text-sm font-semibold">When someone taps Join
            <Select value={form.joinMode} onChange={(event) => setForm((f) => ({ ...f, joinMode: event.target.value }))} className="field"><option value="INSTANT">Accept automatically — straight to the team chat</option><option value="APPROVAL">I approve each person first</option></Select>
          </label>
        )}
        <button className="h-12 rounded-full bg-ds-primary text-sm font-bold text-ds-primary-ink">Create</button>
      </form>
    </div>
  );
}

/* ------------------------------- Find Players -------------------------------- */

function FindPlayers({ friends }: { friends: Friend[] }) {
  const [me, setMe] = useState<{ gaming: { games?: string[]; platforms?: string[] }; nearbyGaming: boolean; locationRecent: boolean; adult: boolean; hasDateOfBirth: boolean } | null>(null);
  const [mode, setMode] = useState<'NEARBY' | 'FRIENDS' | 'EXTERNAL'>('NEARBY');
  const [form, setForm] = useState({ game: '', platform: 'Mobile', slotsNeeded: 1, playStyle: 'Casual', message: '', meetingArea: '', minutes: 10 });
  const [chosen, setChosen] = useState<string[]>([]);
  const [result, setResult] = useState<{ id: string; reached: boolean; link: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invites, setInvites] = useState<{ created: InviteView[]; received: InviteView[] } | null>(null);
  const [profile, setProfile] = useState({ games: '', platforms: [] as string[] });

  const loadMe = useCallback(() => api.get<NonNullable<typeof me>>('/social/me').then((data) => {
    setMe(data);
    setProfile({ games: (data.gaming.games ?? []).join(', '), platforms: data.gaming.platforms ?? [] });
    if (data.gaming.games?.[0]) setForm((f) => (f.game ? f : { ...f, game: data.gaming.games![0]! }));
  }).catch(() => undefined), []);
  useEffect(() => {
    void loadMe();
    api.get<NonNullable<typeof invites>>('/gaming/invites').then(setInvites).catch(() => setInvites({ created: [], received: [] }));
  }, [loadMe]);

  async function shareLocation() {
    setError(null);
    if (!navigator.geolocation) return setError('Location is not available in this browser.');
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        await api.post('/social/location', { lat: position.coords.latitude, lng: position.coords.longitude }).catch(() => undefined);
        void loadMe();
      },
      () => setError('Location permission was refused. Allow it for this site to find nearby players.'),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 5 * 60 * 1000 },
    );
  }
  async function toggleNearby() {
    if (!me) return;
    try {
      await api.put('/social/me', { nearbyGaming: !me.nearbyGaming });
      void loadMe();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not change it.');
    }
  }
  async function saveProfile() {
    await api.put('/social/me', { gaming: { games: profile.games.split(',').map((g) => g.trim()).filter(Boolean), platforms: profile.platforms, gamerTags: {} } }).catch(() => undefined);
    void loadMe();
    setError('Gaming profile saved.');
  }
  async function send(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setResult(null);
    try {
      const created = await api.post<{ id: string; reached: boolean; link: string | null }>('/gaming/invites', { kind: mode, ...form, slotsNeeded: Number(form.slotsNeeded), minutes: Number(form.minutes), friendIds: mode === 'FRIENDS' && chosen.length ? chosen : undefined });
      setResult(created);
      api.get<NonNullable<typeof invites>>('/gaming/invites').then(setInvites).catch(() => undefined);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not send the invitation.');
    }
  }

  return (
    <div className="mt-4 grid gap-5">
      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Who to invite">
        {([
          { key: 'NEARBY', title: 'Nearby Players', body: 'Members within 2 km' },
          { key: 'FRIENDS', title: 'Invite My Game Friends', body: 'Your accepted friends' },
          { key: 'EXTERNAL', title: 'Invite Outside Enhakkore', body: 'A link to share' },
        ] as const).map((option) => (
          <button key={option.key} type="button" role="radio" aria-checked={mode === option.key} onClick={() => { setMode(option.key); setResult(null); }} className={`min-h-16 rounded-xl border p-3 text-left ${mode === option.key ? 'border-zone-cyan bg-ds-ground text-white' : 'border-line bg-ds-surface-raised'}`}>
            <span className="block text-sm font-bold">{option.title}</span>
            <span className={`text-xs ${mode === option.key ? 'text-white/70' : 'text-ink-muted'}`}>{option.body}</span>
          </button>
        ))}
      </div>

      {mode === 'NEARBY' && me && (
        <div className="rounded-2xl border border-line bg-ds-surface-raised p-4 text-sm">
          {/* Members of any age can use nearby invitations, within their own age group (under 16, or 16 and over); the server checks the group. */}
          {!me.hasDateOfBirth ? (
            <p className="text-ink-soft">Nearby invitations need your date of birth, so you only meet members in your own age group. <Link href="/account/profile" className="font-semibold text-acacia-700 underline">Add your date of birth</Link> first.</p>
          ) : (
            <div className="grid gap-3">
              <div className="flex items-center justify-between gap-3">
                <span><span className="block font-semibold">Receive nearby invitations</span><span className="text-xs text-ink-muted">Members in your age group within 2 km can invite you. Off by default.</span></span>
                <button type="button" role="switch" aria-checked={me.nearbyGaming} onClick={toggleNearby} aria-label="Receive nearby invitations" className="relative inline-flex h-11 w-14 shrink-0 items-center justify-center"><span className={`relative h-7 w-12 rounded-full ${me.nearbyGaming ? 'bg-ds-primary' : 'bg-ds-surface-sunken'}`}><span className={`absolute top-1 h-5 w-5 rounded-full bg-ds-surface-raised transition-all ${me.nearbyGaming ? 'left-6' : 'left-1'}`} /></span></button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-ds-surface-sunken p-3">
                <span className="text-xs text-ink-soft">{me.locationRecent ? '✓ Approximate location shared (rounded to about 500 m, kept for 2 hours). Nobody sees it.' : 'Share your approximate location to send or receive nearby invitations. It is rounded to about 500 m and never shown to anyone.'}</span>
                <button type="button" onClick={shareLocation} className="h-10 rounded-full border border-line bg-ds-surface-raised px-4 text-sm font-semibold">{me.locationRecent ? 'Update' : 'Share approximate location'}</button>
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'FRIENDS' && (
        <div className="rounded-2xl border border-line bg-ds-surface-raised p-4 text-sm">
          {friends.length === 0 ? <p className="text-ink-muted">You have no game friends yet.</p> : (
            <>
              <p className="font-semibold">Invite (all friends if none chosen)</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {friends.map((row) => (
                  <label key={row.member.id} className={`chip cursor-pointer ${chosen.includes(row.member.id) ? 'chip-active' : ''}`}>
                    <input type="checkbox" className="sr-only" checked={chosen.includes(row.member.id)} onChange={() => setChosen((list) => (list.includes(row.member.id) ? list.filter((id) => id !== row.member.id) : [...list, row.member.id]))} />
                    {name(row.member)}
                  </label>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {!(mode === 'NEARBY' && me && !me.hasDateOfBirth) && (
        <form onSubmit={send} className="grid gap-3 rounded-2xl border border-line bg-ds-surface-raised p-4">
          <h3 className="font-bold">{mode === 'NEARBY' ? 'Invite players nearby' : mode === 'FRIENDS' ? 'Invite your friends to play' : 'Create an invitation link'}</h3>
          {error && <p role="status" className="text-sm text-ink-soft">{error}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-semibold">Game<input required minLength={2} maxLength={60} value={form.game} onChange={(event) => setForm((f) => ({ ...f, game: event.target.value }))} className="field" placeholder="Free Fire" /></label>
            <label className="grid gap-1 text-sm font-semibold">Platform<Select value={form.platform} onChange={(event) => setForm((f) => ({ ...f, platform: event.target.value }))} className="field">{GAMING_PLATFORMS.map((p) => <option key={p}>{p}</option>)}</Select></label>
            <label className="grid gap-1 text-sm font-semibold">Players needed<input type="number" min={1} max={10} value={form.slotsNeeded} onChange={(event) => setForm((f) => ({ ...f, slotsNeeded: Number(event.target.value) }))} className="field" /></label>
            <label className="grid gap-1 text-sm font-semibold">Play style<Select value={form.playStyle} onChange={(event) => setForm((f) => ({ ...f, playStyle: event.target.value }))} className="field">{PLAY_STYLES.map((p) => <option key={p}>{p}</option>)}</Select></label>
            {mode === 'NEARBY' && <label className="grid gap-1 text-sm font-semibold">Approximate meeting area (optional)<input maxLength={120} value={form.meetingArea} onChange={(event) => setForm((f) => ({ ...f, meetingArea: event.target.value }))} className="field" placeholder="near Mlimani City food court" /><span className="text-xs font-normal text-ink-muted">A public place by name — no addresses, coordinates or map pins.</span></label>}
            <label className="grid gap-1 text-sm font-semibold">Expires after<Select value={form.minutes} onChange={(event) => setForm((f) => ({ ...f, minutes: Number(event.target.value) }))} className="field">{(mode === 'NEARBY' ? [5, 10, 15, 30, 60] : [10, 30, 60, 180, 720, 1440]).map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutes` : `${m / 60} hour${m > 60 ? 's' : ''}`}</option>)}</Select></label>
          </div>
          <label className="grid gap-1 text-sm font-semibold">Message (optional)<input maxLength={300} value={form.message} onChange={(event) => setForm((f) => ({ ...f, message: event.target.value }))} className="field" placeholder="Need two more for a squad match" /></label>
          <button className="h-12 rounded-full bg-zone-cyan text-sm font-bold text-acacia-700">{mode === 'EXTERNAL' ? 'Create link' : 'Send invitation'}</button>
          {result && (
            <div className="rounded-xl bg-ds-surface-sunken p-3 text-sm">
              {result.link ? (
                <>
                  <p className="font-semibold">Your invitation link</p>
                  <p className="mt-1 break-all rounded-lg bg-ds-surface-raised px-2 py-1 font-mono text-xs">{result.link}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" onClick={() => navigator.clipboard?.writeText(result.link!).then(() => setError('Link copied.'))} className="h-10 rounded-full border border-line bg-ds-surface-raised px-4 text-sm font-semibold">Copy</button>
                    <a href={`https://wa.me/?text=${encodeURIComponent(`Join me for ${form.game} on Enhakkore: ${result.link}`)}`} target="_blank" rel="noreferrer noopener" className="inline-flex h-10 items-center rounded-full border border-line bg-ds-surface-raised px-4 text-sm font-semibold">Share on WhatsApp</a>
                    {typeof navigator !== 'undefined' && 'share' in navigator && <button type="button" onClick={() => navigator.share({ title: 'Gaming invitation', url: result.link! }).catch(() => undefined)} className="h-10 rounded-full border border-line bg-ds-surface-raised px-4 text-sm font-semibold">Share…</button>}
                  </div>
                  <p className="mt-2 text-xs text-ink-muted">The link carries no location or contact details. You can cancel it any time.</p>
                </>
              ) : (
                <p>{result.reached ? 'Sent. ' : 'Nobody is available right now. '}<Link href={`/gaming/invites/${result.id}`} className="font-semibold text-acacia-700 underline">Open the invitation</Link></p>
              )}
            </div>
          )}
        </form>
      )}

      <div className="rounded-2xl border border-line bg-ds-surface-raised p-4">
        <h3 className="font-bold">My invitations</h3>
        <ul className="mt-2 grid gap-2 text-sm">
          {invites === null ? <li className="text-ink-muted">Loading…</li> : invites.created.length + invites.received.length === 0 ? <li className="text-ink-muted">None yet.</li> : [...invites.created, ...invites.received].map((invite) => (
            <li key={invite.id}>
              <Link href={`/gaming/invites/${invite.id}`} className="flex items-center justify-between gap-2 rounded-lg bg-ds-surface-sunken px-3 py-2">
                <span className="min-w-0 truncate">{invite.isRequester ? 'You' : invite.requester?.name}: {invite.game} · {invite.platform}</span>
                <span className="shrink-0 text-xs font-bold">{invite.status === 'OPEN' ? `${invite.slotsRemaining} left` : invite.status.toLowerCase()}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>

      <div className="rounded-2xl border border-line bg-ds-surface-raised p-4">
        <h3 className="font-bold">My gaming profile</h3>
        <p className="text-xs text-ink-muted">Helps friends find you in Discover Players. Shown with your username — never your phone number or location.</p>
        <label className="mt-3 grid gap-1 text-sm font-semibold">Games I play<input value={profile.games} onChange={(event) => setProfile((p) => ({ ...p, games: event.target.value }))} className="field" placeholder="Free Fire, eFootball, PUBG Mobile" /></label>
        <div className="mt-3 flex flex-wrap gap-2">
          {GAMING_PLATFORMS.map((platform) => (
            <label key={platform} className={`chip cursor-pointer ${profile.platforms.includes(platform) ? 'chip-active' : ''}`}>
              <input type="checkbox" className="sr-only" checked={profile.platforms.includes(platform)} onChange={() => setProfile((p) => ({ ...p, platforms: p.platforms.includes(platform) ? p.platforms.filter((x) => x !== platform) : [...p.platforms, platform] }))} />
              {platform}
            </label>
          ))}
        </div>
        <button type="button" onClick={saveProfile} className="mt-3 h-11 rounded-full border border-line px-5 text-sm font-semibold">Save gaming profile</button>
      </div>
    </div>
  );
}

/** Sessions the member organises or joined. */
function MySessions() {
  const [rows, setRows] = useState<{ slug: string; title: string; game: string; startsAt: string; status: string; players?: number; capacity?: number }[] | null>(null);
  useEffect(() => { void api.get<{ items: NonNullable<typeof rows> }>('/gaming/sessions/mine').then((r) => setRows(r.items)).catch(() => setRows([])); }, []);
  if (rows === null) return <p className="text-sm text-white/70">Loading…</p>;
  if (!rows.length) return <p className="text-sm text-white/70">No gaming sessions yet. <Link href="/experiences/gaming/sessions" className="font-semibold text-zone-cyan underline">Find or create one</Link>.</p>;
  return (
    <ul className="grid gap-2">{rows.map((s) => <li key={s.slug}><Link href={`/experiences/gaming/sessions/${s.slug}`} className="block rounded-2xl border border-white/10 bg-white/5 p-3"><span className="block font-bold">{s.title}</span><span className="block text-xs text-white/70">{s.game} · {new Date(s.startsAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} · {s.status.toLowerCase()}</span></Link></li>)}</ul>
  );
}

/** Gaming chats, notifications and history live in the shared Chats and Notifications screens, filtered to gaming. */
function GamingLinks() {
  const links = [
    { href: '/chats?section=GAMING', label: 'All gaming chats', note: 'Guild, tournament, competition, match, community and session chats' },
    { href: '/chats?section=GAMING&kind=GUILD', label: 'Guild chats', note: '' },
    { href: '/chats?section=GAMING&kind=TOURNAMENT', label: 'Tournament chats', note: '' },
    { href: '/chats?section=GAMING&kind=COMPETITION', label: 'Guild competition chats', note: '' },
    { href: '/chats?section=GAMING&kind=MATCH', label: 'Match chats', note: '' },
    { href: '/account/notifications?tab=gaming', label: 'Gaming notifications', note: 'Applications, challenges, matches, results' },
    { href: '/account/notifications?section=activity', label: 'Gaming history', note: 'Everything you did, newest first' },
    { href: '/experiences/gaming/communities', label: 'My gaming communities', note: 'Communities and their chats' },
  ];
  return (
    <ul className="grid gap-2 sm:grid-cols-2">{links.map((l) => <li key={l.href}><Link href={l.href} className="block rounded-2xl border border-white/10 bg-white/5 p-3 hover:border-zone-cyan/60"><span className="block font-bold">{l.label} →</span>{l.note && <span className="block text-xs text-white/70">{l.note}</span>}</Link></li>)}</ul>
  );
}
