'use client';

import { askText } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { useState } from 'react';
import { AdminShell, Panel } from '@/components/admin/AdminShell';
import { ApiError, api } from '@/lib/api';
import { useApi } from '@/lib/useApi';

interface Row { id: string; slug: string; name: string; kind: string; status: string; accessType: string; official: boolean; isDemo: boolean; createdAt: string; moderationReason?: string | null; members: number; pending: number; city: string | null }
interface Join { at: string; status: string; role: string; member: string; group: string; slug: string; kind: string }

/**
 * Communities and study groups that members create are live straight away.
 * Here the team restricts (no new members), suspends (hidden while you look
 * into it) or restores them, and can see the creator's contact (audited).
 */
export default function AdminGroupsPage() {
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const { data, reload } = useApi<{ items: Row[]; recentJoins: Join[] }>(`/cc/groups/overview?${kind ? `kind=${kind}&` : ''}${status ? `status=${status}&` : ''}${q ? `q=${encodeURIComponent(q)}` : ''}`);
  const [contact, setContact] = useState<{ id: string; name: string | null; phone: string | null; creator: { name: string; email: string; username: string | null } | null; hasPassword: boolean } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  async function moderate(row: Row, action: 'restrict' | 'suspend' | 'restore') {
    const reason = action === 'restore' ? undefined : (await askText(`Why ${action} “${row.name}”? The group admins will see this.`));
    if (action !== 'restore' && !reason) return;
    try {
      await api.post(`/cc/groups/${row.id}/moderate`, { action, reason });
      setMessage(`${row.name}: ${action === 'restore' ? 'restored' : action === 'restrict' ? 'restricted' : 'suspended'}.`);
      reload();
    } catch (caught) {
      setMessage(caught instanceof ApiError ? caught.message : 'That did not work.');
    }
  }
  async function showContact(row: Row) {
    const data = await api.get<Omit<NonNullable<typeof contact>, 'id'>>(`/cc/groups/${row.id}/contact`).catch(() => null);
    if (data) setContact({ id: row.id, ...data });
  }
  return (
    <AdminShell title="Communities, groups & study groups" permission="communities.view">
      <div className="mb-3 flex flex-wrap gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="field max-w-xs" aria-label="Search" />
        {[['', 'All'], ['COMMUNITY', 'Communities'], ['GROUP', 'Groups'], ['STUDY_GROUP', 'Study groups']].map(([key, text]) => <button key={key} type="button" onClick={() => setKind(key!)} className={`chip ${kind === key ? 'chip-active' : ''}`}>{text}</button>)}
        {[['', 'Any status'], ['PUBLISHED', 'Live'], ['PENDING_REVIEW', 'Waiting (old flow)'], ['RESTRICTED', 'Restricted'], ['SUSPENDED', 'Suspended']].map(([key, text]) => <button key={key} type="button" onClick={() => setStatus(key!)} className={`chip ${status === key ? 'chip-active' : ''}`}>{text}</button>)}
      </div>
      {message && <p className="mb-3 rounded-xl bg-sand p-2 text-sm">{message}</p>}
      {data && data.recentJoins.length > 0 && (
        <Panel className="mb-3">
          <p className="text-sm font-bold">Latest joins</p>
          <ul className="mt-2 grid gap-1 text-xs text-ink-soft">
            {data.recentJoins.slice(0, 10).map((j, i) => <li key={i}>{new Date(j.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · <strong>{j.member}</strong> {j.status === 'PENDING' ? 'asked to join' : j.role === 'ADMIN' ? 'created' : 'joined'} <Link href={`/experiences/communities/${j.slug}`} target="_blank" className="underline">{j.group}</Link></li>)}
          </ul>
        </Panel>
      )}
      <Panel>
        <ul className="grid gap-2 text-sm">
          {!data ? <li className="text-ink-muted">Loading…</li> : data.items.length === 0 ? <li className="text-ink-muted">None.</li> : data.items.map((row) => (
            <li key={row.id} className="rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <Link href={`/experiences/communities/${row.slug}`} target="_blank" className="inline-flex min-h-10 min-w-11 items-center justify-center px-2 font-semibold underline">{row.name}</Link>
                  <span className="block text-xs text-ink-muted">{row.kind === 'STUDY_GROUP' ? 'Study group' : row.kind === 'GROUP' ? 'Group' : 'Community'} · {row.accessType === 'PRIVATE' ? 'private' : row.accessType === 'PAID' ? 'paid' : row.accessType === 'APPROVAL' ? 'public, approval to join' : 'public, join instantly'} · {row.status === 'PUBLISHED' ? 'live' : row.status.toLowerCase().replace('_', ' ')}{row.city ? ` · ${row.city}` : ''}{row.official ? ' · official' : ''}{row.isDemo ? ' · demo' : ''}</span>
                  <span className="block text-xs font-semibold text-ink-soft">{row.members} {row.members === 1 ? 'member' : 'members'}{row.pending ? ` · ${row.pending} waiting to join` : ''} · created {new Date(row.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                </span>
                <span className="flex flex-wrap gap-2 text-xs">
                  <button type="button" onClick={() => showContact(row)} className="inline-flex min-h-10 min-w-11 items-center justify-center px-2 underline">Creator contact</button>
                  <Link href={`/admin/r/communities/${row.id}`} className="inline-flex min-h-10 min-w-11 items-center justify-center px-2 underline">Edit</Link>
                  {row.status !== 'RESTRICTED' && row.status !== 'SUSPENDED' && <button type="button" onClick={() => moderate(row, 'restrict')} className="inline-flex min-h-10 min-w-11 items-center justify-center px-2 underline">Restrict</button>}
                  {row.status !== 'SUSPENDED' && <button type="button" onClick={() => moderate(row, 'suspend')} className="inline-flex min-h-10 min-w-11 items-center justify-center px-2 text-danger underline">Suspend</button>}
                  {row.status === 'PENDING_REVIEW' && <button type="button" onClick={() => moderate(row, 'restore')} className="inline-flex min-h-10 min-w-11 items-center justify-center px-2 font-semibold underline">Make live</button>}
                  {(row.status === 'RESTRICTED' || row.status === 'SUSPENDED') && <button type="button" onClick={() => moderate(row, 'restore')} className="inline-flex min-h-10 min-w-11 items-center justify-center px-2 font-semibold underline">Restore</button>}
                </span>
              </div>
              {contact?.id === row.id && (
                <p className="mt-2 rounded-lg bg-[#fff8e6] p-2 text-xs">Contact (team only, viewing is recorded): {contact.name ?? '—'} · {contact.phone ?? '—'}{contact.creator ? ` · account ${contact.creator.name} ${contact.creator.username ? `@${contact.creator.username}` : ''} (${contact.creator.email})` : ''}{row.accessType === 'PRIVATE' ? ` · password ${contact.hasPassword ? 'set (unreadable)' : 'not set'}` : ''}</p>
              )}
            </li>
          ))}
        </ul>
      </Panel>
    </AdminShell>
  );
}
