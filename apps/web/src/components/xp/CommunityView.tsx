'use client';

import { askConfirm } from '@/components/ui/AskSheet';
import { touchScreen } from '@/lib/keyboard';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { GroupLookEditor } from './XpForms';
import { CommunityTile, PRIMARY, SECONDARY, SUB_ICON, XpEmpty, when, type CommunityTileData } from './XpUI';

export interface CommunityData {
  community: CommunityTileData & { description: string | null; rules: string | null; kind: string; chatEnabled: boolean; scope: string; accessType?: string; noGroups?: boolean };
  parent: CommunityTileData | null;
  club: { name: string; slug: string; logoUrl: string | null; verified: boolean } | null;
  groups: (CommunityTileData & { mine: boolean })[];
  announcements: { id: string; title: string; body: string; createdAt: string }[];
  team: { id: string; name: string; username: string | null; avatarUrl: string | null; role: string }[];
  activities: { id: string; slug: string; title: string; href: string; image: string | null; startsAt: string | null; where: string | null; host: string | null; joined: number; capacity: number | null }[];
  viewer: { isMember: boolean; status: string | null; role: string | null; inParent: boolean; canManage: boolean; canModerate: boolean; isStaff: boolean } | null;
}

/**
 * A community (or a group inside one): cover, name, verification, country,
 * real member count and privacy; Join, Notifications and Share; then
 * Overview, Groups, Posts, Events and Members. Joining the community never
 * joins its groups — each group is joined on its own.
 */
