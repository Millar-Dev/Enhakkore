'use client';

import { askConfirm, askText } from '@/components/ui/AskSheet';
import { useEffect, useState } from 'react';
import { formatMoney } from '@enhakkore/shared';
import { AdminShell, Panel, StatusPill, btn } from '@/components/admin/AdminShell';
import { Avatar } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { can } from '@/lib/admin';
import { useSession } from '@/lib/session';
import { useApi, useQueryParam } from '@/lib/useApi';
import { downloadCsv } from '@/lib/download';
import { Select } from '@/components/ui/Select';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Customers and members. Opening a full record is logged; passwords and tokens are never shown. */
export default function MembersPage() {
  const { user } = useSession();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const list = useApi<{ items: any[]; total: number }>(`/cc/people/members?pageSize=50${q ? `&q=${encodeURIComponent(q)}` : ''}${status ? `&status=${status}` : ''}`);
  const linked = useQueryParam('id');
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => { if (linked) setOpenId(linked); }, [linked]);
  const detail = useApi<any>(openId ? `/cc/people/members/${openId}` : null);
  const [error, setError] = useState<string | null>(null);

  return (
    <AdminShell title="Customers & members" permission="members.view" actions={can(user, 'members.export') ? <button className={btn.secondary} onClick={() => downloadCsv('/cc/people/export/members.csv', 'enhakkore-members.csv')}>Export CSV</button> : undefined}>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <input className="field" placeholder="Search name, email, phone, city" value={q} onChange={(event) => setQ(event.target.value)} />
        <Select aria-label="Status" className="field sm:w-48" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option></Select>
      </div>
      <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
        <Panel className="!p-0">
          {!list.data ? <p className="p-5 text-sm text-ink-muted">Loading…</p> : (
            <ul className="divide-y divide-line">
              {list.data.items.map((row) => (
                <li key={row.id}>
                  <button className={`flex w-full items-center gap-3 p-3 text-left hover:bg-[#fbf9f5] ${openId === row.id ? 'bg-[#fbf9f5]' : ''}`} onClick={() => setOpenId(row.id)}>
                    <Avatar name={row.name} src={row.avatarUrl} size="sm" />
                    <div className="min-w-0 flex-1 text-sm"><p className="truncate font-semibold">{row.name}</p><p className="truncate text-xs text-ink-muted">{row.email} · {[row.city, row.country].filter(Boolean).join(', ')}</p></div>
                    {row.status !== 'ACTIVE' && <StatusPill status={row.status} />}
                  </button>
                </li>
              ))}
              {list.data.items.length === 0 && <li className="p-5 text-sm text-ink-muted">No members found.</li>}
            </ul>
          )}
        </Panel>
        {openId && (
          <Panel title="Member record">
            {!detail.data ? <p className="text-sm text-ink-muted">Loading…</p> : (
              <div className="grid gap-4 text-sm">
                <div className="flex items-center gap-3"><Avatar name={detail.data.user.name} src={detail.data.user.avatarUrl} size="lg" /><div><p className="text-lg font-bold">{detail.data.user.name}</p><p className="text-ink-muted">{detail.data.user.email}{detail.data.user.phone ? ` · ${detail.data.user.phone}` : ''}</p><p className="text-xs text-ink-muted">Joined {new Date(detail.data.user.createdAt).toLocaleDateString('en-GB')} · last sign-in {detail.data.user.lastLoginAt ? new Date(detail.data.user.lastLoginAt).toLocaleDateString('en-GB') : 'never'}</p></div></div>
                <div className="flex flex-wrap items-center gap-2"><StatusPill status={detail.data.user.status} />{detail.data.user.statusReason && <span className="text-xs text-ink-muted">{detail.data.user.statusReason}</span>}</div>
                {detail.data.user.status === 'DELETED' && (
                  <p className="text-xs text-ink-muted" data-testid="deleted-final">This account was deleted by its owner. It cannot be reactivated or given a new password; the person can register again as a new member.</p>
                )}
                {can(user, 'members.edit') && detail.data.user.role !== 'ADMIN' && detail.data.user.status !== 'DELETED' && (
                  <div className="flex gap-2">
                    <button
                      className={detail.data.user.status === 'ACTIVE' ? btn.danger : btn.green}
                      onClick={async () => {
                        const next = detail.data.user.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
                        const reason = (await askText(next === 'SUSPENDED' ? 'Reason for suspending (kept on record; they are signed out everywhere):' : 'Reason for reactivating:'));
                        if (!reason) return;
                        try {
                          await api.post(`/cc/people/members/${openId}/status`, { status: next, reason });
                          await Promise.all([detail.reload(), list.reload()]);
                        } catch (caught) {
                          setError(caught instanceof ApiError ? caught.message : 'Could not change.');
                        }
                      }}
                    >
                      {detail.data.user.status === 'ACTIVE' ? 'Suspend account' : 'Reactivate account'}
                    </button>
                    <button
                      className={btn.secondary}
                      onClick={async () => {
                        if (!(await askConfirm('Email this member a one-time link to set a new password? It goes only to their own email address and is recorded.'))) return;
                        try {
                          const result = await api.post<{ emailed: boolean; sentTo: string; expiresAt: string }>(`/cc/people/people/${openId}/password-link`);
                          setError(result.emailed ? `Link emailed to ${result.sentTo} (expires ${new Date(result.expiresAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}).` : 'Email is not connected, so the link could not be delivered. Connect email first.');
                        } catch (caught) {
                          setError(caught instanceof ApiError ? caught.message : 'Could not create a link.');
                        }
                      }}
                    >
                      Password reset link
                    </button>
                  </div>
                )}
                {error && <p className="text-danger">{error}</p>}
                <MoneyPanel data={detail.data} />
                <Section title="Trip bookings & applications" rows={detail.data.bookings.map((row: any) => `${row.reference} · ${row.trip.title} · ${row.status.toLowerCase()}${row.money ? ` · ${moneyWords(row.money)}` : ''}`)} />
                <Section title="Event registrations" rows={detail.data.registrations.map((row: any) => `${row.reference} · ${row.event.title} · ${row.status.replace(/_/g, ' ').toLowerCase()}${row.money ? ` · ${moneyWords(row.money)}` : ''}`)} />
                <Section title="Activity requests" rows={detail.data.activityRequests.map((row: any) => `${row.activity.title} · ${row.status.toLowerCase()}`)} />
                <Section title="Enquiries" rows={detail.data.enquiries.map((row: any) => `${row.reference} · ${row.type.toLowerCase()} · ${row.subjectTitle ?? ''} · ${row.status.toLowerCase()}`)} />
                {(detail.data.possiblySame.registrations.length > 0 || detail.data.possiblySame.enquiries.length > 0) && (
                  <div data-testid="possibly-same">
                    <Section
                      title="Possibly the same person"
                      rows={[
                        ...detail.data.possiblySame.registrations.map((row: any) => `${row.reference} · ${row.event.title} · ${new Date(row.createdAt).toLocaleDateString('en-GB')} · ${row.status.replace(/_/g, ' ').toLowerCase()}${row.money ? ` · ${moneyWords(row.money)}` : ''}`),
                        ...detail.data.possiblySame.enquiries.map((row: any) => `${row.reference} · ${row.type.toLowerCase()} · ${new Date(row.createdAt).toLocaleDateString('en-GB')} · ${row.status.toLowerCase()}`),
                      ]}
                    />
                    <p className="mt-1 text-xs text-ink-muted">Made without an account, with the same email or phone. Not counted in the totals above.</p>
                  </div>
                )}
                <Section title="Reports about this member" rows={detail.data.reports.map((row: any) => `${row.reason} · ${row.status.toLowerCase()}`)} />
                {detail.data.sessions.length > 0 && <Section title="Signed in on" rows={detail.data.sessions.map((row: any) => `${row.userAgent?.slice(0, 60) ?? 'Unknown device'} · last seen ${new Date(row.lastSeenAt).toLocaleString('en-GB')}`)} />}
                <p className="text-xs text-ink-muted">Opening this record was written to the audit log.</p>
              </div>
            )}
          </Panel>
        )}
      </div>
    </AdminShell>
  );
}

