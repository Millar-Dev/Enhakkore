'use client';

import { askConfirm } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { uploadFile } from '@/lib/upload';
import { DarkEmpty, FIELD, GHOST_BTN, GOLD_BTN, GuildLogo, MatchCard, PANEL, type MatchCardData } from './HubUI';
import { Select } from '@/components/ui/Select';

interface Detail {
  group: {
    id: string; slug: string; name: string; kind: string; game: string | null; gameSlug: string | null; description: string | null; privacy: string; joinMode: string;
    guild: { name: string; slug: string } | null; squads: { name: string; slug: string }[];
    verified: boolean; logoUrl: string | null; gameGuildId: string | null; guildIdLabel: string; modes: { key: string; label: string }[]; gameModes: { key: string; label: string }[];
    country: string | null; city: string | null; foundedOn: string | null; recruiting: boolean; record: { played: number; wins: number; draws: number; losses: number }; memberCount: number;
  };
  members: { userId: string; name: string; avatarUrl: string | null; role: string; roleLabel: string; permissions?: string[] }[];
  requests: { userId: string; name: string }[];
  invited?: { userId: string; name: string; avatarUrl: string | null }[];
  inviteCode?: string | null;
  history: { action: string; member: string; by: string | null; at: string }[];
  viewer: null | { status: string | null; role: string | null; roleLabel: string | null; canManage: boolean; isLeader: boolean; canRequests: boolean; canMembers: boolean; canCompete: boolean; canInvite: boolean; conversationId: string | null };
}

const PERMS: { key: string; label: string }[] = [
  { key: 'REQUESTS', label: 'Accept or decline join requests' },
  { key: 'MEMBERS', label: 'Remove members' },
  { key: 'COMPETITIONS', label: 'Challenge guilds, pick players, report results' },
  { key: 'INVITE', label: 'Invite players' },
];
/**
 * Recruit members: share the invite link, add players by username or gaming
 * card, and see who is invited. Shown to the Leader and to Elders allowed to invite.
 */