export function CommunityView({ initial }: { initial: CommunityData }) {
  const { status } = useSession();
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const isGroup = data.community.kind === 'GROUP';
  type Tab = 'overview' | 'groups' | 'posts' | 'events' | 'members';
  const [tab, setTab] = useState<Tab>(isGroup ? 'overview' : 'groups');
  const [filter, setFilter] = useState('');
  const [joining, setJoining] = useState<string | null>(null);
  const [notify, setNotify] = useState<boolean | null>(null);
  const c = data.community;
  const refresh = useCallback(async () => setData(await api.get<CommunityData>(`/public/xp/communities/${c.slug}`)), [c.slug]);

  useEffect(() => {
    if (status !== 'authenticated') return;
    void refresh().catch(() => undefined);
  }, [status, refresh]);
  const v = data.viewer;
  useEffect(() => {
    if (!v?.isMember) return setNotify(null);
    void api.get<{ on: boolean }>(`/community/xp/communities/${c.slug}/notifications`).then((r) => setNotify(r.on)).catch(() => undefined);
  }, [v?.isMember, c.slug]);

  const signIn = () => router.push(`/signin?next=${encodeURIComponent(window.location.pathname)}`);
  const join = async () => {
    if (status !== 'authenticated') return signIn();
    setBusy(true);
    setNote('');
    try {
      const r = await api.post<{ joined: boolean; message?: string; chatId?: string | null }>(`/community/xp/communities/${c.slug}/join`, {});
      // A group (or a member-run community without groups) goes straight to its chat, as before.
      if (r.joined && r.chatId && c.chatEnabled && (isGroup || (!c.official && !c.groups))) return router.push(`/account/chats/${r.chatId}`);
      setNote(r.joined ? (isGroup ? 'You joined the group. It is in your Chats.' : 'You joined. Now choose the groups you want — each one is joined separately.') : r.message ?? 'Request sent.');
      await refresh();
      if (r.joined && !isGroup) setTab('groups');
    } catch (e) {
      setNote(e instanceof ApiError ? e.message : 'Could not join. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const leave = async () => {
    if (!(await askConfirm(isGroup ? 'Leave this group?' : 'Leave this community and its groups?'))) return;
    setBusy(true);
    try { await api.post(`/community/xp/communities/${c.slug}/leave`, {}); await refresh(); } finally { setBusy(false); }
  };
  const joinGroup = async (g: CommunityTileData & { mine: boolean }) => {
    if (status !== 'authenticated') return signIn();
    setJoining(g.slug);
    try {
      const r = await api.post<{ joined: boolean; message?: string; chatId?: string | null }>(`/community/xp/communities/${g.slug}/join`, {});
      // Joined: straight into the group's chat (Chats), as when joining from the group's own page.
      if (r.joined && r.chatId && g.chatEnabled !== false) return router.push(`/account/chats/${r.chatId}`);
      setNote(r.joined ? `You joined ${g.name}. It is in your Chats.` : r.message ?? 'Request sent.');
      await refresh();
    } catch (e) {
      setNote(e instanceof ApiError ? e.message : 'Could not join the group.');
    } finally {
      setJoining(null);
    }
  };
  const share = async () => {
    const url = window.location.href;
    if (navigator.share) await navigator.share({ title: c.name, url }).catch(() => undefined);
    else { await navigator.clipboard?.writeText(url); setNote('Link copied — send it to friends.'); }
  };
  const toggleNotify = async () => {
    if (notify === null) return;
    const next = !notify;
    setNotify(next);
    await api.post(`/community/xp/communities/${c.slug}/notifications`, { on: next }).catch(() => setNotify(!next));
  };
  const groups = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return [...data.groups].filter((g) => !needle || `${g.name} ${g.region ?? ''}`.toLowerCase().includes(needle)).sort((a, b) => Number(b.mine) - Number(a.mine) || b.members - a.members || a.name.localeCompare(b.name));
  }, [data.groups, filter]);
  const topicGroups = groups.filter((g) => !g.region);
  const localGroups = groups.filter((g) => !!g.region);
  const chatHref = `/account/chats/open?type=COMMUNITY&id=${c.id}`;
  const privacy = c.accessType === 'PRIVATE' ? 'Private' : c.accessType === 'APPROVAL' ? 'Approval needed' : 'Public';
  const tabs: { key: Tab; label: string }[] = [
    { key: 'overview', label: 'Overview' },
    ...(isGroup ? [] : [{ key: 'groups' as const, label: `Groups${c.groups ? ` (${c.groups})` : ''}` }]),
    { key: 'posts', label: 'Posts' },
    { key: 'events', label: `Events${data.activities.length ? ` (${data.activities.length})` : ''}` },
    { key: 'members', label: 'Members' },
  ];

  const GroupRow = ({ g }: { g: CommunityTileData & { mine: boolean } }) => (
    <li className="overflow-hidden rounded-2xl border border-ds-line bg-ds-surface-raised">
      <Link href={g.href} prefetch={false} aria-hidden tabIndex={-1} className="relative block h-24 bg-gradient-to-br from-[#1a6340] via-[#217a4d] to-[#b38a52] sm:h-28">
        {g.image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={g.image} alt="" loading="lazy" className="h-full w-full object-cover" />
        )}
        <span className="absolute inset-0 bg-gradient-to-t from-black/35 to-transparent" />
      </Link>
      <div className="flex items-center gap-3 p-3 pt-0">
      <span className="-mt-7 relative h-14 w-14 shrink-0 overflow-hidden rounded-2xl bg-ds-surface-raised ring-4 ring-white shadow">
        {g.logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={g.logo} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : <span aria-hidden className="flex h-full items-center justify-center bg-ds-surface-sunken text-2xl">{SUB_ICON[g.category ?? ''] ?? '👥'}</span>}
      </span>
      <Link href={g.href} prefetch={false} className="min-w-0 flex-1 pt-2">
        <span className="flex items-center gap-1 font-bold text-ds-ink"><span className="truncate">{g.name}</span>{g.official && <span aria-label="Run by Enhakkore" className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-ds-primary text-[0.6rem] text-ds-primary-ink">✓</span>}</span>
        {g.summary && <span className="block truncate text-[0.8125rem] text-ds-ink-muted">{g.summary}</span>}
        {g.institution && <span className="block truncate text-[0.78rem] font-semibold text-ds-success">🎓 {g.institution}</span>}
        <span className="block text-[0.78rem] text-ds-ink">👥 {g.members.toLocaleString()} member{g.members === 1 ? '' : 's'} · {g.accessType === 'APPROVAL' ? 'Approval needed' : g.accessType === 'PRIVATE' ? 'Private' : 'Open'}</span>
      </Link>
      {g.mine ? (
        <Link href={g.href} className="inline-flex min-h-10 shrink-0 items-center rounded-full bg-ds-success-soft px-3 text-xs font-bold text-ds-success">Joined ✓</Link>
      ) : (
        <button type="button" disabled={joining === g.slug} onClick={() => void joinGroup(g)} className="inline-flex min-h-10 shrink-0 items-center rounded-full bg-ds-primary px-4 text-sm font-bold text-ds-primary-ink">{joining === g.slug ? '…' : g.accessType === 'APPROVAL' ? 'Request' : 'Join Group'}</button>
      )}
      </div>
    </li>
  );

  return (
    <div className="mx-auto max-w-3xl pb-10 text-ds-ink">
      {/* Cover */}
      <div className="relative aspect-[16/10] max-h-[48svh] w-full overflow-hidden bg-gradient-to-br from-[#1a6340] via-[#217a4d] to-[#b38a52] sm:aspect-[16/7] sm:rounded-b-3xl">
        {c.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={c.image} alt="" className="h-full w-full object-cover" />
        ) : <span aria-hidden className="flex h-full items-center justify-center text-7xl">{SUB_ICON[c.category ?? ''] ?? '👥'}</span>}
        <span className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-black/30" aria-hidden />
      </div>

      <div className="relative -mt-6 rounded-t-3xl bg-ds-surface-raised px-4 pt-5 sm:px-6">
        {c.logo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={c.logo} alt="" className="-mt-14 mb-2 h-20 w-20 rounded-2xl bg-ds-surface-raised object-cover shadow-md ring-4 ring-white" />
        )}
        {data.parent && <Link href={data.parent.href} className="text-sm font-semibold text-ds-ink-muted">Part of {data.parent.name} ›</Link>}
        <h1 className="mt-1 flex flex-wrap items-center gap-2 text-[1.6rem] font-extrabold leading-tight">
          {c.name}
          {c.official && <span title="Run by Enhakkore" className="inline-flex h-6 items-center gap-1 rounded-full bg-ds-primary px-2 text-xs font-bold text-ds-primary-ink">✓ Verified</span>}
        </h1>
        {c.summary && <p className="mt-1.5 text-[0.95rem] leading-relaxed text-ds-ink">{c.summary}</p>}
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-ds-ink">
          <span>📍 {c.country ?? (c.scope === 'GLOBAL' ? 'Worldwide' : '—')}</span>
          <span>👥 {c.members.toLocaleString()} member{c.members === 1 ? '' : 's'}</span>
          <span>{c.accessType === 'PRIVATE' ? '🔒' : '🌍'} {privacy}</span>
        </p>
        {data.club && <p className="mt-2 text-sm text-ds-ink">A supporter community of {data.club.name}. Not the club’s official page.</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {v?.isMember ? (
            <>
              <Link href={chatHref} className={PRIMARY}>💬 Open chat</Link>
              {v.role !== 'OWNER' && <button type="button" disabled={busy} onClick={() => void leave()} className={SECONDARY}>Joined ✓</button>}
            </>
          ) : v?.status === 'PENDING' ? (
            <span className="inline-flex min-h-11 items-center rounded-full bg-ds-surface-sunken px-5 text-sm font-semibold">Request sent</span>
          ) : (
            <button type="button" disabled={busy} onClick={() => void join()} className={`${PRIMARY} min-w-[10rem]`}>{busy ? 'Joining…' : c.accessType === 'APPROVAL' ? 'Request to join' : isGroup || !c.official ? 'Join Group' : 'Join Community'}</button>
          )}
          {v?.isMember && notify !== null && (
            <button type="button" aria-pressed={notify} onClick={() => void toggleNotify()} className={SECONDARY}>{notify ? '🔔 Notifications on' : '🔕 Notifications off'}</button>
          )}
          <button type="button" onClick={() => void share()} className={SECONDARY}>＋ Invite</button>
        </div>
        {note && <p role="status" className="mt-3 text-sm font-semibold text-ds-success">{note}</p>}
        {v?.canModerate && <JoinRequests slug={c.slug} onChange={refresh} />}

        <div role="tablist" aria-label="Community sections" className="no-scrollbar -mx-4 mt-5 flex gap-1 overflow-x-auto border-b border-ds-line bg-ds-surface-raised px-4 sm:-mx-6 sm:px-6">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={`min-h-12 shrink-0 border-b-2 px-3 text-sm font-bold ${tab === t.key ? 'border-ds-primary text-ds-primary-strong' : 'border-transparent text-ds-ink'}`}>{t.label}</button>
          ))}
        </div>

        <div className="mt-4">
          {tab === 'overview' && (
            <section className="space-y-4">
              {c.description ? <p className="whitespace-pre-line leading-relaxed text-ds-ink">{c.description}</p> : <p className="text-ds-ink">{c.summary}</p>}
              <div className="rounded-2xl bg-ds-surface-sunken p-4 text-sm">
                {c.chatEnabled ? <p>💬 The {isGroup ? 'group' : 'community'} chat is open to members.</p> : <><p className="font-bold">🔒 Community chat is currently closed.</p><p className="mt-1 text-ds-ink">Only admins can send messages. Use your group chat for discussions and activity coordination.</p></>}
                {v?.canManage && <ChatToggle slug={c.slug} enabled={c.chatEnabled} onChange={refresh} />}
                {isGroup && (v?.canManage || v?.isStaff) && <GroupLookEditor slug={c.slug} cover={c.image} logo={c.logo ?? null} onSaved={refresh} />}
              </div>
              {c.rules && <div><h2 className="font-bold">Rules</h2><p className="mt-1 whitespace-pre-line text-sm text-ds-ink">{c.rules}</p></div>}
              {isGroup && v?.isMember && <Link href={`/experiences/communities/${c.slug}/activity/new`} className={PRIMARY}>➕ Create Activity</Link>}
            </section>
          )}

          {tab === 'groups' && (
            <section aria-label="Groups" className="space-y-5">
              <div className="flex flex-wrap items-center gap-2">
                <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a group or your area…" aria-label="Find a group" className="h-11 min-w-0 flex-1 rounded-full bg-ds-surface-sunken px-4 text-sm outline-none" />
                {!c.noGroups && <Link href={status === 'authenticated' ? `/experiences/communities/${c.slug}/group/new` : `/signin?next=/experiences/communities/${c.slug}/group/new`} className="inline-flex min-h-11 items-center rounded-full border-2 border-dashed border-ds-primary px-4 text-sm font-bold text-ds-primary-strong">+ Create Group</Link>}
              </div>
              {topicGroups.length > 0 && (
                <div>
                  <h2 className="mb-2 text-sm font-extrabold uppercase tracking-wide text-ds-ink-muted">Groups</h2>
                  <ul className="space-y-2">{topicGroups.map((g) => <GroupRow key={g.id} g={g} />)}</ul>
                </div>
              )}
              {localGroups.length > 0 && (
                <div>
                  <h2 className="mb-2 text-sm font-extrabold uppercase tracking-wide text-ds-ink-muted">Local groups</h2>
                  <ul className="space-y-2">{localGroups.map((g) => <GroupRow key={g.id} g={g} />)}</ul>
                </div>
              )}
              {!groups.length && <XpEmpty title="No groups found" body="Start the first group for your area or interest." />}
            </section>
          )}

          {tab === 'posts' && (
            <section aria-label="Posts" className="space-y-3">
              {v?.canManage && <PostAnnouncement slug={c.slug} onPosted={refresh} />}
              {data.announcements.length ? data.announcements.map((a) => (
                <article key={a.id} className="rounded-2xl border border-ds-line bg-ds-surface-raised p-4">
                  <p className="flex items-center gap-2 text-sm"><span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-ds-primary">📣</span><span className="font-bold">{c.official ? 'Enhakkore Team' : 'Admins'}</span><span className="rounded-full bg-ds-primary-soft px-2 text-xs font-semibold text-ds-primary-strong">Admin</span><span className="text-ds-ink-muted">{new Date(a.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span></p>
                  <h3 className="mt-2 text-lg font-extrabold">{a.title}</h3>
                  <p className="mt-1 whitespace-pre-line text-ds-ink">{a.body}</p>
                </article>
              )) : <XpEmpty title="No posts yet" body="Announcements from the admins appear here and in your Chats." />}
            </section>
          )}

          {tab === 'events' && (
            <section aria-label="Events">
              {data.activities.length ? (
                <ul className="grid gap-3 sm:grid-cols-2">
                  {data.activities.map((a) => (
                    <li key={a.id}>
                      <Link href={a.href} className="flex gap-3 rounded-2xl border border-ds-line p-3">
                        <span className="h-20 w-24 shrink-0 overflow-hidden rounded-xl bg-ds-surface-sunken">
                          {a.image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={a.image} alt="" className="h-full w-full object-cover" />
                          ) : <span aria-hidden className="flex h-full items-center justify-center text-3xl">{SUB_ICON[c.category ?? ''] ?? '🏃'}</span>}
                        </span>
                        <span className="min-w-0">
                          <span className="line-clamp-2 font-bold">{a.title}</span>
                          <span className="block text-xs text-ds-ink-muted">{a.host}</span>
                          <span className="block text-xs text-ds-ink">📅 {when(a.startsAt)}</span>
                          {a.joined > 0 && <span className="block text-xs font-semibold">👥 {a.joined} joined</span>}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <XpEmpty title="No events or activities yet" body={isGroup ? 'Organise the first one for your group.' : 'Groups organise activities. Join one and create the first!'}>
                  {isGroup && v?.isMember ? <Link href={`/experiences/communities/${c.slug}/activity/new`} className={PRIMARY}>➕ Create Activity</Link> : !isGroup ? <button type="button" onClick={() => setTab('groups')} className={SECONDARY}>See groups</button> : null}
                </XpEmpty>
              )}
            </section>
          )}

          {tab === 'members' && <Members slug={c.slug} data={data} onChange={refresh} />}
        </div>
      </div>
    </div>
  );
}

