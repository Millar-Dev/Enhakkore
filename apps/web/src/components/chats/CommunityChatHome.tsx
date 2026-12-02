'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';

interface Card { id: string; slug: string; name: string; image: string | null; logo?: string | null; members: number; groups?: number; region?: string | null; summary?: string | null; accessType?: string; mine?: boolean }
interface Detail {
  community: Card & { description: string | null; rules: string | null; kind?: string };
  groups: Card[];
  announcements: { id: string; title: string; body: string; createdAt: string }[];
  activities: { id: string; slug: string; title: string; href: string; image: string | null; startsAt: string | null; where: string | null; host: string | null }[];
  viewer: { isMember: boolean; status: string | null; canManage: boolean } | null;
}

const date = (iso: string) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '');

/**
 * One community inside Chats: cover, logo and name, then three tabs —
 * Announcements (news, upcoming activities, guidelines), Chat (the community's
 * conversation) and Groups (join or open the local groups).
 */
export function CommunityChatHome({ slug }: { slug: string }) {
  const router = useRouter();
  const { status } = useSession();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'news' | 'groups'>('news');
  const [rulesOpen, setRulesOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    try { setD(await api.get<Detail>(`/public/xp/communities/${slug}`)); } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not load this community.'); }
  }, [slug]);
  useEffect(() => { if (status !== 'loading') void load(); }, [load, status]);

  async function join(target: Card, self = false) {
    if (status !== 'authenticated') return router.push(`/signin?next=/chats/c/${slug}`);
    setBusy(target.slug);
    try {
      const r = await api.post<{ joined: boolean; message?: string }>(`/community/xp/communities/${target.slug}/join`, {});
      setNote(r.joined ? `You joined ${target.name}.` : r.message ?? 'Request sent.');
      await load();
      if (r.joined && self) setNote('Welcome! You’re in.');
    } catch (e) { setNote(e instanceof ApiError ? e.message : 'Could not join.'); } finally { setBusy(null); }
  }

  if (error) return <div className="px-6 py-20 text-center"><p className="font-semibold">{error}</p><Link href="/chats?tab=communities" className="mt-4 inline-flex min-h-11 items-center rounded-full bg-[#E31C5F] px-5 text-sm font-semibold text-white">Back to Communities</Link></div>;
  if (!d) return <div className="min-h-[100svh] bg-white"><div className="h-56 animate-pulse bg-[#2a0f2e]" /><div className="-mt-6 h-40 rounded-t-[1.75rem] bg-white" /></div>;

  const c = d.community;
  const member = !!d.viewer?.isMember;
  const kindLabel = c.kind === 'GROUP' ? 'Group' : 'Community';
  const needle = q.trim().toLowerCase();
  const groups = d.groups.filter((g) => !needle || `${g.name} ${g.region ?? ''}`.toLowerCase().includes(needle)).sort((a, b) => Number(!!b.mine) - Number(!!a.mine) || a.name.localeCompare(b.name));
  const chatHref = `/account/chats/open?type=COMMUNITY&id=${c.id}`;

  return (
    <div className="min-h-[100svh] bg-white text-[#222]">
      <div className="relative h-56 overflow-hidden bg-[#2a0f2e] sm:h-72">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {c.image && <img src={c.image} alt="" className="h-full w-full object-cover" />}
        <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/20" />
        <Link href="/chats?tab=communities" aria-label="Back to Communities" className="absolute left-3 top-[calc(env(safe-area-inset-top)+0.75rem)] inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>
        </Link>
        <Link href={`/experiences/communities/${c.slug}`} aria-label="Community page" className="absolute right-3 top-[calc(env(safe-area-inset-top)+0.75rem)] inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/35 text-xl font-bold text-white backdrop-blur">⋯</Link>
      </div>

      <div className="relative mx-auto -mt-8 max-w-3xl rounded-t-[1.75rem] bg-white px-4 pb-12 pt-5 sm:px-6">
        <div className="flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {c.logo ?? c.image ? <img src={(c.logo ?? c.image)!} alt="" className="h-16 w-16 shrink-0 rounded-2xl object-cover shadow-md ring-2 ring-white" /> : <span aria-hidden className="inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-[#E31C5F] to-[#5b1a63] text-2xl text-white">👥</span>}
          <div className="min-w-0">
            <h1 className="truncate text-[1.35rem] font-extrabold tracking-tight">{c.name}</h1>
            <p className="text-sm text-[#666]">{kindLabel} · {c.members.toLocaleString()} {c.members === 1 ? 'member' : 'members'}</p>
          </div>
        </div>

        <div className="mt-4 flex justify-center">
          {member ? (
            <span className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#fde7ef] px-6 text-sm font-bold text-[#E31C5F]">Joined <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12 5 5 9-10" /></svg></span>
          ) : d.viewer?.status === 'PENDING' ? (
            <span className="inline-flex h-10 items-center rounded-full bg-[#f3f3f3] px-6 text-sm font-bold text-[#555]">Request sent</span>
          ) : (
            <button type="button" disabled={busy === c.slug} onClick={() => void join(c, true)} className="inline-flex h-10 items-center rounded-full bg-[#E31C5F] px-7 text-sm font-bold text-white">{busy === c.slug ? '…' : c.accessType === 'APPROVAL' ? 'Request to join' : 'Join'}</button>
          )}
        </div>

        {c.description && <p className="mt-4 text-[0.9375rem] leading-relaxed text-[#333]">{c.description}</p>}
        {note && <p role="status" className="mt-3 rounded-xl bg-[#ecfbf1] px-3 py-2 text-sm font-semibold text-[#0b6b3a]">{note}</p>}

        <div role="tablist" aria-label="Community" className="mt-5 grid grid-cols-3 gap-2 rounded-3xl bg-[#f6f5f7] p-1.5">
          <TabButton on={tab === 'news'} onClick={() => setTab('news')} label="Announcements" icon="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1ZM15 9a3 3 0 0 1 0 6M18 6a7 7 0 0 1 0 12" />
          {member ? (
            <Link href={chatHref} role="tab" aria-selected={false} className="flex min-h-[4rem] flex-col items-center justify-center gap-1 rounded-[1.25rem] text-[0.8125rem] font-semibold text-[#333] hover:bg-white">
              <Icon d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12ZM8.5 12h.01M12 12h.01M15.5 12h.01" />Chat
            </Link>
          ) : (
            <button type="button" role="tab" aria-selected={false} onClick={() => setNote('Join the community to chat with its members.')} className="flex min-h-[4rem] flex-col items-center justify-center gap-1 rounded-[1.25rem] text-[0.8125rem] font-semibold text-[#999]">
              <Icon d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12ZM8.5 12h.01M12 12h.01M15.5 12h.01" />Chat
            </button>
          )}
          <TabButton on={tab === 'groups'} onClick={() => setTab('groups')} label="Groups" icon="m12 3 9 5-9 5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5" />
        </div>

        {tab === 'news' ? (
          <ul className="mt-2">
            {d.activities.map((a) => (
              <Row key={a.id} href={a.href} icon="M4 6h16v14H4zM4 10h16M8 3v4m8-4v4" title={a.title} meta={[a.startsAt ? date(a.startsAt) : 'Ongoing', a.where].filter(Boolean).join(' · ')} />
            ))}
            {d.announcements.map((n) => (
              <li key={n.id} className="border-b border-[#f1f1f1]">
                <details className="group py-3">
                  <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3">
                    <Bullet d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1ZM15 9a3 3 0 0 1 0 6" />
                    <span className="min-w-0 flex-1"><span className="block truncate font-bold">{n.title}</span><span className="block text-[0.8125rem] text-[#666]">{date(n.createdAt)}</span></span>
                    <ChevronRight />
                  </summary>
                  <p className="mt-2 whitespace-pre-line pl-11 text-sm text-[#444]">{n.body}</p>
                </details>
              </li>
            ))}
            {c.rules && (
              <li className="border-b border-[#f1f1f1]">
                <button type="button" onClick={() => setRulesOpen((v) => !v)} aria-expanded={rulesOpen} className="flex min-h-[4.25rem] w-full items-center gap-3 py-3 text-left">
                  <Bullet d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6zM12 8v4m0 3h.01" />
                  <span className="min-w-0 flex-1"><span className="block font-bold">Community Guidelines</span><span className="block text-[0.8125rem] text-[#666]">Please read and follow the community rules.</span></span>
                  <ChevronRight />
                </button>
                {rulesOpen && <p className="whitespace-pre-line pb-4 pl-11 text-sm text-[#444]">{c.rules}</p>}
              </li>
            )}
            {member && <Row href={chatHref} icon="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" title="Open the community chat" meta="Messages from members and admins" />}
            {!d.activities.length && !d.announcements.length && !c.rules && <p className="py-8 text-center text-sm text-[#717171]">No announcements yet. Admins’ news and upcoming activities will show here.</p>}
          </ul>
        ) : (
          <div className="mt-3">
            {d.groups.length > 6 && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a group or your area…" aria-label="Find a group" className="mb-2 h-11 w-full rounded-full bg-[#f6f5f7] px-4 text-sm outline-none" />}
            {!d.groups.length ? <p className="py-8 text-center text-sm text-[#717171]">This community has no groups yet.</p> : (
              <ul>
                {groups.map((g) => (
                  <li key={g.id} className="flex min-h-[4.5rem] items-center gap-3 border-b border-[#f1f1f1] py-3 last:border-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {g.logo ?? g.image ? <img src={(g.logo ?? g.image)!} alt="" className="h-12 w-12 shrink-0 rounded-xl object-cover" /> : <span aria-hidden className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#f3e8f5] text-lg">👥</span>}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold">{g.name}</p>
                      <p className="truncate text-[0.8125rem] text-[#666]">{[g.region, `${g.members.toLocaleString()} ${g.members === 1 ? 'member' : 'members'}`].filter(Boolean).join(' · ')}</p>
                    </div>
                    {g.mine ? (
                      <Link href={`/account/chats/open?type=COMMUNITY&id=${g.id}`} className="inline-flex h-9 items-center rounded-full bg-[#fde7ef] px-4 text-xs font-bold text-[#E31C5F]">Open chat</Link>
                    ) : (
                      <button type="button" disabled={busy === g.slug} onClick={() => void join(g)} className="inline-flex h-9 items-center rounded-full bg-[#E31C5F] px-4 text-xs font-bold text-white">{busy === g.slug ? '…' : g.accessType === 'APPROVAL' ? 'Request' : 'Join'}</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Icon({ d }: { d: string }) {
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
}
function TabButton({ on, onClick, label, icon }: { on: boolean; onClick: () => void; label: string; icon: string }) {
  return (
    <button type="button" role="tab" aria-selected={on} onClick={onClick} className={`flex min-h-[4rem] flex-col items-center justify-center gap-1 rounded-[1.25rem] text-[0.8125rem] font-semibold transition ${on ? 'bg-[#E31C5F] text-white shadow-[0_8px_18px_-8px_rgba(227,28,95,0.8)]' : 'text-[#333] hover:bg-white'}`}>
      <Icon d={icon} />{label}
    </button>
  );
}
function Bullet({ d }: { d: string }) {
  return <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center text-[#E31C5F]"><Icon d={d} /></span>;
}
const ChevronRight = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#333" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0"><path d="m9 6 6 6-6 6" /></svg>;
function Row({ href, icon, title, meta }: { href: string; icon: string; title: string; meta: string }) {
  return (
    <li className="border-b border-[#f1f1f1]">
      <Link href={href} className="flex min-h-[4.25rem] items-center gap-3 py-3">
        <Bullet d={icon} />
        <span className="min-w-0 flex-1"><span className="block truncate font-bold">{title}</span><span className="block truncate text-[0.8125rem] text-[#666]">{meta}</span></span>
        <ChevronRight />
      </Link>
    </li>
  );
}
