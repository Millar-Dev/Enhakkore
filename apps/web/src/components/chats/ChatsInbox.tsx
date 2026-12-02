'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

/**
 * One inbox for every conversation: personal messages, communities and their
 * groups, events, activities, study groups, gaming chats and trip groups.
 * It only lists and links: each chat opens in the existing chat screen, so
 * there is still one messaging system underneath.
 */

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
  /** Gaming chats: GUILD | TOURNAMENT | COMPETITION | MATCH | COMMUNITY | SESSION. */
  gamingKind?: string;
}

interface Direct { id: string; member: { name: string; avatarUrl: string | null }; incomingRequest: boolean; unread: number; lastMessage: { mine: boolean; preview: string; createdAt: string } | null; updatedAt: string }
interface GroupChat { id: string | null; subjectType: string; subjectId: string; category: string; section: string | null; image: string | null; gaming: boolean; game: string | null; archived: boolean; title: string; unreadCount: number; lastMessage: { body: string; createdAt: string; author: { name: string } } | null }
interface TripGroup { id: string; title: string; heroImage: string | null; unreadCount: number; lastMessage: { body: string; createdAt: string; author: { name: string } } | null }

const KIND: Record<string, string> = { ACTIVITY: 'Activity', EVENT: 'Event', COMMUNITY: 'Community', STUDY_GROUP: 'Study group', TEAM: 'Team', GUILD: 'Guild', TOURNAMENT: 'Tournament', GAMING_TEMP: 'Gaming', MATCH: 'Match', COMPETITION: 'Competition', SESSION: 'Gaming session', INVITE: 'Invitation', GROUP: 'Group' };
/** Older section keys, folded into the six Experiences categories. */
const SECTION: Record<string, string> = { PARTIES: 'NIGHTLIFE', OUTDOOR: 'SPORTS', COMMUNITIES: 'OTHER' };

const CHIPS = [
  { key: '', label: 'All', icon: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z' },
  { key: 'SPORTS', label: 'Sports', icon: 'M13 4a2 2 0 1 0 0-.01M7 21l3-6 3 2v5m-3-7 1-5 4 3 3 1M6 12l3-3h4' },
  { key: 'ENTERTAINMENT', label: 'Entertainment', icon: 'M4 7h16v12H4zM4 7l3-4m4 4 3-4m4 4 3-4' },
  { key: 'ARTS', label: 'Arts', icon: 'M12 3a9 9 0 0 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5S14 15 15 15h2a4 4 0 0 0 4-4c0-4.4-4-8-9-8ZM7.5 11.5a1 1 0 1 0 0-.01M12 7.5a1 1 0 1 0 0-.01M16.5 11.5a1 1 0 1 0 0-.01' },
  { key: 'LEARNING', label: 'Learning', icon: 'M2 9l10-5 10 5-10 5zM6 11v5c3 2 9 2 12 0v-5' },
  { key: 'EVENTS', label: 'Events', icon: 'M4 6h16v14H4zM4 10h16M8 3v4m8-4v4' },
  { key: 'NIGHTLIFE', label: 'Nightlife', icon: 'M5 4h14l-7 8zM12 12v7m-4 2h8' },
  { key: 'GAMING', label: 'Gaming', icon: 'M6 9h12a4 4 0 0 1 0 8c-1.5 0-2.5-1-3-2H9c-.5 1-1.5 2-3 2a4 4 0 0 1 0-8ZM8 11v3m-1.5-1.5h3M16 12.5h.01M18 14h.01' },
  { key: 'TRAVEL', label: 'Travel', icon: 'm3 13 18-8-6 16-3-7z' },
] as const;

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'personal', label: 'Personal' },
  { key: 'groups', label: 'Groups' },
  { key: 'communities', label: 'Communities' },
  { key: 'requests', label: 'Requests' },
] as const;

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

