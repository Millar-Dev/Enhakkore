'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { CommunityTile, PRIMARY, SECONDARY, SUB_ICON, XpEmpty, when, type CommunityTileData } from './XpUI';

export interface CommunityData {
  community: CommunityTileData & { description: string | null; rules: string | null; kind: string; chatEnabled: boolean; scope: string; accessType?: string };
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
    if (!window.confirm(isGroup ? 'Leave this group?' : 'Leave this community and its groups?')) return;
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
    <li className="flex items-center gap-3 rounded-2xl border border-[#ebebeb] bg-white p-3">
      <Link href={g.href} prefetch={false} className="min-w-0 flex-1">
        <span className="flex items-center gap-1 font-bold text-[#222]"><span className="truncate">{g.name}</span>{g.official && <span aria-label="Run by Enhakkore" className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#2563eb] text-[0.6rem] text-white">✓</span>}</span>
        {g.summary && <span className="block truncate text-[0.8125rem] text-[#717171]">{g.summary}</span>}
        <span className="block text-[0.78rem] text-[#484848]">👥 {g.members.toLocaleString()} member{g.members === 1 ? '' : 's'} · {g.accessType === 'APPROVAL' ? 'Approval needed' : g.accessType === 'PRIVATE' ? 'Private' : 'Open'}</span>
      </Link>
      {g.mine ? (
        <Link href={g.href} className="inline-flex min-h-10 shrink-0 items-center rounded-full bg-[#ecfbf1] px-3 text-xs font-bold text-[#0b6b3a]">Joined ✓</Link>
      ) : (
        <button type="button" disabled={joining === g.slug} onClick={() => void joinGroup(g)} className="inline-flex min-h-10 shrink-0 items-center rounded-full bg-[#222] px-4 text-sm font-bold text-white">{joining === g.slug ? '…' : g.accessType === 'APPROVAL' ? 'Request' : 'Join Group'}</button>
      )}
    </li>
  );

  return (
    <div className="mx-auto max-w-3xl pb-10 text-[#222]">
      {/* Cover */}
      <div className="relative aspect-[16/10] max-h-[48svh] w-full overflow-hidden bg-gradient-to-br from-[#0f3d2a] via-[#16a34a] to-[#0ea5e9] sm:aspect-[16/7] sm:rounded-b-3xl">
        {c.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={c.image} alt="" className="h-full w-full object-cover" />
        ) : <span aria-hidden className="flex h-full items-center justify-center text-7xl">{SUB_ICON[c.category ?? ''] ?? '👥'}</span>}
        <span className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-black/30" aria-hidden />
      </div>