/**
 * Members, WhatsApp style: a searchable list with admin labels. Owners,
 * admins and moderators tap someone for actions (make admin, dismiss as
 * admin, make moderator, remove) and can add people by username.
 */
type Person = { id: string; name: string; username: string | null; avatarUrl: string | null; role: string; status?: string; city?: string | null };
const ROLE_LABEL: Record<string, string> = { OWNER: 'Owner', ADMIN: 'Admin', MODERATOR: 'Moderator' };

/** Friendship with each person, from the viewer's friends list. */
type Tie = { state: 'FRIEND' | 'SENT' | 'INCOMING'; id: string };
function useTies(enabled: boolean) {
  const [ties, setTies] = useState<Map<string, Tie>>(new Map());
  const load = useCallback(async () => {
    if (!enabled) return;
    const r = await api.get<{ friends: { id: string; member: { id: string } }[]; incoming: { id: string; member: { id: string } }[]; outgoing: { id: string; member: { id: string } }[] }>('/social/friends').catch(() => null);
    if (!r) return;
    const m = new Map<string, Tie>();
    for (const x of r.outgoing) m.set(x.member.id, { state: 'SENT', id: x.id });
    for (const x of r.incoming) m.set(x.member.id, { state: 'INCOMING', id: x.id });
    for (const x of r.friends) m.set(x.member.id, { state: 'FRIEND', id: x.id });
    setTies(m);
  }, [enabled]);
  useEffect(() => { void load(); }, [load]);
  return { ties, reload: load };
}