export function ChatsInbox() {
  const { status } = useSession();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [requests, setRequests] = useState<Row[]>([]);
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('all');
  const [chip, setChip] = useState('');
  const [gamingKind, setGamingKind] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t && TABS.some((x) => x.key === t)) setTab(t as typeof tab);
    // /chats?section=GAMING&kind=GUILD — the Gaming Hub's "Gaming Chats" opens here.
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('section')) setChip(sp.get('section')!.toUpperCase());
    if (sp.get('kind')) setGamingKind(sp.get('kind')!.toUpperCase());
  }, []);

  useEffect(() => {
    if (status !== 'authenticated') return;
    let live = true;
    const load = async () => {
      const [direct, pending, groups, trips] = await Promise.all([
        api.get<{ items: Direct[] }>('/messages?box=all').catch(() => ({ items: [] as Direct[] })),
        api.get<{ items: Direct[] }>('/messages?box=requests').catch(() => ({ items: [] as Direct[] })),
        api.get<{ items: GroupChat[] }>('/experience-chats').catch(() => ({ items: [] as GroupChat[] })),
        api.get<{ items: TripGroup[] }>('/conversations').catch(() => ({ items: [] as TripGroup[] })),
      ]);
      const personal = (d: Direct, request = false): Row => ({ key: `d-${d.id}`, kind: 'PERSONAL', title: d.member.name, href: `/account/messages/${d.id}`, image: d.member.avatarUrl, initials: initialsOf(d.member.name), preview: d.lastMessage ? `${d.lastMessage.mine ? 'You: ' : ''}${d.lastMessage.preview}` : request ? 'Wants to message you' : 'Say hello', at: d.lastMessage?.createdAt ?? d.updatedAt, unread: d.unread, section: null, tag: 'Personal', request });
      const all: Row[] = [
        ...direct.items.map((d) => personal(d)),
        ...groups.items.map((g) => {
          const section = g.gaming ? 'GAMING' : g.section ? SECTION[g.section] ?? g.section : null;
          return {
            key: `g-${g.subjectType}-${g.subjectId}`,
            kind: 'GROUP' as const,
            title: g.title,
            href: g.id ? `/account/chats/${g.id}` : `/account/chats/open?type=${g.subjectType}&id=${g.subjectId}`,
            image: g.image,
            initials: initialsOf(g.title),
            preview: g.lastMessage ? `${g.lastMessage.author.name}: ${g.lastMessage.body}` : g.archived ? 'You left this chat' : 'No messages yet',
            at: g.lastMessage?.createdAt ?? null,
            unread: g.unreadCount,
            section,
            tag: [g.game, KIND[g.category] ?? 'Group'].filter(Boolean).join(' · '),
            gamingKind: g.gaming ? ({ GAMING_GROUP: g.category === 'TEAM' ? 'COMMUNITY' : 'GUILD', TOURNAMENT: 'TOURNAMENT', GAME_MATCH: g.category === 'COMPETITION' ? 'COMPETITION' : 'MATCH', COMMUNITY: 'COMMUNITY', GAMING_SESSION: 'SESSION', GAME_INVITE: 'SESSION' } as Record<string, string>)[g.subjectType] : undefined,
          };
        }),
        ...trips.items.map((t) => ({ key: `t-${t.id}`, kind: 'GROUP' as const, title: t.title, href: `/account/groups/${t.id}`, image: t.heroImage, initials: initialsOf(t.title), preview: t.lastMessage ? `${t.lastMessage.author.name}: ${t.lastMessage.body}` : 'Trip group', at: t.lastMessage?.createdAt ?? null, unread: t.unreadCount, section: 'TRAVEL', tag: 'Trip group' })),
      ];
      all.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
      if (!live) return;
      setRows(all);
      setRequests(pending.items.map((d) => personal(d, true)));
    };
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [status]);

  const shown = useMemo(() => {
    const base = tab === 'requests' ? requests : (rows ?? []).filter((r) => (tab === 'personal' ? r.kind === 'PERSONAL' : tab === 'groups' ? r.kind === 'GROUP' : true));
    const needle = q.trim().toLowerCase();
    return base.filter((r) => (!chip || r.section === chip) && (chip !== 'GAMING' || !gamingKind || r.gamingKind === gamingKind) && (!needle || `${r.title} ${r.preview}`.toLowerCase().includes(needle)));
  }, [rows, requests, tab, chip, gamingKind, q]);

  if (status === 'loading') return <div className="min-h-[60svh]" />;
  if (status !== 'authenticated') {
    return (
      <div className="mx-auto max-w-md px-6 py-16 text-center">
        <h1 className="text-2xl font-bold text-[#222]">Your chats</h1>
        <p className="mt-2 text-[#717171]">Sign in to see your messages, communities, groups and event chats in one place.</p>
        <Link href="/signin?next=/chats" className="mt-6 inline-flex min-h-12 items-center rounded-full bg-[#E31C5F] px-6 font-semibold text-white">Sign in</Link>
      </div>
    );
  }

  return (
    <div className="min-h-[70svh] bg-white text-[#222]">
      <div className="mx-auto max-w-3xl px-4 pb-8 pt-4 sm:px-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-[1.75rem] font-bold leading-tight tracking-tight">Messages</h1>
            <p className="text-sm text-[#717171]">All your conversations in one place</p>
          </div>
          <Link href="/account/messages" aria-label="New message" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#f7f7f7] hover:bg-[#ebebeb]">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z" /></svg>
          </Link>
        </div>

        <label className="mt-4 flex h-12 items-center gap-2 rounded-full bg-[#f7f7f7] px-4">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#717171" strokeWidth="2.4" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your chats" aria-label="Search your chats" className="h-full min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none placeholder:text-[#717171]" />
        </label>

        <div role="tablist" aria-label="Chats" className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          {TABS.map((t) => {
            const on = tab === t.key;
            const badge = t.key === 'requests' ? requests.length : 0;
            return (
              <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => setTab(t.key)} className={`relative min-h-11 shrink-0 rounded-full px-4 text-[0.875rem] font-semibold transition ${on ? 'bg-[#E31C5F] text-white' : 'bg-[#f7f7f7] text-[#222] hover:bg-[#ebebeb]'}`}>
                {t.label}
                {badge > 0 && <span className="absolute -right-1 -top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#FF385C] px-1 text-[0.6875rem] text-white ring-2 ring-white">{badge}</span>}
              </button>
            );
          })}
        </div>

        {tab === 'communities' ? <CommunitiesPanel /> : <>
        {tab !== 'personal' && tab !== 'requests' && (
          <nav aria-label="Filter by category" className="no-scrollbar -mx-1 mt-3 flex gap-2 overflow-x-auto px-1 py-1">
            {CHIPS.map((c) => {
              const on = chip === c.key;
              return (
                <button key={c.key || 'all'} type="button" aria-pressed={on} onClick={() => setChip(c.key)} className={`flex min-h-[3.75rem] w-[4.5rem] shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border text-[0.6875rem] font-semibold ${on ? 'border-[#E31C5F] bg-[#fff0f4] text-[#E31C5F]' : 'border-[#ebebeb] bg-white text-[#484848]'}`}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={c.icon} /></svg>
                  {c.label}
                </button>
              );
            })}
          </nav>
        )}
        {chip === 'GAMING' && tab !== 'personal' && tab !== 'requests' && (
          <nav aria-label="Gaming chats" className="no-scrollbar -mx-1 mt-2 flex gap-2 overflow-x-auto px-1">
            {[['', 'All gaming'], ['GUILD', 'Guilds'], ['TOURNAMENT', 'Tournaments'], ['COMPETITION', 'Guild competitions'], ['MATCH', 'Matches'], ['COMMUNITY', 'Communities'], ['SESSION', 'Sessions']].map(([k, label]) => (
              <button key={k || 'all'} type="button" aria-pressed={gamingKind === k} onClick={() => setGamingKind(k!)} className={`inline-flex h-9 shrink-0 items-center rounded-full px-3 text-xs font-semibold ${gamingKind === k ? 'bg-[#222] text-white' : 'bg-[#f2f2f2] text-[#222]'}`}>{label}</button>
            ))}
          </nav>
        )}

        {rows === null ? (
          <ul className="mt-4 space-y-3" aria-busy="true">{[0, 1, 2, 3].map((i) => <li key={i} className="flex items-center gap-3"><span className="h-14 w-14 animate-pulse rounded-full bg-[#f2f2f2]" /><span className="h-10 flex-1 animate-pulse rounded bg-[#f2f2f2]" /></li>)}</ul>
        ) : shown.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-[#ebebeb] p-8 text-center">
            <p className="font-semibold">{tab === 'requests' ? 'No message requests' : 'No chats here yet'}</p>
            <p className="mt-1 text-sm text-[#717171]">Join a community, an event or a group and its chat appears here. Private messages too.</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Link href="/experiences" className="inline-flex min-h-11 items-center rounded-full border border-[#222] px-5 text-sm font-semibold">Find communities</Link>
              <Link href="/account/messages" className="inline-flex min-h-11 items-center rounded-full bg-[#222] px-5 text-sm font-semibold text-white">New message</Link>
            </div>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-[#f0f0f0]">
            {shown.map((r) => (
              <li key={r.key}>
                <Link href={r.href} className="flex min-h-[4.75rem] items-center gap-3 py-3">
                  {r.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.image} alt="" className="h-14 w-14 shrink-0 rounded-full object-cover" />
                  ) : (
                    <span aria-hidden className={`inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-base font-bold text-white ${r.kind === 'PERSONAL' ? 'bg-[#484848]' : 'bg-gradient-to-br from-[#E31C5F] to-[#7b2ff7]'}`}>{r.initials}</span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={`truncate text-[1rem] ${r.unread ? 'font-bold' : 'font-semibold'}`}>{r.title}</span>
                      <span className={`shrink-0 text-xs ${r.unread ? 'font-semibold text-[#E31C5F]' : 'text-[#717171]'}`}>{when(r.at)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center justify-between gap-2">
                      <span className={`truncate text-sm ${r.unread ? 'text-[#222]' : 'text-[#717171]'}`}>{r.preview}</span>
                      {r.unread > 0 && <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[#E31C5F] px-1.5 text-[0.6875rem] font-bold text-white">{r.unread > 99 ? '99+' : r.unread}</span>}
                    </span>
                    <span className="mt-1 inline-block rounded-full bg-[#f7f7f7] px-2 py-0.5 text-[0.6875rem] font-medium text-[#484848]">{r.tag}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        </>}
      </div>
    </div>
  );
}

interface MyCommunity { id: string; slug: string; name: string; image: string | null; members: number; groups: number; official: boolean }
interface GroupRowData { id: string; slug: string; name: string; summary: string | null; members: number; mine: boolean; region: string | null; accessType?: string }

/**
 * Chats → Communities → a community → its groups. Members discover the
 * groups of the communities they joined and join them here; group chats then
 * appear under Groups. Same conversations as everywhere else.
 */
function CommunitiesPanel() {
  const [list, setList] = useState<MyCommunity[] | null>(null);
  const [open, setOpen] = useState<MyCommunity | null>(null);
  const [groups, setGroups] = useState<GroupRowData[] | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => { void api.get<{ items: MyCommunity[] }>('/community/xp/my-communities').then((r) => setList(r.items)).catch(() => setList([])); }, []);
  const loadGroups = async (c: MyCommunity) => {
    setGroups(null);
    const d = await api.get<{ groups: GroupRowData[] }>(`/public/xp/communities/${c.slug}`).catch(() => ({ groups: [] as GroupRowData[] }));
    setGroups(d.groups);
  };
  useEffect(() => { if (open) void loadGroups(open); }, [open]);
  if (list === null) return <p className="mt-6 text-sm text-[#717171]">Loading your communities…</p>;
  if (!open) {
    return list.length ? (
      <ul className="mt-3 divide-y divide-[#f0f0f0]">
        {list.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => { setOpen(c); setNote(''); setQ(''); }} className="flex min-h-[4.5rem] w-full items-center gap-3 py-3 text-left">
              {c.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={c.image} alt="" className="h-14 w-14 shrink-0 rounded-full object-cover" />
              ) : <span aria-hidden className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#0f9d58] to-[#0b6b3a] text-xl text-white">👥</span>}
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{c.name}</span><span className="block text-sm text-[#717171]">{c.groups} groups · {c.members.toLocaleString()} members</span></span>
              <span aria-hidden className="text-lg text-[#717171]">›</span>
            </button>
          </li>
        ))}
      </ul>
    ) : (
      <div className="mt-8 rounded-2xl border border-[#ebebeb] p-8 text-center">
        <p className="font-semibold">You haven’t joined a community yet</p>
        <Link href="/experiences/communities" className="mt-4 inline-flex min-h-11 items-center rounded-full bg-[#222] px-5 text-sm font-semibold text-white">Find communities</Link>
      </div>
    );
  }
  const needle = q.trim().toLowerCase();
  const shown = (groups ?? []).filter((g) => !needle || `${g.name} ${g.region ?? ''}`.toLowerCase().includes(needle)).sort((a, b) => Number(b.mine) - Number(a.mine) || Number(!!a.region) - Number(!!b.region) || a.name.localeCompare(b.name));
  return (
    <div className="mt-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setOpen(null)} aria-label="Back to communities" className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[#f7f7f7]">‹</button>
        <div className="min-w-0 flex-1"><p className="truncate font-bold">{open.name}</p><p className="text-xs text-[#717171]">Choose the groups you want to be in</p></div>
        <Link href={`/account/chats/open?type=COMMUNITY&id=${open.id}`} className="inline-flex min-h-10 items-center rounded-full border border-[#222] px-3 text-xs font-bold">📣 Announcements</Link>
      </div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a group or your area…" aria-label="Find a group" className="mt-3 h-11 w-full rounded-full bg-[#f7f7f7] px-4 text-sm outline-none" />
      {note && <p role="status" className="mt-2 text-sm font-semibold text-[#0b6b3a]">{note}</p>}
      {groups === null ? <p className="mt-4 text-sm text-[#717171]">Loading groups…</p> : (
        <ul className="mt-3 space-y-2">
          {shown.map((g) => (
            <li key={g.id} className="flex items-center gap-3 rounded-2xl border border-[#ebebeb] p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{g.name}</p>
                <p className="truncate text-xs text-[#717171]">{g.region ? `Local · ${g.region}` : g.summary ?? ''} · {g.members} members</p>
              </div>
              {g.mine ? (
                <Link href={`/account/chats/open?type=COMMUNITY&id=${g.id}`} className="inline-flex min-h-10 items-center rounded-full bg-[#ecfbf1] px-3 text-xs font-bold text-[#0b6b3a]">Open chat</Link>
              ) : (
                <button type="button" disabled={busy === g.slug} onClick={async () => {
                  setBusy(g.slug);
                  try {
                    const r = await api.post<{ joined: boolean; message?: string }>(`/community/xp/communities/${g.slug}/join`, {});
                    setNote(r.joined ? `You joined ${g.name}.` : r.message ?? 'Request sent.');
                    await loadGroups(open);
                  } catch { setNote('Could not join that group.'); } finally { setBusy(null); }
                }} className="inline-flex min-h-10 items-center rounded-full bg-[#222] px-4 text-xs font-bold text-white">{busy === g.slug ? '…' : g.accessType === 'APPROVAL' ? 'Request' : 'Join'}</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
