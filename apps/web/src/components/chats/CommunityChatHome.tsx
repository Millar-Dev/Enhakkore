'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { MemberSheet, type SheetMember } from '@/components/chat/Sheets';
import { Avatar, Skeleton } from '@/components/ds';
import { CommunityMedia } from './CommunityMedia';

interface Card { id: string; slug: string; name: string; image: string | null; logo?: string | null; members: number; groups?: number; region?: string | null; summary?: string | null; accessType?: string; mine?: boolean }
interface Person { id: string; name: string; username: string | null; avatarUrl: string | null; city: string | null; role: string }
interface Detail {
  community: Card & { description: string | null; rules: string | null; kind?: string; noGroups?: boolean };
  groups: Card[];
  announcements: { id: string; title: string; body: string; createdAt: string }[];
  activities: { id: string; slug: string; title: string; href: string; image: string | null; startsAt: string | null; where: string | null; host: string | null }[];
  viewer: { isMember: boolean; status: string | null; role: string | null; canManage: boolean; isStaff?: boolean } | null;
  team?: { id: string; name: string; username: string | null; avatarUrl: string | null; role: string }[];
}

const date = (iso: string) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '');

/**
 * One community inside Chats, like WhatsApp: a compact top bar with the
 * avatar and name, and three sections — Announcements, Chat and this
 * community's Groups. Tapping the name opens the info view: cover-free
 * profile, description, guidelines, Members and Media.
 */