/** Add friend from a member list; accepted friends appear in Messages. */
function FriendButton({ person, tie, onDone, context }: { person: { id: string; name: string }; tie: Tie | undefined; onDone: (note: string) => Promise<void>; context: string }) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, note: string) => {
    setBusy(true);
    try { await fn(); await onDone(note); } catch (e) { await onDone(e instanceof ApiError ? e.message : 'Could not send the request.'); } finally { setBusy(false); }
  };
  if (tie?.state === 'FRIEND') return <Link href="/account/messages" className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-ds-success-soft px-3 text-xs font-bold text-ds-success">Friends ✓</Link>;
  if (tie?.state === 'SENT') return <span className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-ds-surface-sunken px-3 text-xs font-semibold text-ds-ink-muted">Requested</span>;
  if (tie?.state === 'INCOMING') return <button type="button" disabled={busy} onClick={() => void run(() => api.post(`/social/friends/${tie.id}/respond`, { accept: true }), `You and ${person.name} are now friends — find them in Messages.`)} className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-ds-primary px-3 text-xs font-bold text-ds-primary-ink">Accept</button>;
  return <button type="button" disabled={busy} aria-label={`Add ${person.name} as a friend`} onClick={() => void run(() => api.post('/social/friends', { userId: person.id, context }), `Friend request sent to ${person.name}.`)} className="inline-flex min-h-9 shrink-0 items-center rounded-full border border-ds-ink px-3 text-xs font-bold text-ds-ink">＋ Add friend</button>;
}