function RecruitPanel({ slug, name, isGuild, code, invited, recruiting, isLeader, verified, onChange }: { slug: string; name: string; isGuild: boolean; code: string | null; invited: { userId: string; name: string; avatarUrl: string | null }[]; recruiting: boolean; isLeader: boolean; verified: boolean; onChange: () => void }) {
  const [tab, setTab] = useState<'link' | 'add' | 'invited'>('link');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ userId: string; name: string; username: string | null; avatarUrl: string | null; card: string | null; status: string | null }[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const url = code && typeof window !== 'undefined' ? `${window.location.origin}/experiences/gaming/groups/${slug}?invite=${code}` : null;
  useEffect(() => {
    const term = q.trim().replace(/^@/, '');
    if (term.length < 2) return void setFound(null);
    const timer = setTimeout(() => api.get<{ items: NonNullable<typeof found> }>(`/gaming/groups/${slug}/find-players?q=${encodeURIComponent(term)}`).then((r) => setFound(r.items)).catch(() => setFound([])), 300);
    return () => clearTimeout(timer);
  }, [q, slug]);
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setNote(null);
    try {
      await fn();
      if (done) setNote(done);
      onChange();
    } catch (caught) {
      setNote(caught instanceof ApiError ? caught.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  };
  const add = (body: { userId?: string; username?: string }) => act(async () => {
    const r = await api.post<{ status: string; name: string }>(`/gaming/groups/${slug}/invite`, body);
    setNote(r.status === 'ACTIVE' ? `${r.name} is already a member.` : `${r.name} is invited — they get a notification and join in one tap.`);
    setFound((list) => list?.map((p) => (p.userId === body.userId ? { ...p, status: r.status } : p)) ?? null);
  });
  const share = async () => {
    if (!url) return;
    const text = `Join ${name} on Enhakkore Gaming Hub`;
    if (navigator.share) await navigator.share({ title: name, text, url }).catch(() => undefined);
    else await navigator.clipboard.writeText(url).then(() => setNote('Link copied.')).catch(() => setNote(url));
  };
  const tabs = [{ key: 'link', label: '🔗 Invite link' }, { key: 'add', label: '➕ Add players' }, { key: 'invited', label: `✉️ Invited (${invited.length})` }] as const;
  return (
    <section id="recruit" className={`${PANEL} scroll-mt-24 p-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[0.6875rem] font-bold uppercase tracking-[0.16em] text-zone-pink">Recruit</p>
          <h2 className="text-xl font-bold text-white">Grow your {isGuild ? 'guild' : 'team'}</h2>
        </div>
        {isLeader && verified && (
          <button type="button" disabled={busy} onClick={() => act(() => api.post(`/gaming/groups/${slug}/settings`, { recruiting: !recruiting }), recruiting ? 'The directory now shows “Not recruiting”.' : 'The directory now shows “Recruiting”.')} className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3 text-xs font-bold ${recruiting ? 'border-zone-lime/60 text-zone-lime' : 'border-white/25 text-white/70'}`} aria-pressed={recruiting}>
            <span className={`h-2.5 w-2.5 rounded-full ${recruiting ? 'bg-zone-lime shadow-[0_0_8px_#b38a52]' : 'bg-white/30'}`} />{recruiting ? 'Recruiting' : 'Not recruiting'}
          </button>
        )}
      </div>
      <div role="tablist" aria-label="Ways to recruit" className="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto">
        {tabs.map((t) => <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={`inline-flex min-h-10 shrink-0 items-center rounded-full px-3.5 text-sm font-semibold ${tab === t.key ? 'bg-zone-cyan text-zone-bg shadow-[0_0_14px_rgba(212,176,122,.45)]' : 'bg-white/5 text-white/80 hover:bg-white/10'}`}>{t.label}</button>)}
      </div>
      {tab === 'link' && (
        <div className="mt-3 grid gap-2">
          <p className="text-sm text-white/70">Anyone with this link joins {name} straight away — no approval. Share it in your in-game chat, WhatsApp or socials. Make a new link any time; the old one stops working.</p>
          {url ? (
            <>
              <div className="flex items-center gap-2 rounded-xl border border-zone-cyan/40 bg-zone-field px-3 py-2"><span className="min-w-0 flex-1 truncate font-mono text-xs text-zone-cyan">{url}</span></div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void navigator.clipboard.writeText(url).then(() => setNote('Link copied.')).catch(() => setNote(url))} className={GOLD_BTN}>Copy link</button>
                <button type="button" onClick={() => void share()} className={GHOST_BTN}>Share…</button>
                <a href={`https://wa.me/?text=${encodeURIComponent(`Join ${name} on Enhakkore: ${url}`)}`} target="_blank" rel="noreferrer" className={GHOST_BTN}>WhatsApp</a>
                <button type="button" disabled={busy} onClick={async () => (await askConfirm('Make a new link? The current link stops working.')) && act(() => api.post(`/gaming/groups/${slug}/invite-link`, { action: 'reset' }), 'New link ready.')} className="min-h-11 px-2 text-sm font-semibold text-white/70 underline">New link</button>
                <button type="button" disabled={busy} onClick={() => act(() => api.post(`/gaming/groups/${slug}/invite-link`, { action: 'off' }), 'Invite link turned off.')} className="min-h-11 px-2 text-sm font-semibold text-white/70 underline">Turn off</button>
              </div>
            </>
          ) : <button type="button" disabled={busy} onClick={() => act(() => api.post(`/gaming/groups/${slug}/invite-link`, { action: 'create' }), 'Invite link ready — copy or share it.')} className={`${GOLD_BTN} justify-self-start`}>Create invite link</button>}
        </div>
      )}
      {tab === 'add' && (
        <form onSubmit={(e) => { e.preventDefault(); const term = q.trim().replace(/^@/, ''); if (term.length >= 2) void add({ username: term.toLowerCase() }); }} className="mt-3 grid gap-2">
          <label className="grid gap-1 text-sm font-semibold text-white">Enhakkore username, name, or in-game name / ID
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="@username or player ID" autoComplete="off" className={FIELD} />
          </label>
          {found === null ? <p className="text-xs text-white/55">Type at least 2 letters. Players get an invitation and join in one tap; nobody is added without accepting.</p> : found.length === 0 ? <p className="text-sm text-white/65">No member found. Press Enter to invite by exact username, or share the invite link.</p> : (
            <ul className="grid gap-1.5">
              {found.map((p) => (
                <li key={p.userId} className="flex items-center gap-3 rounded-xl bg-white/5 px-3 py-2">
                  <GuildLogo name={p.name} logoUrl={p.avatarUrl} size={36} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-white">{p.name}</span>{p.card && <span className="block truncate text-xs text-white/55">{p.card}</span>}</span>
                  {p.status === 'ACTIVE' ? <span className="text-xs text-zone-lime">Member</span> : p.status === 'INVITED' ? <span className="text-xs text-white/60">Invited</span> : <button type="button" disabled={busy} onClick={() => void add({ userId: p.userId })} className="min-h-10 rounded-full bg-zone-cyan px-3 text-xs font-bold text-zone-bg">Add</button>}
                </li>
              ))}
            </ul>
          )}
        </form>
      )}
      {tab === 'invited' && (
        invited.length === 0 ? <p className="mt-3 text-sm text-white/60">No open invitations.</p> : (
          <ul className="mt-3 grid gap-1.5">
            {invited.map((p) => (
              <li key={p.userId} className="flex items-center gap-3 rounded-xl bg-white/5 px-3 py-2 text-sm text-white">
                <GuildLogo name={p.name} logoUrl={p.avatarUrl} size={32} /><span className="min-w-0 flex-1 truncate">{p.name}</span><span className="text-xs text-white/55">Waiting</span>
                <button type="button" disabled={busy} onClick={() => act(() => api.post(`/gaming/groups/${slug}/members/${p.userId}`, { action: 'uninvite' }), 'Invitation cancelled.')} className="min-h-10 px-2 text-xs underline text-white/70">Cancel</button>
              </li>
            ))}
          </ul>
        )
      )}
      {note && <p role="status" className="mt-2 text-sm text-zone-cyan [overflow-wrap:anywhere]">{note}</p>}
    </section>
  );
}