      <div className="relative -mt-6 rounded-t-3xl bg-white px-4 pt-5 sm:px-6">
        {data.parent && <Link href={data.parent.href} className="text-sm font-semibold text-[#717171]">Part of {data.parent.name} ›</Link>}
        <h1 className="mt-1 flex flex-wrap items-center gap-2 text-[1.6rem] font-extrabold leading-tight">
          {c.name}
          {c.official && <span title="Run by Enhakkore" className="inline-flex h-6 items-center gap-1 rounded-full bg-[#2563eb] px-2 text-xs font-bold text-white">✓ Verified</span>}
        </h1>
        {c.summary && <p className="mt-1.5 text-[0.95rem] leading-relaxed text-[#484848]">{c.summary}</p>}
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-[#484848]">
          <span>📍 {c.country ?? (c.scope === 'GLOBAL' ? 'Worldwide' : '—')}</span>
          <span>👥 {c.members.toLocaleString()} member{c.members === 1 ? '' : 's'}</span>
          <span>{c.accessType === 'PRIVATE' ? '🔒' : '🌍'} {privacy}</span>
        </p>
        {data.club && <p className="mt-2 text-sm text-[#484848]">A supporter community of {data.club.name}. Not the club’s official page.</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {v?.isMember ? (
            <>
              <Link href={chatHref} className={PRIMARY}>💬 Open chat</Link>
              {v.role !== 'OWNER' && <button type="button" disabled={busy} onClick={() => void leave()} className={SECONDARY}>Joined ✓</button>}
            </>
          ) : v?.status === 'PENDING' ? (
            <span className="inline-flex min-h-11 items-center rounded-full bg-[#f7f7f7] px-5 text-sm font-semibold">Request sent</span>
          ) : (
            <button type="button" disabled={busy} onClick={() => void join()} className={`${PRIMARY} min-w-[10rem]`}>{busy ? 'Joining…' : c.accessType === 'APPROVAL' ? 'Request to join' : isGroup || !c.official ? 'Join Group' : 'Join Community'}</button>
          )}
          {v?.isMember && notify !== null && (
            <button type="button" aria-pressed={notify} onClick={() => void toggleNotify()} className={SECONDARY}>{notify ? '🔔 Notifications on' : '🔕 Notifications off'}</button>
          )}
          <button type="button" onClick={() => void share()} className={SECONDARY}>＋ Invite</button>
        </div>
        {note && <p role="status" className="mt-3 text-sm font-semibold text-[#0b6b3a]">{note}</p>}
        {v?.canModerate && <JoinRequests slug={c.slug} onChange={refresh} />}

        <div role="tablist" aria-label="Community sections" className="no-scrollbar -mx-4 mt-5 flex gap-1 overflow-x-auto border-b border-[#ebebeb] bg-white px-4 sm:-mx-6 sm:px-6">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={`min-h-12 shrink-0 border-b-2 px-3 text-sm font-bold ${tab === t.key ? 'border-[#E31C5F] text-[#E31C5F]' : 'border-transparent text-[#484848]'}`}>{t.label}</button>
          ))}
        </div>

        <div className="mt-4">
          {tab === 'overview' && (
            <section className="space-y-4">
              {c.description ? <p className="whitespace-pre-line leading-relaxed text-[#333]">{c.description}</p> : <p className="text-[#484848]">{c.summary}</p>}
              <div className="rounded-2xl bg-[#f7f7f7] p-4 text-sm">
                {c.chatEnabled ? <p>💬 The {isGroup ? 'group' : 'community'} chat is open to members.</p> : <><p className="font-bold">🔒 Community chat is currently closed.</p><p className="mt-1 text-[#484848]">Only admins can send messages. Use your group chat for discussions and activity coordination.</p></>}
                {v?.canManage && <ChatToggle slug={c.slug} enabled={c.chatEnabled} onChange={refresh} />}
              </div>
              {c.rules && <div><h2 className="font-bold">Rules</h2><p className="mt-1 whitespace-pre-line text-sm text-[#484848]">{c.rules}</p></div>}
              {isGroup && v?.isMember && <Link href={`/experiences/communities/${c.slug}/activity/new`} className={PRIMARY}>➕ Create Activity</Link>}
            </section>
          )}

          {tab === 'groups' && (
            <section aria-label="Groups" className="space-y-5">
              <div className="flex flex-wrap items-center gap-2">
                <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a group or your area…" aria-label="Find a group" className="h-11 min-w-0 flex-1 rounded-full bg-[#f7f7f7] px-4 text-sm outline-none" />
                <Link href={status === 'authenticated' ? `/experiences/communities/${c.slug}/group/new` : `/signin?next=/experiences/communities/${c.slug}/group/new`} className="inline-flex min-h-11 items-center rounded-full border-2 border-dashed border-[#f59e0b] px-4 text-sm font-bold text-[#b45309]">+ Create Group</Link>
              </div>
              {topicGroups.length > 0 && (
                <div>
                  <h2 className="mb-2 text-sm font-extrabold uppercase tracking-wide text-[#717171]">Groups</h2>
                  <ul className="space-y-2">{topicGroups.map((g) => <GroupRow key={g.id} g={g} />)}</ul>
                </div>
              )}
              {localGroups.length > 0 && (
                <div>
                  <h2 className="mb-2 text-sm font-extrabold uppercase tracking-wide text-[#717171]">Local groups</h2>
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
                <article key={a.id} className="rounded-2xl border border-[#ebebeb] bg-white p-4">
                  <p className="flex items-center gap-2 text-sm"><span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#FFC53D]">📣</span><span className="font-bold">{c.official ? 'Enhakkore Team' : 'Admins'}</span><span className="rounded-full bg-[#eef5ff] px-2 text-xs font-semibold text-[#2563eb]">Admin</span><span className="text-[#717171]">{new Date(a.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span></p>
                  <h3 className="mt-2 text-lg font-extrabold">{a.title}</h3>
                  <p className="mt-1 whitespace-pre-line text-[#333]">{a.body}</p>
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
                      <Link href={a.href} className="flex gap-3 rounded-2xl border border-[#ebebeb] p-3">
                        <span className="h-20 w-24 shrink-0 overflow-hidden rounded-xl bg-[#e8f5ee]">
                          {a.image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={a.image} alt="" className="h-full w-full object-cover" />
                          ) : <span aria-hidden className="flex h-full items-center justify-center text-3xl">{SUB_ICON[c.category ?? ''] ?? '🏃'}</span>}
                        </span>
                        <span className="min-w-0">
                          <span className="line-clamp-2 font-bold">{a.title}</span>
                          <span className="block text-xs text-[#717171]">{a.host}</span>
                          <span className="block text-xs text-[#484848]">📅 {when(a.startsAt)}</span>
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

/** Members (signed-in viewers; hidden profiles are left out). Managers also get role controls. */
function Members({ slug, data, onChange }: { slug: string; data: CommunityData; onChange: () => Promise<void> }) {
  const { status } = useSession();
  const [people, setPeople] = useState<{ id: string; name: string; username: string | null; avatarUrl: string | null; city: string | null; role: string }[] | null>(null);
  useEffect(() => {
    if (status !== 'authenticated') return;
    void api.get<{ items: NonNullable<typeof people> }>(`/community/xp/communities/${slug}/people`).then((r) => setPeople(r.items)).catch(() => setPeople([]));
  }, [status, slug]);
  if (status !== 'authenticated') return <p className="text-sm text-[#484848]"><Link href={`/signin?next=/experiences/communities/${slug}`} className="font-semibold underline">Sign in</Link> to see members.</p>;
  return (
    <section aria-label="Members" className="space-y-4">
      {people === null ? <p className="text-sm">Loading…</p> : people.length ? (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {people.map((p) => (
            <li key={p.id}>
              <Link href={p.username ? `/u/${p.username}` : '#'} className="flex items-center gap-2 rounded-xl bg-[#f7f7f7] p-2 text-sm">
                {p.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.avatarUrl} alt="" className="h-9 w-9 rounded-full object-cover" />
                ) : <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#222] text-xs font-bold text-white">{p.name.slice(0, 1)}</span>}
                <span className="min-w-0"><span className="block truncate font-semibold">{p.username ? `@${p.username}` : p.name.split(' ')[0]}</span><span className="block truncate text-xs text-[#717171]">{p.role !== 'MEMBER' ? p.role.toLowerCase() : p.city ?? ''}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <XpEmpty title="No members yet" body="Be the first to join." />}
      {data.viewer?.canModerate && <Team data={data} onChange={onChange} />}
    </section>
  );
}

function PostAnnouncement({ slug, onPosted }: { slug: string; onPosted: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={SECONDARY}>📣 Post an announcement</button>;
  return (
    <form className="space-y-2 rounded-2xl bg-white p-4 ring-1 ring-black/10" onSubmit={async (e) => { e.preventDefault(); setError(''); try { await api.post(`/community/xp/communities/${slug}/announcements`, { title, body }); setTitle(''); setBody(''); setOpen(false); await onPosted(); } catch (err) { setError(err instanceof ApiError ? err.message : 'Could not post.'); } }}>
      <input required minLength={3} maxLength={140} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" aria-label="Announcement title" className="h-11 w-full rounded-xl border border-[#ddd] px-3" />
      <textarea required minLength={3} maxLength={4000} rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What should members know?" aria-label="Announcement" className="w-full rounded-xl border border-[#ddd] p-3" />
      {error && <p className="text-sm text-[#c13515]">{error}</p>}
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
      <p className="text-sm text-[#484848]">{data.community.official ? 'Run by Enhakkore. ' : ''}{data.community.kind === 'GROUP' ? 'The group admin manages the group within the community rules.' : 'Enhakkore appoints the community admins.'}</p>
      <ul className="space-y-2">
        {data.team.length ? data.team.map((m) => <li key={m.id} className="flex items-center justify-between rounded-xl bg-[#f7f7f7] px-3 py-2 text-sm"><span className="font-semibold">{m.username ? `@${m.username}` : m.name}</span><span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold">{m.role}</span></li>) : <li className="text-sm text-[#717171]">The Enhakkore team runs this {data.community.kind === 'GROUP' ? 'group' : 'community'}.</li>}
      </ul>
      {v?.canModerate && (
        <div className="rounded-2xl bg-white p-4 ring-1 ring-black/10">
          <h3 className="font-bold">Members</h3>
          {error && <p className="mt-1 text-sm text-[#c13515]">{error}</p>}
          {members === null ? <p className="text-sm">Loading…</p> : (
            <ul className="mt-2 divide-y divide-[#eee]">
              {members.map((m) => (
                <li key={m.userId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span>{m.username ? `@${m.username}` : m.name} <span className="text-[#717171]">· {m.role.toLowerCase()}{m.status !== 'ACTIVE' ? ` · ${m.status.toLowerCase()}` : ''}</span></span>
                  {m.role !== 'OWNER' && (
                    <span className="flex flex-wrap gap-1">
                      {m.role !== 'MODERATOR' && <button type="button" onClick={() => void setRole(m.userId, 'MODERATOR')} className="min-h-9 rounded-full border px-3 text-xs font-semibold">Make moderator</button>}
                      {v.isStaff && m.role !== 'ADMIN' && <button type="button" onClick={() => void setRole(m.userId, 'ADMIN')} className="min-h-9 rounded-full border px-3 text-xs font-semibold">Make admin</button>}
                      {m.role !== 'MEMBER' && <button type="button" onClick={() => void setRole(m.userId, 'MEMBER')} className="min-h-9 rounded-full border px-3 text-xs font-semibold">Demote</button>}
                      <button type="button" onClick={() => void setRole(m.userId, 'REMOVE')} className="min-h-9 rounded-full border border-[#c13515] px-3 text-xs font-semibold text-[#c13515]">Remove</button>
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
    <div className="mt-4 rounded-2xl bg-[#fff7e6] p-4">
      <h2 className="font-bold">Join requests ({rows.length})</h2>
      <ul className="mt-2 space-y-2">
        {rows.map((r) => (
          <li key={r.userId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span><strong>{r.member.name}</strong>{r.message ? ` — “${r.message}”` : ''}</span>
            <span className="flex gap-1">
              <button type="button" onClick={() => void answer(r.userId, true)} className="min-h-10 rounded-full bg-[#16a34a] px-4 text-xs font-bold text-white">Accept</button>
              <button type="button" onClick={() => void answer(r.userId, false)} className="min-h-10 rounded-full border px-4 text-xs font-bold">Decline</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