function Members({ slug, data, onChange }: { slug: string; data: CommunityData; onChange: () => Promise<void> }) {
  const { status, user } = useSession();
  const { ties, reload: reloadTies } = useTies(status === 'authenticated');
  const v = data.viewer;
  const manager = !!v?.canModerate;
  const canMakeAdmin = !!v && (v.isStaff || v.role === 'OWNER' || (data.community.kind === 'GROUP' && v.canManage));
  const [people, setPeople] = useState<Person[] | null>(null);
  const [q, setQ] = useState('');
  const [sheet, setSheet] = useState<Person | null>(null);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState('');
  const load = useCallback(async () => {
    if (status !== 'authenticated') return;
    if (manager) {
      const r = await api.get<{ items: { userId: string; name: string; username: string | null; avatarUrl: string | null; role: string; status: string }[] }>(`/community/xp/communities/${slug}/members`);
      setPeople(r.items.map((m) => ({ id: m.userId, name: m.name, username: m.username, avatarUrl: m.avatarUrl, role: m.role, status: m.status })));
    } else {
      const r = await api.get<{ items: Person[] }>(`/community/xp/communities/${slug}/people`);
      setPeople(r.items);
    }
  }, [status, manager, slug]);
  useEffect(() => { void load().catch((e) => { setPeople([]); if (e instanceof ApiError && e.code === 'dob_required') setNote(e.message); }); }, [load]);
  if (status !== 'authenticated') return <p className="text-sm text-ds-ink"><Link href={`/signin?next=/experiences/communities/${slug}`} className="font-semibold underline">Sign in</Link> to see members.</p>;
  const act = async (userId: string, role: string, done: string) => {
    setNote('');
    try { await api.post(`/community/xp/communities/${slug}/roles`, { userId, role }); setNote(done); setSheet(null); await Promise.all([load(), onChange()]); }
    catch (e) { setNote(e instanceof ApiError ? e.message : 'Not allowed.'); }
  };
  const order = (r: string) => ({ OWNER: 0, ADMIN: 1, MODERATOR: 2 } as Record<string, number>)[r] ?? 3;
  const shown = (people ?? []).filter((p) => !q || `${p.name} ${p.username ?? ''}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => order(a.role) - order(b.role) || a.name.localeCompare(b.name));
  return (
    <section aria-label="Members" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-ds-ink">{people ? `${people.length.toLocaleString()} member${people.length === 1 ? '' : 's'}` : 'Members'}</p>
      </div>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search members" aria-label="Search members" className="h-11 w-full rounded-full border border-ds-line px-4 text-sm" />
      {note && <p role="status" className="text-sm font-semibold text-ds-success">{note}</p>}
      <ul className="divide-y divide-ds-line overflow-hidden rounded-2xl ring-1 ring-black/5">
        {manager && (
          <li><button type="button" onClick={() => setAdding(true)} className="flex min-h-[3.5rem] w-full items-center gap-3 px-3 text-left font-semibold"><span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#25d366] text-white" aria-hidden>＋</span>Add members</button></li>
        )}
        {people === null ? <li className="p-4 text-sm">Loading…</li> : shown.map((p) => (
          <li key={p.id} className="flex items-center gap-2 pr-3">
            <button type="button" onClick={() => (manager ? setSheet(p) : p.username ? (window.location.href = `/u/${p.username}`) : undefined)} className="flex min-h-[3.5rem] min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left">
              {p.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.avatarUrl} alt="" className="h-10 w-10 rounded-full object-cover" />
              ) : <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-ds-surface-sunken text-sm font-bold text-ds-ink-muted">{p.name.slice(0, 1)}</span>}
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.name}</span><span className="block truncate text-xs text-ds-ink-muted">{p.username ? `@${p.username}` : ''}{p.status && p.status !== 'ACTIVE' ? ` · ${p.status.toLowerCase()}` : ''}</span></span>
              {ROLE_LABEL[p.role] && <span className="shrink-0 rounded-md bg-ds-success-soft px-1.5 py-0.5 text-[0.7rem] font-semibold text-ds-success">{data.community.kind === 'GROUP' && p.role === 'ADMIN' ? 'Group admin' : ROLE_LABEL[p.role]}</span>}
            </button>
            {user && p.id !== user.id && !(p.role === 'OWNER' && data.community.official) && <FriendButton person={p} tie={ties.get(p.id)} context={`meeting in ${data.community.name}`} onDone={async (n) => { setNote(n); await reloadTies(); }} />}
          </li>
        ))}
        {people && !shown.length && <li className="p-4 text-sm text-ds-ink-muted">{q ? 'No one matches.' : 'No members yet.'}</li>}
      </ul>

      {sheet && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center" onClick={() => setSheet(null)} role="dialog" aria-label={`Actions for ${sheet.name}`}>
          <div className="w-full max-w-md rounded-t-3xl bg-ds-surface-raised pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-ds-line-strong" aria-hidden />
            <p className="px-5 py-2 text-center text-sm font-semibold text-ds-ink-muted">{sheet.name}{sheet.username ? ` · @${sheet.username}` : ''}</p>
            <ul className="divide-y divide-ds-line text-[0.95rem]">
              {sheet.username && <li><Link href={`/u/${sheet.username}`} className="block px-5 py-3.5">View profile</Link></li>}
              {sheet.role !== 'OWNER' && (
                <>
                  {canMakeAdmin && sheet.role !== 'ADMIN' && <li><button type="button" onClick={() => void act(sheet.id, 'ADMIN', `${sheet.name} is now an admin.`)} className="w-full px-5 py-3.5 text-left">Make {data.community.kind === 'GROUP' ? 'group ' : ''}admin</button></li>}
                  {canMakeAdmin && sheet.role === 'ADMIN' && <li><button type="button" onClick={() => void act(sheet.id, 'MEMBER', `${sheet.name} is no longer an admin.`)} className="w-full px-5 py-3.5 text-left">Dismiss as admin</button></li>}
                  {sheet.role === 'MEMBER' && <li><button type="button" onClick={() => void act(sheet.id, 'MODERATOR', `${sheet.name} is now a moderator.`)} className="w-full px-5 py-3.5 text-left">Make moderator</button></li>}
                  {sheet.role === 'MODERATOR' && <li><button type="button" onClick={() => void act(sheet.id, 'MEMBER', `${sheet.name} is no longer a moderator.`)} className="w-full px-5 py-3.5 text-left">Dismiss as moderator</button></li>}
                  <li><button type="button" onClick={async () => { if ((await askConfirm(`Remove ${sheet.name} from ${data.community.name}?`))) void act(sheet.id, 'REMOVE', `${sheet.name} was removed.`); }} className="w-full px-5 py-3.5 text-left font-semibold text-ds-danger">Remove {sheet.name.split(' ')[0]}</button></li>
                </>
              )}
              <li><button type="button" onClick={() => setSheet(null)} className="w-full px-5 py-3.5 text-left text-ds-ink-muted">Cancel</button></li>
            </ul>
          </div>
        </div>
      )}

      {adding && <AddMembers slug={slug} onClose={() => setAdding(false)} onAdded={async (name) => { setNote(`${name} was added.`); await Promise.all([load(), onChange()]); }} />}
    </section>
  );
}

/** "Add participant": find members by username and add them; each is told and can leave. */
function AddMembers({ slug, onClose, onAdded }: { slug: string; onClose: () => void; onAdded: (name: string) => Promise<void> }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; name: string; username: string | null; avatarUrl: string | null }[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    const term = q.trim().replace(/^@/, '');
    if (term.length < 2) return setFound([]);
    const t = setTimeout(() => { void api.get<{ items: { username: string; firstName: string; avatarUrl: string | null }[] }>(`/community/usernames?q=${encodeURIComponent(term)}`).then((r) => setFound((r.items ?? []).map((x) => ({ id: x.username, name: x.firstName, username: x.username, avatarUrl: x.avatarUrl })))).catch(() => setFound([])); }, 250);
    return () => clearTimeout(t);
  }, [q]);
  const add = async (username: string) => {
    setError('');
    try { const r = await api.post<{ name: string }>(`/community/xp/communities/${slug}/add`, { username }); await onAdded(r.name); onClose(); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not add.'); }
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose} role="dialog" aria-label="Add members">
      <div className="max-h-[80svh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-ds-surface-raised p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <p className="text-center font-bold">Add members</p>
        <form onSubmit={(e) => { e.preventDefault(); if (q.trim()) void add(q.trim()); }} className="mt-3 flex gap-2">
          <input autoFocus={!touchScreen()} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or @username" aria-label="Search name or username" className="h-11 min-w-0 flex-1 rounded-full border border-ds-line px-4 text-sm" />
          <button className="h-11 rounded-full bg-[#25d366] px-4 text-sm font-bold text-white">Add</button>
        </form>
        {error && <p className="mt-2 text-sm text-ds-danger">{error}</p>}
        <ul className="mt-2 divide-y divide-ds-line">
          {found.filter((p) => p.username).map((p) => (
            <li key={p.id}><button type="button" onClick={() => void add(p.username!)} className="flex min-h-[3.25rem] w-full items-center gap-3 text-left">
              {p.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.avatarUrl} alt="" className="h-9 w-9 rounded-full object-cover" />
              ) : <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-ds-surface-sunken text-sm font-bold">{p.name.slice(0, 1)}</span>}
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.name}</span><span className="block text-xs text-ds-ink-muted">@{p.username}</span></span>
              <span className="text-sm font-bold text-ds-success">Add</span>
            </button></li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function PostAnnouncement({ slug, onPosted }: { slug: string; onPosted: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={SECONDARY}>📣 Post an announcement</button>;
  return (
    <form className="space-y-2 rounded-2xl bg-ds-surface-raised p-4 ring-1 ring-black/10" onSubmit={async (e) => { e.preventDefault(); setError(''); try { await api.post(`/community/xp/communities/${slug}/announcements`, { title, body }); setTitle(''); setBody(''); setOpen(false); await onPosted(); } catch (err) { setError(err instanceof ApiError ? err.message : 'Could not post.'); } }}>
      <input required minLength={3} maxLength={140} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" aria-label="Announcement title" className="h-11 w-full rounded-xl border border-ds-line px-3" />
      <textarea required minLength={3} maxLength={4000} rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What should members know?" aria-label="Announcement" className="w-full rounded-xl border border-ds-line p-3" />
      {error && <p className="text-sm text-ds-danger">{error}</p>}
      <div className="flex gap-2"><button className={PRIMARY}>Post to all members</button><button type="button" onClick={() => setOpen(false)} className={SECONDARY}>Cancel</button></div>
    </form>
  );
}

function ChatToggle({ slug, enabled, onChange }: { slug: string; enabled: boolean; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await api.post(`/community/xp/communities/${slug}/chat`, { enabled: !enabled }); await onChange(); } finally { setBusy(false); } }} className={`${SECONDARY} mt-3`}>
      {enabled ? 'Close the chat (announcements only)' : 'Open the chat to members'}
    </button>
  );
}

/** Team: who runs it; managers see members and can change roles (the server decides who may). */
function Team({ data, onChange }: { data: CommunityData; onChange: () => Promise<void> }) {
  const [members, setMembers] = useState<{ userId: string; name: string; username: string | null; role: string; status: string }[] | null>(null);
  const [error, setError] = useState('');
  const v = data.viewer;
  const load = () => api.get<{ items: NonNullable<typeof members> }>(`/community/xp/communities/${data.community.slug}/members`).then((r) => setMembers(r.items)).catch(() => setMembers([]));
  useEffect(() => { if (v?.canModerate) void load(); }, [v?.canModerate]); // eslint-disable-line react-hooks/exhaustive-deps
  const setRole = async (userId: string, role: string) => {
    setError('');
    try {
      await api.post(`/community/xp/communities/${data.community.slug}/roles`, { userId, role });
      await Promise.all([load(), onChange()]);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Not allowed.');
    }
  };
  return (
    <section aria-label="Team" className="space-y-3">
      <p className="text-sm text-ds-ink">{data.community.official ? 'Run by Enhakkore. ' : ''}{data.community.kind === 'GROUP' ? 'The group admin manages the group within the community rules.' : 'Enhakkore appoints the community admins.'}</p>
      <ul className="space-y-2">
        {data.team.length ? data.team.map((m) => <li key={m.id} className="flex items-center justify-between rounded-xl bg-ds-surface-sunken px-3 py-2 text-sm"><span className="font-semibold">{m.username ? `@${m.username}` : m.name}</span><span className="rounded-full bg-ds-surface-raised px-2 py-0.5 text-xs font-bold">{m.role}</span></li>) : <li className="text-sm text-ds-ink-muted">The Enhakkore team runs this {data.community.kind === 'GROUP' ? 'group' : 'community'}.</li>}
      </ul>
      {v?.canModerate && (
        <div className="rounded-2xl bg-ds-surface-raised p-4 ring-1 ring-black/10">
          <h3 className="font-bold">Members</h3>
          {error && <p className="mt-1 text-sm text-ds-danger">{error}</p>}
          {members === null ? <p className="text-sm">Loading…</p> : (
            <ul className="mt-2 divide-y divide-ds-line">
              {members.map((m) => (
                <li key={m.userId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span>{m.username ? `@${m.username}` : m.name} <span className="text-ds-ink-muted">· {m.role.toLowerCase()}{m.status !== 'ACTIVE' ? ` · ${m.status.toLowerCase()}` : ''}</span></span>
                  {m.role !== 'OWNER' && (
                    <span className="flex flex-wrap gap-1">
                      {m.role !== 'MODERATOR' && <button type="button" onClick={() => void setRole(m.userId, 'MODERATOR')} className="min-h-9 rounded-full border px-3 text-xs font-semibold">Make moderator</button>}
                      {v.isStaff && m.role !== 'ADMIN' && <button type="button" onClick={() => void setRole(m.userId, 'ADMIN')} className="min-h-9 rounded-full border px-3 text-xs font-semibold">Make admin</button>}
                      {m.role !== 'MEMBER' && <button type="button" onClick={() => void setRole(m.userId, 'MEMBER')} className="min-h-9 rounded-full border px-3 text-xs font-semibold">Demote</button>}
                      <button type="button" onClick={() => void setRole(m.userId, 'REMOVE')} className="min-h-9 rounded-full border border-ds-danger px-3 text-xs font-semibold text-ds-danger">Remove</button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

/** People waiting to be let in (groups whose admins accept each member). */
function JoinRequests({ slug, onChange }: { slug: string; onChange: () => Promise<void> }) {
  const [rows, setRows] = useState<{ userId: string; message: string | null; member: { name: string } }[]>([]);
  const load = () => api.get<{ items: typeof rows }>(`/community/groups/${slug}/requests`).then((r) => setRows(r.items)).catch(() => setRows([]));
  useEffect(() => { void load(); }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows.length) return null;
  const answer = async (userId: string, accept: boolean) => {
    await api.post(`/community/groups/${slug}/requests/${userId}`, { accept }).catch(() => undefined);
    await load();
    await onChange();
  };
  return (
    <div className="mt-4 rounded-2xl bg-ds-primary-soft p-4">
      <h2 className="font-bold">Join requests ({rows.length})</h2>
      <ul className="mt-2 space-y-2">
        {rows.map((r) => (
          <li key={r.userId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span><strong>{r.member.name}</strong>{r.message ? ` — “${r.message}”` : ''}</span>
            <span className="flex gap-1">
              <button type="button" onClick={() => void answer(r.userId, true)} className="min-h-10 rounded-full bg-ds-success px-4 text-xs font-bold text-ds-surface">Accept</button>
              <button type="button" onClick={() => void answer(r.userId, false)} className="min-h-10 rounded-full border px-4 text-xs font-bold">Decline</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
