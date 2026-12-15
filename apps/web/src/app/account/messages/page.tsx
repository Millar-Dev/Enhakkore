'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { EmptyState } from '@/components/ui';
import { Avatar, Sheet } from '@/components/ds';
import { ApiError, api } from '@/lib/api';
import { useQueryParam } from '@/lib/useApi';

interface Item {
  id: string;
  member: { id: string; name: string; username: string | null; avatarUrl: string | null; available: boolean };
  incomingRequest: boolean;
  waitingForThem: boolean;
  muted: boolean;
  unread: number;
  lastMessage: { mine: boolean; preview: string; createdAt: string } | null;
  updatedAt: string;
}
interface Person { id: string; name: string; username: string | null; avatarUrl: string | null }

const BOXES = [
  { key: 'all', label: 'All' },
  { key: 'requests', label: 'Requests' },
  { key: 'archived', label: 'Archived' },
] as const;

function when(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/**
 * My Messages — the permanent one-to-one inbox. Requests from people who are
 * not yet accepted sit in their own tab; archived conversations in another.
 */
export default function MessagesPage() {
  const boxParam = useQueryParam('box');
  const [box, setBox] = useState<'all' | 'requests' | 'archived'>('all');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Item[] | null>(null);
  const [requests, setRequests] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [people, setPeople] = useState<Person[] | null>(null);
  const [search, setSearch] = useState<{ conversationId: string; preview: string; createdAt: string }[] | null>(null);

  useEffect(() => {
    if (boxParam === 'requests' || boxParam === 'archived') setBox(boxParam);
  }, [boxParam]);

  // Only the latest request may update the list (a slower earlier one must not overwrite it).
  const latest = useRef(0);
  const load = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const data = await api.get<{ items: Item[]; counts: { requests: number } }>(`/messages?box=${box}&q=${encodeURIComponent(q)}`);
      if (ticket !== latest.current) return;
      setItems(data.items);
      setRequests(data.counts.requests);
      setError(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not load your messages.');
    }
  }, [box, q]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), q ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [load, q]);

  async function openPicker() {
    setPicker(true);
    if (people) return;
    // People you can message: friends and members who follow you back.
    const [friends, follows] = await Promise.all([
      api.get<{ friends: { member: Person }[] }>('/social/friends').catch(() => ({ friends: [] })),
      api.get<{ following: (Person & { mutual: boolean })[] }>('/social/follows').catch(() => ({ following: [] })),
    ]);
    const map = new Map<string, Person>();
    for (const row of friends.friends) map.set(row.member.id, row.member);
    for (const row of follows.following) if (row.mutual) map.set(row.id, row);
    setPeople([...map.values()]);
  }

  async function start(userId: string) {
    try {
      const result = await api.post<{ id: string }>('/messages/start', { userId });
      window.location.href = `/account/messages/${result.id}`;
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not start the conversation.');
      setPicker(false);
    }
  }

  async function searchMessages() {
    if (q.trim().length < 2) return;
    const data = await api.get<{ items: { conversationId: string; preview: string; createdAt: string }[] }>(`/messages/search?q=${encodeURIComponent(q.trim())}`).catch(() => ({ items: [] }));
    setSearch(data.items);
  }

  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="My Messages">
      <div className="mx-auto max-w-2xl">
        <div className="flex items-center gap-2">
          <label className="relative flex-1">
            <span className="sr-only">Search messages</span>
            <input
              value={q}
              onChange={(event) => {
                setQ(event.target.value);
                setSearch(null);
              }}
              onKeyDown={(event) => event.key === 'Enter' && void searchMessages()}
              placeholder="Search people or press Enter to search messages…"
              className="h-11 w-full rounded-full border border-ds-line bg-ds-surface-raised pl-4 pr-10 text-[0.9375rem] text-ds-ink outline-none placeholder:text-ds-ink-muted focus:border-ds-primary"
            />
            <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-ds-ink-muted" aria-hidden>⌕</span>
          </label>
          <button type="button" onClick={openPicker} className="inline-flex h-11 shrink-0 items-center gap-1 rounded-full bg-ds-primary px-4 text-sm font-bold text-ds-primary-ink" aria-label="New message">
            ✎ <span className="hidden sm:inline">New</span>
          </button>
        </div>

        <div className="mt-4 flex gap-2 overflow-x-auto pb-1 no-scrollbar" role="tablist" aria-label="Inbox">
          {BOXES.map((item) => (
            <button key={item.key} type="button" role="tab" aria-selected={box === item.key} onClick={() => setBox(item.key)} className={`inline-flex h-9 shrink-0 items-center rounded-full border px-3.5 text-[0.8125rem] font-semibold transition-colors ${box === item.key ? 'border-transparent bg-ds-primary-soft text-ds-primary-strong' : 'border-ds-line bg-ds-surface-raised text-ds-ink hover:border-ds-line-strong'}`}>
              {item.label}
              {item.key === 'requests' && requests > 0 && <span className="ml-1 rounded-full bg-ds-primary px-1.5 text-[0.6875rem] font-bold text-ds-primary-ink">{requests}</span>}
            </button>
          ))}
        </div>

        {error && <p role="status" className="mt-4 rounded-xl bg-ds-surface-sunken p-3 text-sm text-ds-ink">{error}</p>}

        <FriendRequests onAccepted={() => void load()} />

        {search && (
          <section className="mt-4 rounded-2xl border border-ds-line bg-ds-surface-raised p-4">
            <h2 className="text-sm font-bold">Messages matching “{q}”</h2>
            {search.length === 0 ? <p className="mt-2 text-sm text-ds-ink-muted">No messages found.</p> : (
              <ul className="mt-2 grid gap-2">
                {search.map((hit, index) => (
                  <li key={index}><Link href={`/account/messages/${hit.conversationId}`} className="block rounded-xl bg-ds-surface-sunken px-3 py-2 text-sm">{hit.preview}<span className="block text-xs text-ds-ink-muted">{when(hit.createdAt)}</span></Link></li>
                ))}
              </ul>
            )}
          </section>
        )}

        {box === 'requests' && <p className="mt-4 text-sm text-ds-ink-muted">Message requests come from members who follow you and whom you follow back. Accept to reply; declining is private — they are not told.</p>}

        <ul className="mt-4 divide-y divide-ds-line overflow-hidden rounded-2xl border border-ds-line bg-ds-surface-raised">
          {items === null ? (
            <li className="p-4 text-sm text-ds-ink-muted">Loading…</li>
          ) : items.length === 0 ? (
            <li className="p-2">
              <EmptyState
                className="border-0 bg-transparent py-10"
                title={box === 'requests' ? 'No message requests' : box === 'archived' ? 'Nothing archived' : 'No conversations yet'}
                description={box === 'all' ? 'You can message your friends, and members who follow you back. Add friends from any community or group’s Members list — once they accept, they appear here.' : undefined}
              />
            </li>
          ) : (
            items.map((item) => (
              <li key={item.id}>
                <Link href={`/account/messages/${item.id}`} className="flex min-h-[4.5rem] items-center gap-3 px-4 py-3 hover:bg-ds-surface-sunken">
                  <Avatar name={item.member.name} src={item.member.avatarUrl} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold">{item.member.username ? `@${item.member.username}` : item.member.name}</span>
                      <span className="shrink-0 text-xs text-ds-ink-muted">{when(item.updatedAt)}</span>
                    </span>
                    <span className="flex items-center justify-between gap-2">
                      <span className={`truncate text-sm ${item.unread ? 'font-semibold text-ds-ink' : 'text-ds-ink-muted'}`}>
                        {item.incomingRequest ? 'Wants to message you' : item.waitingForThem ? 'Request sent — waiting for them to accept' : item.lastMessage ? `${item.lastMessage.mine ? 'You: ' : ''}${item.lastMessage.preview}` : 'No messages yet'}
                      </span>
                      {item.unread > 0 && <span className="min-w-6 shrink-0 rounded-full bg-ds-primary px-2 text-center text-xs font-bold leading-6 text-ds-primary-ink">{item.unread}</span>}
                      {item.muted && <span className="shrink-0 text-xs text-ds-ink-muted" aria-label="Muted">🔕</span>}
                    </span>
                  </span>
                </Link>
              </li>
            ))
          )}
        </ul>
      </div>

      <Sheet open={picker} onClose={() => setPicker(false)} title="New message" description="Your friends and members who follow you back." size="sm">
        <ul className="grid gap-1">
              {people === null ? <li className="text-sm text-ds-ink-muted">Loading…</li> : people.length === 0 ? (
                <li className="text-sm text-ds-ink-muted">Nobody yet. Add friends from the Members tab of any <Link href="/experiences/communities" className="underline">community</Link>, or follow members from their profile.</li>
              ) : people.map((person) => (
                <li key={person.id}>
                  <button type="button" onClick={() => start(person.id)} className="flex min-h-12 w-full items-center gap-3 rounded-ds-md px-2 text-left transition-colors hover:bg-ds-surface-sunken">
                    <Avatar name={person.name} src={person.avatarUrl} size="sm" />
                    <span className="font-semibold">{person.username ? `@${person.username}` : person.name}</span>
                  </button>
                </li>
              ))}
            </ul>
      </Sheet>
    </DashboardShell>
  );
}

