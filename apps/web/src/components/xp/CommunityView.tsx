'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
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
 * A main community or a group inside it. Announcements, Chat (open or
 * closed) and Groups, as in the reference; joining is one tap and puts the
 * community in Chats. Groups are created here by any member; activities are
 * created from inside a group.
 */
export function CommunityView({ initial }: { initial: CommunityData }) {
  const { status } = useSession();
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const isGroup = data.community.kind === 'GROUP';
  const [tab, setTab] = useState<'announcements' | 'chat' | 'groups' | 'activities' | 'team'>(isGroup ? 'activities' : 'groups');
  const [filter, setFilter] = useState('');
  const c = data.community;

  // Signed-in view (membership, management) is fetched with the session.
  useEffect(() => {
    if (status !== 'authenticated') return;
    void api.get<CommunityData>(`/public/xp/communities/${c.slug}`).then(setData).catch(() => undefined);
  }, [status, c.slug]);

  const signIn = () => router.push(`/signin?next=${encodeURIComponent(window.location.pathname)}`);
  const join = async () => {
    if (status !== 'authenticated') return signIn();
    setBusy(true);
    setNote('');
    try {
      const r = await api.post<{ joined: boolean; message?: string; chatId?: string | null }>(`/community/xp/communities/${c.slug}/join`, {});
      // A group (or a member-run community without groups) goes straight to its chat, as before.
      if (r.joined && r.chatId && c.chatEnabled && (isGroup || (!c.official && !c.groups))) return router.push(`/account/chats/${r.chatId}`);
      setNote(r.joined ? (isGroup ? 'You joined the group. It is in your Chats.' : 'You joined. Now pick the group for your area.') : r.message ?? 'Request sent.');
      setData(await api.get<CommunityData>(`/public/xp/communities/${c.slug}`));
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
    try {
      await api.post(`/community/xp/communities/${c.slug}/leave`, {});
      setData(await api.get<CommunityData>(`/public/xp/communities/${c.slug}`));
    } finally {
      setBusy(false);
    }
  };
  const groups = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return [...data.groups].filter((g) => !needle || `${g.name} ${g.region ?? ''}`.toLowerCase().includes(needle)).sort((a, b) => Number(b.mine) - Number(a.mine) || b.members - a.members || a.name.localeCompare(b.name));
  }, [data.groups, filter]);
  const v = data.viewer;
  const chatHref = `/account/chats/open?type=COMMUNITY&id=${c.id}`;

  return (
    <div className="mx-auto max-w-4xl px-4 pb-10 pt-3 sm:px-6">
      <nav aria-label="Breadcrumb" className="mb-2 text-sm">
        {data.parent ? (
          <Link href={data.parent.href} className="inline-flex min-h-10 items-center font-semibold text-[#717171]">← {data.parent.name}</Link>
        ) : (
          <Link href={c.section === 'SPORTS' ? '/experiences/sports/communities' : '/experiences/communities'} className="inline-flex min-h-10 items-center font-semibold text-[#717171]">← Communities</Link>
        )}
      </nav>

      {/* Header: photo, name, real counts, join. */}
      <header className="overflow-hidden rounded-3xl bg-white shadow-[0_14px_40px_-24px_rgba(0,0,0,0.55)] ring-1 ring-black/5">
        <div className="relative aspect-[16/7] bg-gradient-to-br from-[#0f3d2a] via-[#16a34a] to-[#0ea5e9]">
          {c.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={c.image} alt="" className="h-full w-full object-cover" />
          ) : <span aria-hidden className="flex h-full items-center justify-center text-6xl">{SUB_ICON[c.category ?? ''] ?? '👥'}</span>}
          <span className="absolute inset-0 bg-gradient-to-t from-black/55 to-transparent" aria-hidden />
        </div>
        <div className="p-5">
          <h1 className="flex flex-wrap items-center gap-2 text-[1.6rem] font-extrabold leading-tight">
            {c.name}
            {c.official && <span title="Run by Enhakkore" className="inline-flex h-6 items-center gap-1 rounded-full bg-[#f59e0b] px-2 text-xs font-bold text-white">✓ {isGroup ? 'Enhakkore group' : 'Official'}</span>}
          </h1>
          <p className="mt-0.5 text-sm text-[#717171]">{[c.category, isGroup ? c.region : null, c.country ?? (c.scope === 'GLOBAL' ? 'Worldwide' : null)].filter(Boolean).join(' · ')}</p>
          {c.summary && <p className="mt-3 text-[0.98rem] leading-relaxed text-[#333]">{c.summary}</p>}
          {data.club && <p className="mt-2 text-sm">Fans of <Link href={`/experiences/clubs/${data.club.slug}`} className="font-semibold underline">{data.club.name}</Link>. A supporter community on Enhakkore — not the club’s official page.</p>}
          <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-2xl bg-[#f7f7f7] p-3"><dt className="text-xs text-[#717171]">Members</dt><dd className="text-lg font-extrabold">{c.members.toLocaleString()}</dd></div>
            <div className="rounded-2xl bg-[#f7f7f7] p-3"><dt className="text-xs text-[#717171]">{isGroup ? 'Activities' : 'Groups'}</dt><dd className="text-lg font-extrabold">{isGroup ? data.activities.length : c.groups.toLocaleString()}</dd></div>
            <div className="rounded-2xl bg-[#f7f7f7] p-3"><dt className="text-xs text-[#717171]">{isGroup ? 'Part of' : 'Activities'}</dt><dd className="truncate text-lg font-extrabold">{isGroup ? (data.parent?.name.split(' ')[0] ?? '—') : data.activities.length}</dd></div>
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            {v?.isMember ? (
              <>
                <Link href={chatHref} className={PRIMARY}>💬 Open chat</Link>
                <button type="button" onClick={() => { const url = window.location.href; if (navigator.share) void navigator.share({ title: c.name, url }).catch(() => undefined); else { void navigator.clipboard?.writeText(url); setNote('Link copied — send it to friends.'); } }} className={SECONDARY}>＋ Invite</button>
                {v.role !== 'OWNER' && <button type="button" disabled={busy} onClick={() => void leave()} className={SECONDARY}>Leave</button>}
              </>
            ) : v?.status === 'PENDING' ? (
              <span className="inline-flex min-h-11 items-center rounded-full bg-[#f7f7f7] px-5 text-sm font-semibold">Request sent</span>
            ) : (
              <button type="button" disabled={busy} onClick={() => void join()} className={`${PRIMARY} min-w-[10rem]`}>{busy ? 'Joining…' : c.accessType === 'APPROVAL' ? 'Request to join' : isGroup || !c.official ? 'Join Group' : 'Join Community'}</button>
            )}
            {isGroup && v?.isMember && <Link href={`/experiences/communities/${c.slug}/activity/new`} className={SECONDARY}>➕ Create Activity</Link>}
            {!isGroup && <Link href={status === 'authenticated' ? `/experiences/communities/${c.slug}/group/new` : `/signin?next=/experiences/communities/${c.slug}/group/new`} className={SECONDARY}>➕ Create Group</Link>}
          </div>
          {note && <p role="status" className="mt-3 text-sm font-semibold text-[#0b6b3a]">{note}</p>}
          {v?.canModerate && <JoinRequests slug={c.slug} onChange={async () => setData(await api.get<CommunityData>(`/public/xp/communities/${c.slug}`))} />}
        </div>
      </header>

      {/* Tabs as in the reference: Announcements · Chat (closed/open) · Groups. */}
      <div role="tablist" aria-label="Community sections" className="no-scrollbar mt-5 flex gap-2 overflow-x-auto pb-1">
        {(isGroup ? (['activities', 'announcements', 'chat', 'team'] as const) : (['groups', 'announcements', 'chat', 'activities', 'team'] as const)).map((t) => {
          const label = { announcements: '📣 Announcements', chat: c.chatEnabled ? '💬 Chat' : '🔒 Chat (Closed)', groups: `👥 Groups${c.groups ? ` (${c.groups})` : ''}`, activities: '📅 Activities', team: '🛡️ Team' }[t];
          return (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-bold ${tab === t ? 'bg-[#E31C5F] text-white' : 'bg-[#f7f7f7] text-[#222]'}`}>{label}</button>
          );
        })}
      </div>

      <div className="mt-4">
        {tab === 'groups' && (
          <section aria-label="Groups">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find your area or group…" aria-label="Find a group" className="h-11 min-w-0 flex-1 rounded-full bg-[#f7f7f7] px-4 text-sm outline-none" />
              <Link href={status === 'authenticated' ? `/experiences/communities/${c.slug}/group/new` : `/signin?next=/experiences/communities/${c.slug}/group/new`} className="inline-flex min-h-11 items-center rounded-full border-2 border-dashed border-[#f59e0b] px-4 text-sm font-bold text-[#b45309]">+ Create Group</Link>
            </div>
            {groups.length ? (
              <ul className="grid gap-3 sm:grid-cols-2">{groups.map((g) => <li key={g.id}><CommunityTile c={g} action={g.mine ? <span className="rounded-full bg-[#ecfbf1] px-3 py-1 text-xs font-bold text-[#0b6b3a]">Joined</span> : <Link href={g.href} className="inline-flex min-h-10 items-center rounded-full bg-[#0b2342] px-4 text-sm font-bold text-white">Join</Link>} /></li>)}</ul>
            ) : <XpEmpty title="No groups yet" body="Start the first group for your area." />}
          </section>
        )}

        {tab === 'announcements' && (
          <section aria-label="Announcements" className="space-y-3">
            {v?.canManage && <PostAnnouncement slug={c.slug} onPosted={async () => setData(await api.get<CommunityData>(`/public/xp/communities/${c.slug}`))} />}
            {data.announcements.length ? data.announcements.map((a) => (
              <article key={a.id} className="rounded-2xl bg-white p-4 shadow-[0_6px_20px_-14px_rgba(0,0,0,0.4)] ring-1 ring-black/5">
                <p className="flex items-center gap-2 text-sm"><span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#FFC53D]">📣</span><span className="font-bold">Enhakkore Team</span><span className="rounded-full bg-[#eef5ff] px-2 text-xs font-semibold text-[#2563eb]">Admin</span><span className="text-[#717171]">{new Date(a.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span></p>
                <h3 className="mt-2 text-lg font-extrabold">{a.title}</h3>
                <p className="mt-1 whitespace-pre-line text-[#333]">{a.body}</p>
              </article>
            )) : <XpEmpty title="No announcements yet" body="News from the community team will appear here and in your Chats." />}
          </section>
        )}

        {tab === 'chat' && (
          <section aria-label="Chat" className="rounded-2xl bg-[#f7f7f7] p-5">
            {c.chatEnabled ? (
              <>
                <p className="font-bold">💬 {isGroup ? 'Group' : 'Community'} chat is open</p>
                <p className="mt-1 text-sm text-[#484848]">Talk with members in your Chats.</p>
                {v?.isMember ? <Link href={chatHref} className={`${PRIMARY} mt-3`}>Open chat</Link> : <button type="button" onClick={() => void join()} className={`${PRIMARY} mt-3`}>Join to chat</button>}
              </>
            ) : (
              <>
                <p className="font-bold">🔒 Community chat is currently closed.</p>
                <p className="mt-1 text-sm text-[#484848]">Only admins can send messages. Use your group chat for discussions and activity coordination.</p>
              </>
            )}
            {v?.canManage && <ChatToggle slug={c.slug} enabled={c.chatEnabled} onChange={async () => setData(await api.get<CommunityData>(`/public/xp/communities/${c.slug}`))} />}
          </section>
        )}

        {tab === 'activities' && (
          <section aria-label="Activities">
            {isGroup && v?.isMember && <Link href={`/experiences/communities/${c.slug}/activity/new`} className={`${PRIMARY} mb-3`}>➕ Create Activity</Link>}
            {data.activities.length ? (
              <ul className="grid gap-3 sm:grid-cols-2">
                {data.activities.map((a) => (
                  <li key={a.id}>
                    <Link href={a.href} className="flex gap-3 rounded-2xl bg-white p-3 shadow-[0_6px_20px_-14px_rgba(0,0,0,0.4)] ring-1 ring-black/5">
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
                        {a.where && <span className="block truncate text-xs text-[#484848]">📍 {a.where}</span>}
                        {a.joined > 0 && <span className="block text-xs font-semibold">👥 {a.joined} joined</span>}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <XpEmpty title="No activities yet" body={isGroup ? 'Organise the first one for your group.' : 'No activities yet. Join a group and organise the first one!'}>
                {!isGroup && <button type="button" onClick={() => setTab('groups')} className={SECONDARY}>See groups</button>}
              </XpEmpty>
            )}
          </section>
        )}

        {tab === 'team' && <Team data={data} onChange={async () => setData(await api.get<CommunityData>(`/public/xp/communities/${c.slug}`))} />}
      </div>

      {(c.description || c.rules) && (
        <section className="mt-8 rounded-2xl bg-[#fafafa] p-5">
          {c.description && <p className="whitespace-pre-line text-[#333]">{c.description}</p>}
          {c.rules && <><h2 className="mt-4 font-bold">Rules</h2><p className="mt-1 whitespace-pre-line text-sm text-[#484848]">{c.rules}</p></>}
        </section>
      )}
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
