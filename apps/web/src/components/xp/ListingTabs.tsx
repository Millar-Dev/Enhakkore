'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

/**
 * The section bar on an activity page (Overview · Participants · Chat · Recap) and an event page
 * (Overview · Attendees · Chat · Updates). Chat appears only to people the server lets in, and it opens
 * the very same conversation as the one in Chats → Activities & Events: there is never a second chat.
 */

type Kind = 'ACTIVITY' | 'EVENT';
interface Access {
  canOpen: boolean;
  conversationId: string | null;
  reason: 'REMOVED' | 'NOT_ATTENDING' | 'NOT_JOINED' | 'DISABLED' | null;
  history: boolean;
  enabled: boolean;
  canModerate: boolean;
  isOrganiser: boolean;
  lifecycle: string | null;
  readOnly: boolean;
  settings: { chatAccess?: string; chatAfterEnd?: string } | null;
}
interface Person { id: string; name: string; avatarUrl: string | null; isOrganizer?: boolean; moderator?: boolean; removed?: boolean; silencedUntil?: string | null }
interface People { count: number; visible: boolean; conversationId?: string | null; items: Person[] }
interface Msg { id: string; body: string; createdAt: string; kind?: string; author: { name: string } }

export function ListingTabs({ kind, subjectId, overview, extra, bleed = true }: { kind: Kind; subjectId: string; overview: ReactNode; extra?: ReactNode; bleed?: boolean }) {
  const { status } = useSession();
  const [tab, setTab] = useState<'overview' | 'people' | 'chat' | 'extra'>('overview');
  const [access, setAccess] = useState<Access | null>(null);
  const reload = () => api.get<Access>(`/experience-chats/subject?type=${kind}&id=${subjectId}`).then(setAccess).catch(() => setAccess(null));

  useEffect(() => {
    if (status !== 'authenticated') { setAccess(null); return; }
    void reload();
    // The join panel tells us when someone joins or registers, so Chat appears without a reload.
    const onJoin = () => void reload();
    window.addEventListener('enh:listing-joined', onJoin);
    return () => window.removeEventListener('enh:listing-joined', onJoin);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, kind, subjectId]);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'chat' || t === 'participants' || t === 'attendees' || t === 'recap' || t === 'updates') setTab(t === 'chat' ? 'chat' : t === 'recap' || t === 'updates' ? 'extra' : 'people');
  }, []);

  const showChat = !!access && (access.canOpen || access.canModerate);
  const tabs = [
    { key: 'overview' as const, label: 'Overview' },
    { key: 'people' as const, label: kind === 'EVENT' ? 'Attendees' : 'Participants' },
    ...(showChat ? [{ key: 'chat' as const, label: 'Chat' }] : []),
    { key: 'extra' as const, label: kind === 'EVENT' ? 'Updates' : 'Recap' },
  ];
  const current = tab === 'chat' && !showChat ? 'overview' : tab;

  return (
    <div>
      <div role="tablist" aria-label="Sections" className={`sticky top-0 z-20 mb-4 flex gap-1.5 overflow-x-auto border-b border-ds-line bg-ds-surface-raised/95 py-2 backdrop-blur [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${bleed ? '-mx-5 px-5 sm:-mx-8 sm:px-8' : ''}`}>
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={current === t.key} data-tab={t.key} onClick={() => setTab(t.key)}
            className={`min-h-10 shrink-0 whitespace-nowrap rounded-full px-4 text-sm font-bold transition ${current === t.key ? 'bg-ds-ground text-ds-primary-strong' : 'bg-ds-surface-sunken text-ds-ink hover:bg-ds-line'}`}>
            {t.label}
          </button>
        ))}
      </div>
      <div hidden={current !== 'overview'}>{overview}</div>
      {current === 'people' && <PeoplePanel kind={kind} subjectId={subjectId} signedIn={status === 'authenticated'} access={access} />}
      {current === 'chat' && access && <ChatPanel kind={kind} subjectId={subjectId} access={access} onChanged={() => void reload()} />}
      {current === 'extra' && (kind === 'EVENT' ? <UpdatesPanel subjectId={subjectId} signedIn={status === 'authenticated'} access={access} /> : extra)}
    </div>
  );
}