/** Friend requests sent from community and group member lists: accept and they join your Messages. */
function FriendRequests({ onAccepted }: { onAccepted: () => void }) {
  const [rows, setRows] = useState<{ id: string; member: Person }[] | null>(null);
  const [note, setNote] = useState('');
  const load = useCallback(() => api.get<{ incoming: { id: string; member: Person }[] }>('/social/friends').then((r) => setRows(r.incoming)).catch(() => setRows([])), []);
  useEffect(() => { void load(); }, [load]);
  if (!rows?.length && !note) return null;
  const respond = async (id: string, accept: boolean, name: string) => {
    try {
      const res = await api.post<{ conversationId?: string | null }>(`/social/friends/${id}/respond`, { accept });
      if (accept && res.conversationId) { window.location.href = `/account/messages/${res.conversationId}`; return; }
      setNote(accept ? `You and ${name} are friends — your conversation is below.` : 'Request declined.');
      await load();
      if (accept) onAccepted();
    } catch (e) { setNote(e instanceof ApiError ? e.message : 'Could not answer the request.'); }
  };
  return (
    <section aria-label="Friend requests" className="mt-4 rounded-2xl border border-ds-line bg-ds-surface-raised p-3">
      <h2 className="px-1 text-sm font-bold">Friend requests{rows?.length ? ` (${rows.length})` : ''}</h2>
      {note && <p role="status" className="px-1 pt-1 text-sm text-ds-ink">{note}</p>}
      <ul className="mt-1 divide-y divide-ds-line">
        {(rows ?? []).map((r) => (
          <li key={r.id} className="flex items-center gap-3 py-2">
            <Avatar name={r.member.name} src={r.member.avatarUrl} size="md" />
            <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{r.member.name}</span>{r.member.username && <span className="block truncate text-xs text-ds-ink-muted">@{r.member.username}</span>}</span>
            <button type="button" onClick={() => void respond(r.id, true, r.member.name)} className="inline-flex min-h-9 items-center rounded-full bg-ds-primary px-3 text-xs font-bold text-ds-primary-ink">Accept</button>
            <button type="button" onClick={() => void respond(r.id, false, r.member.name)} className="inline-flex min-h-9 items-center rounded-full border border-ds-line px-3 text-xs font-semibold">Decline</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