export function CommunityChatHome({ slug }: { slug: string }) {
  const router = useRouter();
  const { status, user } = useSession();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'news' | 'groups'>('news');
  const [info, setInfo] = useState(false);
  const [infoTab, setInfoTab] = useState<'members' | 'media'>('members');
  const [people, setPeople] = useState<Person[] | null>(null);
  const [peopleError, setPeopleError] = useState('');
  const [picked, setPicked] = useState<SheetMember | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    try { setD(await api.get<Detail>(`/public/xp/communities/${slug}`)); } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not load this community.'); }
  }, [slug]);
  useEffect(() => { if (status !== 'loading') void load(); }, [load, status]);
  const loadPeople = useCallback(async () => {
    setPeopleError('');
    try { setPeople((await api.get<{ items: Person[] }>(`/community/xp/communities/${slug}/people`)).items); } catch (e) { setPeople([]); setPeopleError(e instanceof ApiError ? e.message : 'Could not load the members.'); }
  }, [slug]);
  useEffect(() => { if (info && infoTab === 'members' && people === null && status === 'authenticated') void loadPeople(); }, [info, infoTab, people, status, loadPeople]);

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

  if (error) return <div className="px-6 py-20 text-center"><p className="font-semibold">{error}</p><Link href="/chats?tab=communities" className="mt-4 inline-flex min-h-11 items-center rounded-full bg-ds-primary px-5 text-sm font-semibold text-ds-primary-ink">Back to Communities</Link></div>;
  if (!d) return <div className="min-h-[100svh] bg-ds-surface" aria-busy="true"><div className="flex h-16 items-center gap-3 border-b border-ds-line bg-ds-surface-raised px-4"><Skeleton className="h-10 w-10" rounded="full" /><Skeleton className="h-4 w-40" rounded="sm" /></div><div className="mx-auto max-w-3xl space-y-3 px-4 pt-4"><Skeleton className="h-12 w-full" rounded="full" /><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /></div></div>;

  const c = d.community;
  const member = !!d.viewer?.isMember;
  const kindLabel = c.kind === 'GROUP' ? 'Group' : 'Community';
  const needle = q.trim().toLowerCase();
  const groups = d.groups.filter((g) => !needle || `${g.name} ${g.region ?? ''}`.toLowerCase().includes(needle)).sort((a, b) => a.name.localeCompare(b.name));
  const myGroups = groups.filter((g) => g.mine);
  const moreGroups = groups.filter((g) => !g.mine);
  const canCreateGroup = c.kind !== 'GROUP' && !c.noGroups;
  const showGroups = c.kind !== 'GROUP' && !c.noGroups;
  const createHref = status === 'authenticated' ? `/experiences/communities/${c.slug}/group/new` : `/signin?next=/experiences/communities/${c.slug}/group/new`;
  const ROLE_ORDER: Record<string, number> = { OWNER: 0, ADMIN: 1, MODERATOR: 2, MEMBER: 3 };
  const memberList = (people ?? []).filter((p) => !needle || `${p.name} ${p.username ?? ''} ${p.city ?? ''}`.toLowerCase().includes(needle)).sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) || a.name.localeCompare(b.name));
  const chatHref = `/account/chats/open?type=COMMUNITY&id=${c.id}`;

  const avatar = (size: 'md' | 'lg') => <Avatar name={c.name} src={c.logo ?? c.image} size={size} />;
  const joinButton = member ? null : d.viewer?.status === 'PENDING'
    ? <span className="inline-flex h-10 items-center rounded-full bg-ds-surface-sunken px-6 text-sm font-bold text-ds-ink-muted">Request sent</span>
    : <button type="button" disabled={busy === c.slug} onClick={() => void join(c, true)} className="inline-flex h-10 items-center rounded-full bg-ds-primary px-7 text-sm font-bold text-ds-primary-ink">{busy === c.slug ? '…' : c.accessType === 'APPROVAL' ? 'Request to join' : 'Join'}</button>;
  const back = (onClick?: () => void) => {
    const icon = <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>;
    return onClick
      ? <button type="button" onClick={onClick} aria-label="Back to the community" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ds-ink transition-colors hover:bg-ds-surface-sunken">{icon}</button>
      : <Link href="/chats?tab=communities" aria-label="Back to Communities" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ds-ink transition-colors hover:bg-ds-surface-sunken">{icon}</Link>;
  };

  // Info view: opened by tapping the name in the top bar, like WhatsApp.
  if (info) return (
    <div className="min-h-[100svh] bg-ds-surface text-ds-ink">
      <div className="sticky top-0 z-20 flex items-center gap-2 border-b border-ds-line bg-ds-surface-raised/95 px-2 pb-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] text-ds-ink backdrop-blur-xl">
        {back(() => { setInfo(false); setQ(''); })}
        <p className="truncate font-bold">{kindLabel} info</p>
      </div>
      <div className="mx-auto max-w-3xl px-4 pb-12 sm:px-6">
        <div className="flex flex-col items-center pt-6 text-center">
          {avatar('lg')}
          <h1 className="mt-3 text-h2 text-ds-ink">{c.name}</h1>
          <p className="text-sm text-ds-ink-muted">{kindLabel} · {c.members.toLocaleString()} {c.members === 1 ? 'member' : 'members'}</p>
          <div className="mt-3">{member ? <span className="inline-flex h-9 items-center gap-1.5 rounded-full bg-ds-primary-soft px-5 text-sm font-bold text-ds-primary-strong">Joined</span> : joinButton}</div>
        </div>
        {c.description && <p className="mt-4 text-[0.9375rem] leading-relaxed text-ds-ink">{c.description}</p>}
        {c.rules && (
          <div className="mt-3 border-y border-ds-line">
            <button type="button" onClick={() => setRulesOpen((v) => !v)} aria-expanded={rulesOpen} className="flex min-h-14 w-full items-center gap-3 py-2 text-left">
              <Bullet d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6zM12 8v4m0 3h.01" />
              <span className="flex-1 font-bold">Community Guidelines</span><ChevronRight />
            </button>
            {rulesOpen && <p className="whitespace-pre-line pb-4 pl-11 text-sm text-ds-ink">{c.rules}</p>}
          </div>
        )}
        {note && <p role="status" className="mt-3 rounded-ds-md bg-ds-success-soft px-3 py-2 text-sm font-semibold text-ds-success">{note}</p>}
        <div role="tablist" aria-label={`${kindLabel} info`} className="mt-5 grid grid-cols-2 gap-1 rounded-full bg-ds-surface-sunken p-1">
          <TabButton on={infoTab === 'members'} onClick={() => { setInfoTab('members'); setQ(''); }} label="Members" icon="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-4-6.3" />
          <TabButton on={infoTab === 'media'} onClick={() => setInfoTab('media')} label="Media" icon="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM8.5 11a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM21 15l-5-5-11 9" />
        </div>
        {infoTab === 'members' && (
          <div className="mt-3">
            {status !== 'authenticated' ? (
              <p className="py-8 text-center text-sm text-ds-ink-muted"><Link href={`/signin?next=/chats/c/${slug}`} className="font-bold text-ds-primary-strong underline">Sign in</Link> to see who is in this {kindLabel.toLowerCase()}.</p>
            ) : people === null ? <p className="py-8 text-center text-sm text-ds-ink-muted">Loading members…</p> : peopleError ? <p className="py-8 text-center text-sm text-ds-ink-muted">{peopleError}</p> : (
              <>
                {people.length > 8 && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search members by name or @username" aria-label="Search members" className="mb-2 h-11 w-full rounded-full bg-ds-surface-sunken px-4 text-sm outline-none" />}
                <p className="px-1 pb-1 pt-2 text-[0.8125rem] font-semibold text-ds-ink-muted">{c.members.toLocaleString()} {c.members === 1 ? 'member' : 'members'}{people.length < c.members ? ' · some keep their profile private' : ''}</p>
                {!memberList.length ? <p className="py-8 text-center text-sm text-ds-ink-muted">No members to show.</p> : (
                  <ul>
                    {memberList.map((p) => (
                      <li key={p.id}>
                        <button type="button" onClick={() => setPicked({ id: p.id, name: p.name, username: p.username, avatarUrl: p.avatarUrl, role: p.role })} className="flex min-h-[4rem] w-full items-center gap-3 border-b border-ds-line py-2.5 text-left last:border-0">
                          <Avatar name={p.name} src={p.avatarUrl} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-bold">{p.name}{p.id === user?.id ? ' (you)' : ''}</span>
                            <span className="block truncate text-[0.8125rem] text-ds-ink-muted">{[p.username ? `@${p.username}` : null, p.city].filter(Boolean).join(' · ') || 'Member'}</span>
                          </span>
                          {p.role !== 'MEMBER' && <span className="shrink-0 rounded-full bg-ds-primary-soft px-2.5 py-0.5 text-[0.6875rem] font-bold text-ds-primary-strong">{p.role === 'OWNER' ? 'Owner' : p.role === 'ADMIN' ? 'Admin' : 'Moderator'}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        )}
        {infoTab === 'media' && <CommunityMedia slug={c.slug} signedIn={status === 'authenticated'} member={member || !!d.viewer?.isStaff} kindLabel={kindLabel} />}
        <MemberSheet member={picked} onClose={() => setPicked(null)} meId={user?.id} community={{ slug: c.slug, name: c.name, myRole: d.viewer?.isMember ? d.viewer.role : null, isStaff: d.viewer?.isStaff }} onChanged={() => { void loadPeople(); void load(); }} />
      </div>
    </div>
  );

  return (
    <div className="min-h-[100svh] bg-ds-surface text-ds-ink">
      <div className="sticky top-0 z-20 flex items-center gap-1 border-b border-ds-line bg-ds-surface-raised/95 px-2 pb-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] text-ds-ink backdrop-blur-xl">
        {back()}
        <button type="button" onClick={() => setInfo(true)} aria-label={`${c.name}: ${kindLabel.toLowerCase()} info, members and media`} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-1 text-left">
          {avatar('md')}
          <span className="min-w-0">
            <span className="block truncate font-bold leading-tight">{c.name}</span>
            <span className="block truncate text-xs text-ds-ink-muted">{c.members.toLocaleString()} {c.members === 1 ? 'member' : 'members'} · tap for info</span>
          </span>
        </button>
      </div>

      <div className="mx-auto max-w-3xl px-4 pb-12 pt-3 sm:px-6">
        {!member && (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-ds-md bg-ds-primary-soft px-3 py-2.5">
            <p className="text-sm text-ds-ink-muted">Join to chat and see your groups.</p>
            {joinButton}
          </div>
        )}
        {note && <p role="status" className="mb-3 rounded-ds-md bg-ds-success-soft px-3 py-2 text-sm font-semibold text-ds-success">{note}</p>}

        <div role="tablist" aria-label={kindLabel} className={`grid ${showGroups ? 'grid-cols-3' : 'grid-cols-2'} gap-1 rounded-full bg-ds-surface-sunken p-1`}>
          <TabButton on={tab === 'news'} onClick={() => setTab('news')} label="Announcements" short={showGroups ? 'News' : undefined} icon="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1ZM15 9a3 3 0 0 1 0 6M18 6a7 7 0 0 1 0 12" />
          {member ? (
            <Link href={chatHref} role="tab" aria-selected={false} className="flex min-h-10 items-center justify-center gap-1.5 rounded-full px-2 text-[0.8125rem] font-semibold whitespace-nowrap text-ds-ink-muted transition-colors hover:text-ds-ink">
              <Icon d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12ZM8.5 12h.01M12 12h.01M15.5 12h.01" />Chat
            </Link>
          ) : (
            <button type="button" role="tab" aria-selected={false} onClick={() => setNote('Join the community to chat with its members.')} className="flex min-h-10 items-center justify-center gap-1.5 rounded-full px-2 text-[0.8125rem] font-semibold whitespace-nowrap text-ds-ink-muted opacity-60">
              <Icon d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12ZM8.5 12h.01M12 12h.01M15.5 12h.01" />Chat
            </button>
          )}
          {showGroups && <TabButton on={tab === 'groups'} onClick={() => { setTab('groups'); setQ(''); }} label="Groups" icon="m12 3 9 5-9 5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5" />}
        </div>

        {tab === 'news' && (
          <ul className="mt-2">
            {d.activities.map((a) => (
              <Row key={a.id} href={a.href} icon="M4 6h16v14H4zM4 10h16M8 3v4m8-4v4" title={a.title} meta={[a.startsAt ? date(a.startsAt) : 'Ongoing', a.where].filter(Boolean).join(' · ')} />
            ))}
            {d.announcements.map((n) => (
              <li key={n.id} className="border-b border-ds-line">
                <details className="group py-3">
                  <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3">
                    <Bullet d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1ZM15 9a3 3 0 0 1 0 6" />
                    <span className="min-w-0 flex-1"><span className="block truncate font-bold">{n.title}</span><span className="block text-[0.8125rem] text-ds-ink-muted">{date(n.createdAt)}</span></span>
                    <ChevronRight />
                  </summary>
                  <p className="mt-2 whitespace-pre-line pl-11 text-sm text-ds-ink">{n.body}</p>
                </details>
              </li>
            ))}
            {!d.activities.length && !d.announcements.length && <p className="py-8 text-center text-sm text-ds-ink-muted">No announcements yet. Admins’ news and upcoming activities will show here.</p>}
          </ul>
        )}
        {tab === 'groups' && showGroups && (
          <div className="mt-3">
            {canCreateGroup && (
              <Link href={createHref} className="mb-3 flex min-h-[3.75rem] items-center gap-3 rounded-ds-md border border-dashed border-ds-line-strong bg-ds-surface-raised px-3 py-2 transition-colors hover:border-ds-primary">
                <span aria-hidden className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ds-primary text-ds-primary-ink"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg></span>
                <span className="min-w-0 flex-1"><span className="block font-bold text-ds-primary-strong">Create new group</span><span className="block text-[0.8125rem] leading-snug text-ds-ink-muted">For your area, school or team. You become its admin.</span></span>
              </Link>
            )}
            {d.groups.length > 6 && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a group or your area…" aria-label="Find a group" className="mb-2 h-11 w-full rounded-full bg-ds-surface-sunken px-4 text-sm outline-none" />}
            {!d.groups.length ? <p className="py-8 text-center text-sm text-ds-ink-muted">No groups in {c.name} yet.</p> : (
              <>
                <h2 className="px-1 pb-1 pt-3 text-[0.9375rem] font-bold">My groups <span className="font-semibold text-ds-ink-muted">({myGroups.length})</span></h2>
                {myGroups.length ? <ul>{myGroups.map((g) => <GroupRow key={g.id} g={g} busy={busy === g.slug} onJoin={() => void join(g)} />)}</ul> : <p className="px-1 pb-3 text-sm text-ds-ink-muted">You have not joined a group here yet.</p>}
                <h2 className="px-1 pb-1 pt-4 text-[0.9375rem] font-bold">More groups <span className="font-semibold text-ds-ink-muted">({moreGroups.length})</span></h2>
                {moreGroups.length ? <ul>{moreGroups.map((g) => <GroupRow key={g.id} g={g} busy={busy === g.slug} onJoin={() => void join(g)} />)}</ul> : <p className="px-1 pb-3 text-sm text-ds-ink-muted">{needle ? 'No other groups match.' : 'You are in every group here.'}</p>}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function GroupRow({ g, busy, onJoin }: { g: Card; busy: boolean; onJoin: () => void }) {
  return (
    <li className="flex min-h-[4.5rem] items-center gap-3 border-b border-ds-line py-3 last:border-0">
      <Avatar name={g.name} src={g.logo ?? g.image} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-bold">{g.name}</p>
        <p className="truncate text-[0.8125rem] text-ds-ink-muted">{[g.region, `${g.members.toLocaleString()} ${g.members === 1 ? 'member' : 'members'}`].filter(Boolean).join(' · ')}</p>
      </div>
      {g.mine ? (
        <Link href={`/account/chats/open?type=COMMUNITY&id=${g.id}`} className="inline-flex h-9 items-center rounded-full bg-ds-primary-soft px-4 text-xs font-bold text-ds-primary-strong">Open chat</Link>
      ) : (
        <button type="button" disabled={busy} onClick={onJoin} className="inline-flex h-9 items-center rounded-full bg-ds-primary px-4 text-xs font-bold text-ds-primary-ink">{busy ? '…' : g.accessType === 'APPROVAL' ? 'Request' : 'Join'}</button>
      )}
    </li>
  );
}

function Icon({ d }: { d: string }) {
  return <svg width="20" height="20" className="shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
}
function TabButton({ on, onClick, label, icon, short }: { on: boolean; onClick: () => void; label: string; icon: string; short?: string }) {
  return (
    <button type="button" role="tab" aria-selected={on} aria-label={label} onClick={onClick} className={`flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-full px-2 text-[0.8125rem] font-semibold whitespace-nowrap transition-[background-color,color,box-shadow] duration-[var(--ds-dur-base)] ${on ? 'bg-ds-surface-raised text-ds-ink shadow-ds-1' : 'text-ds-ink-muted hover:text-ds-ink'}`}>
      <Icon d={icon} /><span className={short ? 'hidden min-[400px]:inline' : ''}>{label}</span>{short && <span className="min-[400px]:hidden">{short}</span>}
    </button>
  );
}
function Bullet({ d }: { d: string }) {
  return <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ds-primary-soft text-ds-primary-strong"><Icon d={d} /></span>;
}
const ChevronRight = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-ds-ink-muted"><path d="m9 6 6 6-6 6" /></svg>;
function Row({ href, icon, title, meta }: { href: string; icon: string; title: string; meta: string }) {
  return (
    <li className="border-b border-ds-line">
      <Link href={href} className="flex min-h-[4.25rem] items-center gap-3 py-3">
        <Bullet d={icon} />
        <span className="min-w-0 flex-1"><span className="block truncate font-bold">{title}</span><span className="block truncate text-[0.8125rem] text-ds-ink-muted">{meta}</span></span>
        <ChevronRight />
      </Link>
    </li>
  );
}