function PeoplePanel({ kind, subjectId, signedIn, access }: { kind: Kind; subjectId: string; signedIn: boolean; access: Access | null }) {
  const [people, setPeople] = useState<People | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = () => api.get<People>(`/experience-chats/subject/people?type=${kind}&id=${subjectId}`).then(setPeople).catch(() => setPeople({ count: 0, visible: false, items: [] }));
  useEffect(() => { if (signedIn) void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [signedIn, kind, subjectId]);
  const label = kind === 'EVENT' ? 'attendees' : 'participants';
  if (!signedIn) return <p className="rounded-2xl bg-ds-surface-sunken p-5 text-sm text-ds-ink-muted"><Link href="/signin" className="font-bold underline">Sign in</Link> to see who is going.</p>;
  if (!people) return <p className="py-6 text-sm text-ds-ink-muted">Loading…</p>;
  const canAct = !!access?.canModerate && !!people.conversationId;

  async function act(person: Person, action: 'remove' | 'restore' | 'mute' | 'unmute' | 'moderator' | 'member') {
    if (!people?.conversationId) return;
    if (action === 'remove' && !window.confirm(`Remove ${person.name} from the group chat? They keep what was said before, but cannot read or post anything new. Their place is not affected.`)) return;
    setNote(null);
    try {
      const base = `/experience-chats/${people.conversationId}/members/${person.id}`;
      if (action === 'remove' || action === 'restore') await api.post(`${base}/remove`, { restore: action === 'restore' });
      if (action === 'mute' || action === 'unmute') await api.post(`${base}/silence`, { minutes: action === 'mute' ? 24 * 60 : 0 });
      if (action === 'moderator' || action === 'member') await api.post(`${base}/role`, { role: action === 'moderator' ? 'MODERATOR' : 'MEMBER' });
      setNote('Done.');
      await load();
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'That did not go through.');
    }
  }

  return (
    <section data-testid="people-panel">
      <h2 className="text-lg font-extrabold">{people.count} {people.count === 1 ? label.slice(0, -1) : label}</h2>
      {!people.visible ? (
        <p className="mt-2 rounded-2xl bg-ds-surface-sunken p-4 text-sm text-ds-ink-muted">{kind === 'EVENT' && access?.canOpen ? 'The organiser keeps the attendee list private.' : `Join to see the other ${label}.`}</p>
      ) : (
        <ul className="mt-2 divide-y divide-ds-line">
          {people.items.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 py-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {p.avatarUrl ? <img src={p.avatarUrl} alt="" className="h-10 w-10 rounded-full object-cover" /> : <span aria-hidden className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-[#e3c891] to-[#b38a52] font-bold text-white">{p.name.replace('@', '').slice(0, 1).toUpperCase()}</span>}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{p.name}</span>
                <span className="block text-xs text-ds-ink-muted">{[p.isOrganizer ? 'Organiser' : null, p.moderator ? 'Moderator' : null, p.removed ? 'Removed from chat' : null, p.silencedUntil ? 'Muted' : null].filter(Boolean).join(' · ')}</span>
              </span>
              {canAct && !p.isOrganizer && (
                <span className="flex w-full flex-wrap gap-1.5 pl-[52px]">
                  {p.removed ? <Small onClick={() => void act(p, 'restore')}>Let back in</Small> : <>
                    <Small onClick={() => void act(p, p.silencedUntil ? 'unmute' : 'mute')}>{p.silencedUntil ? 'Unmute' : 'Mute 24h'}</Small>
                    {access?.isOrganiser || access?.settings ? <Small onClick={() => void act(p, p.moderator ? 'member' : 'moderator')}>{p.moderator ? 'Stand down' : 'Make moderator'}</Small> : null}
                    <Small danger onClick={() => void act(p, 'remove')}>Remove</Small>
                  </>}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {note && <p role="status" className="mt-2 text-sm text-ds-ink-muted">{note}</p>}
    </section>
  );
}

function Small({ children, onClick, danger }: { children: ReactNode; onClick: () => void; danger?: boolean }) {
  return <button type="button" onClick={onClick} className={`min-h-9 rounded-full px-3 text-xs font-bold ${danger ? 'bg-[#fdecea] text-ds-danger' : 'bg-ds-surface-sunken text-ds-ink'}`}>{children}</button>;
}

const LIFECYCLE: Record<string, string> = { UPCOMING: 'Upcoming', ONGOING: 'Happening now', COMPLETED: 'Ended', CANCELLED: 'Cancelled', ARCHIVED: 'Archived' };

function ChatPanel({ kind, subjectId, access, onChanged }: { kind: Kind; subjectId: string; access: Access; onChanged: () => void }) {
  const [recent, setRecent] = useState<Msg[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [chatId, setChatId] = useState(access.conversationId);
  useEffect(() => { setChatId(access.conversationId); }, [access.conversationId]);
  useEffect(() => {
    if (!chatId) { setRecent([]); return; }
    api.get<{ items: Msg[] }>(`/experience-chats/${chatId}/messages?limit=4`).then((r) => setRecent(r.items.slice(-4))).catch(() => setRecent([]));
  }, [chatId]);

  // First visit: the server opens (or creates) the one chat for this listing, then we link straight to it.
  async function openChat() {
    if (chatId) { window.location.assign(`/account/chats/${chatId}`); return; }
    setBusy(true);
    try {
      const r = await api.post<{ id: string }>('/experience-chats/open', { subjectType: kind, subjectId });
      window.location.assign(`/account/chats/${r.id}`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'The chat could not be opened.');
      setBusy(false);
    }
  }

  async function save(change: Record<string, unknown>) {
    setNote(null);
    try {
      await api.post('/experience-chats/settings', { subjectType: kind, subjectId, ...change });
      setNote('Saved.');
      onChanged();
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'That did not save.');
    }
  }

  const runs = access.canModerate && !!access.settings;
  return (
    <section data-testid="chat-panel" className="space-y-4">
      <div className="rounded-3xl bg-ds-ground p-5 text-white">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-ds-primary-strong">{kind === 'EVENT' ? 'Event chat' : 'Activity chat'}</p>
            <p className="mt-1 text-sm text-white/75">
              {access.history ? 'You are no longer in this chat. You can read what was said while you were in it.'
                : !access.enabled ? 'The organiser has switched the chat off.'
                : access.readOnly ? `Read-only${access.lifecycle ? ` · ${LIFECYCLE[access.lifecycle] ?? ''}` : ''}`
                : kind === 'EVENT' ? 'For confirmed attendees and the organiser.' : 'For participants and the organiser.'}
            </p>
          </div>
          {access.lifecycle && <span className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-xs font-bold">{LIFECYCLE[access.lifecycle]}</span>}
        </div>
        {recent && recent.length > 0 && (
          <ul className="mt-4 space-y-2">
            {recent.map((m) => (
              <li key={m.id} className="truncate rounded-2xl bg-white/[0.07] px-3 py-2 text-sm"><b className="text-ds-primary-strong">{m.author.name}</b> {m.kind === 'ANNOUNCEMENT' ? '📣 ' : ''}{m.body}</li>
            ))}
          </ul>
        )}
        {access.canOpen && (
          <button type="button" disabled={busy} onClick={() => void openChat()} className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-full bg-ds-primary font-bold text-ds-primary-ink disabled:opacity-60" data-testid="open-chat">
            {busy ? 'Opening…' : access.history ? 'Read history' : 'Open group chat'}
          </button>
        )}
      </div>
      {runs && (
        <div className="rounded-3xl border border-ds-line p-5" data-testid="chat-settings">
          <h3 className="font-extrabold">Chat settings</h3>
          <p className="mt-1 text-sm text-ds-ink-muted">Only you and Enhakkore’s team see these. Changes are recorded.</p>
          <Choice label="Group chat" value={access.enabled ? 'on' : 'off'} options={[['on', 'On'], ['off', 'Off']]} onPick={(v) => void save({ enabled: v === 'on' })} />
          {kind === 'EVENT' && (
            <Choice label="Who can join the chat" value={access.settings?.chatAccess ?? 'CONFIRMED'} options={[['CONFIRMED', 'Confirmed attendees only'], ['REGISTERED', 'All registered attendees (nothing owed)']]} onPick={(v) => void save({ chatAccess: v })} />
          )}
          <Choice label="After it ends" value={access.settings?.chatAfterEnd ?? 'OPEN'} options={[['OPEN', 'Keep the chat open'], ['READ_ONLY', 'Make it read-only']]} onPick={(v) => void save({ chatAfterEnd: v })} />
          <p className="mt-3 text-xs text-ds-ink-muted">Paid tickets only reach the chat once the payment is confirmed. Manage people (mute, remove, moderators) under {kind === 'EVENT' ? 'Attendees' : 'Participants'}.</p>
        </div>
      )}
      {note && <p role="status" className="text-sm text-ds-ink-muted">{note}</p>}
    </section>
  );
}

function Choice({ label, value, options, onPick }: { label: string; value: string; options: [string, string][]; onPick: (v: string) => void }) {
  return (
    <fieldset className="mt-4">
      <legend className="text-sm font-bold">{label}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map(([v, text]) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => value !== v && onPick(v)} className={`min-h-10 rounded-full px-4 text-sm font-semibold ${value === v ? 'bg-ds-ground text-ds-primary-strong' : 'bg-ds-surface-sunken text-ds-ink'}`}>{text}</button>
        ))}
      </div>
    </fieldset>
  );
}

function UpdatesPanel({ subjectId, signedIn, access }: { subjectId: string; signedIn: boolean; access: Access | null }) {
  const [items, setItems] = useState<Msg[] | null>(null);
  useEffect(() => {
    if (!signedIn || !access || !(access.canOpen || access.canModerate)) { setItems(null); return; }
    api.get<{ items: Msg[] }>(`/experience-chats/subject/updates?type=EVENT&id=${subjectId}`).then((r) => setItems(r.items)).catch(() => setItems([]));
  }, [signedIn, access, subjectId]);
  if (!signedIn || !access || !(access.canOpen || access.canModerate)) {
    return <p className="rounded-2xl bg-ds-surface-sunken p-5 text-sm text-ds-ink-muted">The organiser’s updates are shared with confirmed attendees.</p>;
  }
  if (!items) return <p className="py-6 text-sm text-ds-ink-muted">Loading…</p>;
  return (
    <section data-testid="updates-panel">
      <h2 className="text-lg font-extrabold">Updates from the organiser</h2>
      {items.length ? (
        <ul className="mt-2 space-y-2">
          {items.map((m) => (
            <li key={m.id} className="rounded-2xl border border-ds-line p-4">
              <p className="text-xs text-ds-ink-muted">{new Date(m.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
              <p className="mt-1 whitespace-pre-line">{m.body}</p>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-sm text-ds-ink-muted">No updates yet. {access.isOrganiser ? 'Post an announcement in the chat and it appears here.' : 'Announcements from the organiser appear here.'}</p>}
    </section>
  );
}