type Money = { currency: string; received: number; unchecked: number; returned: number; checking: number; owed: number; kept: number; toPay: number };
const fmt = (amount: number, currency: string) => formatMoney({ amount, currency: currency as never });

/** The rows of the money panel, in order. Each amount sits in exactly one of them. */
const MONEY_ROWS: { key: keyof Omit<Money, 'currency' | 'unchecked'>; label: string }[] = [
  { key: 'received', label: 'Received' },
  { key: 'returned', label: 'Returned (checked)' },
  { key: 'checking', label: 'Refund being checked' },
  { key: 'owed', label: 'Still owed to the member' },
  { key: 'kept', label: 'Kept under agreed terms' },
  { key: 'toPay', label: 'Still to be paid by the member' },
];

/** One line in the same words as the panel, leaving out rows that are zero. */
function moneyWords(money: Money) {
  return MONEY_ROWS.filter((row) => row.key === 'received' || money[row.key] > 0)
    .map((row) => `${row.label.toLowerCase()} ${fmt(money[row.key], money.currency)}${row.key === 'received' && money.unchecked > 0 ? ` (${fmt(money.unchecked, money.currency)} not yet checked by Finance)` : ''}`)
    .join(' · ');
}

/** Read-only. Recording and checking money stay in Bookings, Registrations and Finance. */
function MoneyPanel({ data }: { data: any }) {
  const hidden = [!data.amounts.trips && 'trip', !data.amounts.tickets && 'ticket'].filter(Boolean);
  return (
    <div data-testid="money-panel">
      <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">Money</p>
      {data.summary.length === 0 ? (
        <p className="text-xs text-ink-faint">{hidden.length === 2 ? 'No amounts shown.' : 'No money recorded.'}</p>
      ) : (
        <div className="mt-1 grid gap-2 sm:grid-cols-2">
          {data.summary.map((money: Money) => (
            <dl key={money.currency} className="rounded-lg bg-[#fbf9f5] px-3 py-2 text-xs">
              <p className="mb-1 font-semibold">{money.currency}</p>
              {MONEY_ROWS.map((row) => (
                <div key={row.key} className={`flex justify-between gap-3 py-0.5 ${money[row.key] === 0 ? 'text-ink-faint' : ''}`}>
                  <dt>{row.label}</dt>
                  <dd className="font-semibold tabular-nums">{fmt(money[row.key], money.currency)}</dd>
                </div>
              ))}
              {money.unchecked > 0 && <p className="mt-1 text-ink-muted">{fmt(money.unchecked, money.currency)} of what was received is not yet checked by Finance.</p>}
            </dl>
          ))}
        </div>
      )}
      {hidden.length > 0 && <p className="mt-1 text-xs text-ink-muted" data-testid="amounts-hidden">{hidden.length === 2 ? 'Amounts are not shown: trip amounts need a bookings or finance right, ticket amounts an events or finance right.' : hidden[0] === 'trip' ? 'Trip amounts are not shown: they need a bookings or finance right.' : 'Ticket amounts are not shown: they need an events or finance right.'}</p>}
    </div>
  );
}

function Section({ title, rows }: { title: string; rows: string[] }) {
  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">{title}</p>
      {rows.length === 0 ? <p className="text-xs text-ink-faint">None</p> : <ul className="mt-1 space-y-1">{rows.map((row, index) => <li key={index} className="rounded-lg bg-[#fbf9f5] px-3 py-1.5 text-xs">{row}</li>)}</ul>}
    </div>
  );
}