const ACTION: Record<string, string> = { JOINED: 'joined', APPROVED: 'was accepted', REQUESTED: 'asked to join', DECLINED: 'was declined', PROMOTED: 'became an Elder', DEMOTED: 'is no longer an Elder', REMOVED: 'was removed', LEFT: 'left', TRANSFERRED_OUT: 'moved to another guild', TRANSFERRED_IN: 'moved in from another guild', LEADER_TRANSFERRED: 'became the Leader', PERMISSIONS: 'had Elder permissions changed', WITHDRAWN: 'withdrew a request', INVITED: 'was invited' };

export function GuildPage({ slug }: { slug: string }) {
  const { status } = useSession();
  const [data, setData] = useState<Detail | null | 'missing'>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [matches, setMatches] = useState<MatchCardData[]>([]);
  // Opened from an invite link (?invite=CODE): joining with it needs no approval.
  const [invite, setInvite] = useState<string | null>(null);
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('invite');
    if (code) setInvite(code.slice(0, 40));
  }, []);
  const load = useCallback(() => api.get<Detail>(`/public/gaming/groups/${slug}`).then(setData).catch(() => setData('missing')), [slug]);
  useEffect(() => {
    if (status !== 'loading') void load();
  }, [load, status]);
  const d = data && data !== 'missing' ? data : null;
  useEffect(() => {
    if (!d?.viewer?.canCompete) return;
    void api.get<{ items: (MatchCardData & { kind: string })[] }>('/gaming/challenges/mine').then((r) => setMatches(r.items.filter((m) => m.kind === 'GUILD' && (m.home?.slug === slug || m.away?.slug === slug)))).catch(() => undefined);
  }, [d?.viewer?.canCompete, slug]);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      if (done) setNotice(done);
      await load();
    } catch (caught) {
      setNotice(caught instanceof ApiError ? caught.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  };

  async function join(confirmTransfer = false) {
    setBusy(true);
    setNotice(null);
    try {
      const r = await api.post<{ status: string; joined?: boolean; chatId?: string | null; transferredFrom?: string | null }>(`/gaming/groups/${slug}/join`, { confirmTransfer, ...(invite ? { invite } : {}) });
      if (r.joined && r.chatId) return void (window.location.href = `/account/chats/${r.chatId}`);
      setNotice(r.joined ? 'Welcome!' : 'Request sent. You will be notified when the Leader answers.');
      await load();
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'transfer_needed') {
        if ((await askConfirm(`${caught.message} Continue?`))) return join(true);
      } else setNotice(caught instanceof ApiError ? caught.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  }

  if (data === null) return <p className="text-sm text-white/60">Loading…</p>;
  if (data === 'missing' || !d) return <DarkEmpty title="This group is not available" body="It may have been suspended or removed." />;
  const { group: g, viewer: v } = d;
  const isGuild = g.kind === 'GUILD';
  const label = { member: isGuild ? 'Member' : 'Member', elder: isGuild ? 'Elder' : 'Captain', leader: isGuild ? 'Guild Leader' : 'Owner' };
  const founded = g.foundedOn ? new Date(g.foundedOn).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : null;

  return (
    <div className="grid gap-5">
      <header className={`${PANEL} relative overflow-hidden p-4`}>
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(70%_80%_at_100%_0%,rgba(212,176,122,.25),transparent_60%)]" />
        <div className="relative flex gap-4">
          <GuildLogo name={g.name} logoUrl={g.logoUrl} size={84} />
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wider text-zone-pink">{isGuild ? 'Guild' : g.kind === 'SQUAD' ? 'Squad' : 'Team'}{g.game ? ` · ${g.game}` : ''}{g.guild ? <> · in <Link href={`/experiences/gaming/groups/${g.guild.slug}`} className="underline">{g.guild.name}</Link></> : null}</p>
            <h1 className="mt-0.5 flex flex-wrap items-center gap-2 text-2xl font-bold text-white [overflow-wrap:anywhere] md:text-3xl">{g.name}{g.verified && <span title="Verified by the Enhakkore gaming team" className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-ds-primary px-2 py-0.5 text-[0.6875rem] font-bold">✓ Verified</span>}</h1>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-white/65">
              {g.verified && g.gameGuildId && <span>{g.guildIdLabel}: <span className="font-mono text-white/85">{g.gameGuildId}</span></span>}
              <span>👥 {g.memberCount} member{g.memberCount === 1 ? '' : 's'}</span>
              {founded && <span>⏳ Since {founded}</span>}
              {(g.city || g.country) && <span>📍 {[g.city, g.country].filter(Boolean).join(', ')}</span>}
              {g.verified && <span className={g.recruiting ? 'text-zone-lime' : ''}>{g.recruiting ? 'Recruiting' : 'Not recruiting'}</span>}
            </p>
            {g.modes.length > 0 && <p className="mt-2 flex flex-wrap gap-1.5">{g.modes.map((m) => <span key={m.key} className="rounded-full border border-zone-pink/50 bg-zone-pink/15 px-2.5 py-0.5 text-xs text-white">{m.label}</span>)}</p>}
          </div>
        </div>
        {g.description && <p className="relative mt-3 whitespace-pre-line text-sm text-white/80">{g.description}</p>}
        {g.verified && <p className="relative mt-3 text-sm text-white/80">Record (counted results): <strong className="text-white">{g.record.wins}W · {g.record.draws}D · {g.record.losses}L</strong></p>}
        <div className="relative mt-4 flex flex-wrap gap-2">
          {status !== 'authenticated' ? (
            <Link href={`/signin?next=${encodeURIComponent(`/experiences/gaming/groups/${slug}${invite ? `?invite=${invite}` : ''}`)}`} className={GOLD_BTN}>Sign in to join</Link>
          ) : v?.status === 'ACTIVE' ? (
            <>
              {v.conversationId ? <Link href={`/account/chats/${v.conversationId}`} className={GOLD_BTN}>💬 Open {isGuild ? 'guild' : 'team'} chat</Link> : <Link href="/chats?tab=groups" className={GOLD_BTN}>💬 Chats</Link>}
              <span className="inline-flex min-h-11 items-center rounded-full bg-white/10 px-4 text-sm text-white">You: {v.roleLabel}</span>
              {v.role !== 'OWNER' && <button type="button" disabled={busy} onClick={async () => (await askConfirm(`Leave ${g.name}? You keep your gaming card and history.`)) && run(() => api.post(`/gaming/groups/${slug}/leave`), 'You left.')} className={GHOST_BTN}>Leave</button>}
            </>
          ) : v?.status === 'INVITED' || invite ? (
            <button type="button" disabled={busy} onClick={() => void join()} className={GOLD_BTN}>{v?.status === 'INVITED' ? 'Accept invitation' : `Join with invite link`}</button>
          ) : v?.status === 'PENDING' ? (
            <span className="inline-flex min-h-11 items-center gap-2 text-sm text-white/75">Request sent — waiting for the {isGuild ? 'Leader' : 'owner'}. <button type="button" onClick={() => run(() => api.post(`/gaming/groups/${slug}/leave`), 'Request withdrawn.')} className="underline">Withdraw</button></span>
          ) : g.privacy === 'PUBLIC' ? (
            <button type="button" disabled={busy || (g.verified && !g.recruiting)} onClick={() => void join()} className={GOLD_BTN}>{g.verified && !g.recruiting ? 'Not recruiting now' : g.joinMode === 'APPROVAL' ? 'Apply to join' : 'Join'}</button>
          ) : <span className="text-sm text-white/65">Invitation only.</span>}
          {g.gameSlug && <Link href={`/experiences/gaming/games/${g.gameSlug}`} className={GHOST_BTN}>{g.game} hub</Link>}
        </div>
      </header>

      {notice && <p role="status" className="rounded-xl bg-white/10 p-3 text-sm text-white">{notice}</p>}

      {invite && status !== 'authenticated' && <p className="rounded-xl border border-zone-cyan/40 bg-zone-cyan/10 p-3 text-sm text-white">You were invited to {g.name}. Sign in or create your free account, then come back to this link to join in one tap.</p>}

      {v?.canInvite && <RecruitPanel slug={slug} name={g.name} isGuild={isGuild} code={d.inviteCode ?? null} invited={d.invited ?? []} recruiting={g.recruiting} isLeader={v.isLeader} verified={g.verified} onChange={() => void load()} />}

      {d.requests.length > 0 && (
        <section id="requests" className={`${PANEL} p-4`}>
          <h2 className="font-bold text-white">Join requests</h2>
          <ul className="mt-2 grid gap-1.5">{d.requests.map((r) => (
            <li key={r.userId} className="flex items-center justify-between gap-2 rounded-xl bg-white/5 px-3 py-2 text-sm text-white">{r.name}
              <span className="flex gap-2"><button type="button" disabled={busy} onClick={() => run(() => api.post(`/gaming/groups/${slug}/members/${r.userId}`, { action: 'approve' }), `${r.name} is in.`)} className="min-h-10 rounded-full bg-zone-cyan px-3 text-xs font-bold text-zone-bg">Accept</button><button type="button" disabled={busy} onClick={() => run(() => api.post(`/gaming/groups/${slug}/members/${r.userId}`, { action: 'decline' }))} className="min-h-10 rounded-full border border-white/25 px-3 text-xs">Decline</button></span>
            </li>))}
          </ul>
        </section>
      )}

      {v?.canCompete && g.verified && <ChallengePanel slug={slug} gameName={g.game} modes={g.gameModes} matches={matches} onSent={() => void load()} />}

      {status === 'authenticated' && d.members.length > 0 && (
        <section className={`${PANEL} p-4`}>
          <h2 className="font-bold text-white">Members</h2>
          <ul className="mt-2 grid gap-1.5">
            {d.members.map((m) => (
              <li key={m.userId} className="rounded-xl bg-white/5 px-3 py-2 text-sm text-white">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2"><span className="font-semibold">{m.name}</span><span className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-bold ${m.role === 'OWNER' ? 'bg-zone-cyan text-zone-bg' : m.role === 'CAPTAIN' ? 'bg-zone-pink/30' : 'bg-white/10'}`}>{m.role === 'OWNER' ? '👑 ' : ''}{m.roleLabel}</span></span>
                  {m.role !== 'OWNER' && (v?.isLeader || v?.canMembers) && (
                    <span className="flex flex-wrap gap-2 text-xs">
                      {v?.isLeader && <button type="button" disabled={busy} onClick={() => run(() => api.post(`/gaming/groups/${slug}/members/${m.userId}`, { action: m.role === 'CAPTAIN' ? 'member' : 'captain' }))} className="min-h-10 underline">{m.role === 'CAPTAIN' ? `Make ${label.member.toLowerCase()}` : `Make ${label.elder}`}</button>}
                      {v?.isLeader && <button type="button" disabled={busy} onClick={async () => (await askConfirm(`Hand the leadership of ${g.name} to ${m.name}? You become an ${label.elder}.`)) && run(() => api.post(`/gaming/groups/${slug}/leader`, { userId: m.userId }), 'Leadership handed over.')} className="min-h-10 underline">Hand over leadership</button>}
                      {(v?.isLeader || (v?.canMembers && m.role === 'MEMBER')) && <button type="button" disabled={busy} onClick={async () => (await askConfirm(`Remove ${m.name}? They keep their gaming card and history, but leave the chat.`)) && run(() => api.post(`/gaming/groups/${slug}/members/${m.userId}`, { action: 'remove' }), `${m.name} was removed.`)} className="min-h-10 text-ds-primary-strong underline">Remove</button>}
                    </span>
                  )}
                </div>
                {v?.isLeader && m.role === 'CAPTAIN' && g.verified && (
                  <fieldset className="mt-2 flex flex-wrap gap-1.5 border-t border-white/10 pt-2">
                    <legend className="sr-only">What {m.name} may do</legend>
                    {PERMS.map((p) => {
                      const on = m.permissions?.includes(p.key) ?? false;
                      return <label key={p.key} className={`flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs ${on ? 'border-zone-cyan bg-zone-cyan/15' : 'border-white/20'}`}><input type="checkbox" checked={on} disabled={busy} onChange={(e) => run(() => api.post(`/gaming/groups/${slug}/members/${m.userId}`, { action: 'permissions', permissions: e.target.checked ? [...(m.permissions ?? []), p.key] : (m.permissions ?? []).filter((x) => x !== p.key) }), 'Permissions saved.')} className="h-4 w-4" />{p.label}</label>;
                    })}
                  </fieldset>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {isGuild && g.squads.length > 0 && (
        <section className={`${PANEL} p-4`}><h2 className="font-bold text-white">Squads</h2><ul className="mt-2 grid gap-1.5">{g.squads.map((s) => <li key={s.slug}><Link href={`/experiences/gaming/groups/${s.slug}`} className="block rounded-xl bg-white/5 px-3 py-2 text-sm font-semibold text-white hover:bg-white/10">{s.name}</Link></li>)}</ul></section>
      )}

      {v?.isLeader && <SettingsPanel detail={d} onSaved={(msg) => { setNotice(msg); void load(); }} />}

      {d.history.length > 0 && (
        <section className={`${PANEL} p-4`}>
          <h2 className="font-bold text-white">Membership history</h2>
          <ul className="mt-2 grid gap-1 text-xs text-white/70">{d.history.map((h, i) => <li key={i} className="flex justify-between gap-2 border-b border-white/5 py-1"><span>{h.member} {ACTION[h.action] ?? h.action.toLowerCase()}{h.by && h.by !== h.member ? ` (by ${h.by})` : ''}</span><span className="shrink-0">{new Date(h.at).toLocaleDateString('en-GB')}</span></li>)}</ul>
        </section>
      )}
    </div>
  );
}

function ChallengePanel({ slug, gameName, modes, matches, onSent }: { slug: string; gameName: string | null; modes: { key: string; label: string }[]; matches: MatchCardData[]; onSent: () => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ slug: string; name: string; logoUrl: string | null }[]>([]);
  const [target, setTarget] = useState<{ slug: string; name: string } | null>(null);
  const [form, setForm] = useState({ mode: modes[0]?.key ?? '', proposedAt: '', message: '' });
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) return setResults([]);
    const t = window.setTimeout(() => api.get<{ items: { slug: string; name: string; logoUrl: string | null; game: { name: string } | null }[] }>(`/public/gaming/guilds?q=${encodeURIComponent(q)}`).then((r) => setResults(r.items.filter((x) => x.slug !== slug && (!gameName || x.game?.name === gameName)))).catch(() => undefined), 300);
    return () => window.clearTimeout(t);
  }, [q, slug, gameName]);
  return (
    <section className={`${PANEL} grid gap-3 p-4`}>
      <h2 className="font-bold text-white">Guild competitions</h2>
      {matches.length > 0 && <div className="grid gap-2 sm:grid-cols-2">{matches.slice(0, 6).map((m) => <MatchCard key={m.id} match={m} />)}</div>}
      <div className="grid gap-2">
        <p className="text-sm text-white/70">Challenge another verified {gameName ?? ''} guild. They accept or decline; then both sides pick players privately and agree the time.</p>
        {!target ? (
          <>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a guild to challenge" aria-label="Search a guild to challenge" className={FIELD} />
            {results.length > 0 && <ul className="grid gap-1">{results.map((r) => <li key={r.slug}><button type="button" onClick={() => setTarget(r)} className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-white/5 px-3 text-left text-sm text-white hover:bg-white/10"><GuildLogo name={r.name} logoUrl={r.logoUrl} size={28} />{r.name}</button></li>)}</ul>}
          </>
        ) : (
          <div className="grid gap-2">
            <p className="text-sm text-white">Challenge <strong>{target.name}</strong> <button type="button" onClick={() => setTarget(null)} className="ml-2 text-xs underline">change</button></p>
            <div className="grid gap-2 sm:grid-cols-3">
              {modes.length > 0 && <Select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })} className={FIELD} aria-label="Mode">{modes.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</Select>}
              <input type="datetime-local" value={form.proposedAt} onChange={(e) => setForm({ ...form, proposedAt: e.target.value })} className={FIELD} aria-label="Proposed time" />
              <input value={form.message} maxLength={300} onChange={(e) => setForm({ ...form, message: e.target.value })} placeholder="Message (optional)" className={FIELD} aria-label="Message" />
            </div>
            <button type="button" onClick={async () => { setMsg(null); try { const r = await api.post<{ id: string }>('/gaming/challenges', { kind: 'GUILD', homeGuild: slug, awayGuild: target.slug, mode: form.mode, proposedAt: form.proposedAt ? new Date(form.proposedAt).toISOString() : '', message: form.message }); window.location.href = `/experiences/gaming/matches/${r.id}`; onSent(); } catch (caught) { setMsg(caught instanceof ApiError ? caught.message : 'The challenge could not be sent.'); } }} className={`${GOLD_BTN} justify-self-start`}>⚔️ Send challenge</button>
          </div>
        )}
        {msg && <p role="alert" className="text-sm text-ds-primary-strong">{msg}</p>}
      </div>
    </section>
  );
}

function SettingsPanel({ detail, onSaved }: { detail: Detail; onSaved: (msg: string) => void }) {
  const g = detail.group;
  const [form, setForm] = useState({ description: g.description ?? '', recruiting: g.recruiting, joinMode: g.joinMode, privacy: g.privacy, modes: g.modes.map((m) => m.key), logoUrl: g.logoUrl ?? '' });
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  return (
    <section className={`${PANEL} grid gap-3 p-4`}>
      <h2 className="font-bold text-white">{g.kind === 'GUILD' ? 'Guild settings' : 'Settings'}</h2>
      <label className="grid gap-1 text-sm font-semibold text-white">About<textarea rows={3} maxLength={1000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={`${FIELD} h-auto py-2`} /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-semibold text-white">Who can join<Select value={form.privacy} onChange={(e) => setForm({ ...form, privacy: e.target.value })} className={FIELD}><option value="PUBLIC">Anyone can join or apply</option><option value="INVITE">Invitation only</option></Select></label>
        <label className="grid gap-1 text-sm font-semibold text-white">When someone taps Join<Select value={form.joinMode} onChange={(e) => setForm({ ...form, joinMode: e.target.value })} className={FIELD}><option value="INSTANT">Accept automatically — straight to the chat</option><option value="APPROVAL">I (or an allowed Elder) approve each person</option></Select></label>
      </div>
      {g.verified && <label className="flex min-h-11 items-center gap-2 text-sm text-white"><input type="checkbox" checked={form.recruiting} onChange={(e) => setForm({ ...form, recruiting: e.target.checked })} className="h-5 w-5" /> Recruiting new members</label>}
      {g.gameModes.length > 0 && (
        <fieldset className="text-sm text-white"><legend className="font-semibold">Competition modes</legend><div className="mt-1 flex flex-wrap gap-2">{g.gameModes.map((m) => <label key={m.key} className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-full border px-3 ${form.modes.includes(m.key) ? 'border-zone-cyan bg-zone-cyan/15' : 'border-white/20'}`}><input type="checkbox" checked={form.modes.includes(m.key)} onChange={(e) => setForm({ ...form, modes: e.target.checked ? [...form.modes, m.key] : form.modes.filter((x) => x !== m.key) })} className="h-4 w-4" />{m.label}</label>)}</div></fieldset>
      )}
      <label className={`${GHOST_BTN} cursor-pointer justify-self-start`}>
        <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setUploading(true); try { const s = await uploadFile('GAMING_CARD', f); setForm((v) => ({ ...v, logoUrl: s.url ?? '' })); } catch { setError('The logo could not be uploaded.'); } finally { setUploading(false); } }} />
        {uploading ? 'Uploading…' : form.logoUrl ? 'Replace logo' : 'Upload logo'}
      </label>
      {error && <p role="alert" className="text-sm text-ds-primary-strong">{error}</p>}
      <button type="button" onClick={async () => { setError(null); try { await api.post(`/gaming/groups/${g.slug}/settings`, form); onSaved('Settings saved.'); } catch (caught) { setError(caught instanceof ApiError ? caught.message : 'Could not save.'); } }} className={`${GOLD_BTN} justify-self-start`}>Save settings</button>
    </section>
  );
}
