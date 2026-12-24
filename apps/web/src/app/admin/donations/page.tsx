'use client';

import { askConfirm } from '@/components/ui/AskSheet';
import { useState } from 'react';
import { DONATION_STATUSES, SUPPORTED_CURRENCIES, formatMoney, moneyInputHelp, parseMoneyInput, toMajor } from '@enhakkore/shared';
import { AdminShell, Panel, StatusPill, btn } from '@/components/admin/AdminShell';
import { ApiError, api } from '@/lib/api';
import { can } from '@/lib/admin';
import { useSession } from '@/lib/session';
import { useApi, useQueryParam } from '@/lib/useApi';
import { downloadCsv } from '@/lib/download';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { Select } from '@/components/ui/Select';
import { Field, Sheet, textarea } from '@/components/ui/canvas';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Donations: recorded when a donor sends a confirmation, counted only once verified. Never business income. */
export default function DonationsPage() {
  const { user } = useSession();
  const initial = useQueryParam('status');
  const [status, setStatus] = useState<string | null>(null);
  const current = status ?? initial ?? '';
  const { data, reload } = useApi<{ items: any[]; totals: any[] }>(`/cc/finance/donations?pageSize=200${current ? `&status=${current}` : ''}`);
  const projects = useApi<{ items: any[] }>('/cc/r/impact?pageSize=100');
  const [adding, setAdding] = useState(false);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<string>(SUPPORTED_CURRENCIES[0]);
  const [error, setError] = useState<string | null>(null);
  const [revealing, setRevealing] = useState<any | null>(null);
  const verified = (data?.totals ?? []).filter((row) => row.status === 'SUCCEEDED');

  return (
    <AdminShell
      title="Donations"
      permission="donations.view"
      actions={
        <>
          {can(user, 'donations.create') && <button className={btn.gold} onClick={() => setAdding(true)}>+ Record a donation</button>}
          {can(user, 'donations.export') && <button className={btn.secondary} onClick={() => downloadCsv('/cc/finance/export/donations.csv', 'enhakkore-donations.csv')}>Export CSV</button>}
        </>
      }
    >
      <p className="mb-4 rounded-xl bg-white p-3 text-xs text-ink-muted">Donations are kept apart from Enhakkore’s business income and never appear in Finance. A donation counts — and shows on a project page — only once its status is “Succeeded”, meaning someone has checked the account statement.</p>
      <div className="mb-5 grid gap-3 md:grid-cols-3">
        <div className="rounded-2xl border border-line bg-white p-4"><p className="text-xs text-ink-muted">Verified donations (all time)</p><p className="mt-1 text-lg font-bold text-safari-700">{verified.length ? verified.map((row) => formatMoney({ amount: row.amount, currency: row.currency })).join(' · ') : '—'}</p></div>
      </div>
      {error && !adding && <p role="alert" className="mb-4 rounded-xl bg-white p-3 text-sm text-danger">{error}</p>}
      {adding && (
        <Panel title="Record a donation" className="mb-5">
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              setError(null);
              const typed = parseMoneyInput(amount, currency);
              if (!typed.ok) return setError(moneyInputHelp(typed.problem, currency));
              try {
                await api.post('/cc/finance/donations', {
                  amount: toMajor(typed.minor, currency),
                  currency,
                  projectId: String(form.get('projectId') ?? '') || null,
                  donorName: String(form.get('donorName') ?? '') || null,
                  donorPhone: String(form.get('donorPhone') ?? '') || null,
                  anonymous: !!form.get('anonymous'),
                  method: String(form.get('method')),
                  reference: String(form.get('reference') ?? '') || null,
                  receivedAt: String(form.get('receivedAt') ?? '') || null,
                  // Maker-checker: a hand-recorded donation starts pending; someone else verifies it.
                  status: 'PENDING',
                  notes: String(form.get('notes') ?? '') || null,
                });
                setAdding(false);
                setAmount('');
                await reload();
              } catch (caught) {
                setError(caught instanceof ApiError ? Object.values(caught.fields)[0] ?? caught.message : 'Could not save.');
              }
            }}
          >
            <MoneyInput label="Amount" value={amount} onChange={setAmount} currency={currency} required testId="donation-amount" />
            <label className="grid content-start gap-1 text-xs font-semibold">Currency<Select value={currency} onChange={(event) => setCurrency(event.target.value)} className="field">{SUPPORTED_CURRENCIES.map((code) => <option key={code}>{code}</option>)}</Select></label>
            <label className="grid gap-1 text-xs font-semibold">Project<Select name="projectId" className="field"><option value="">General outreach</option>{(projects.data?.items ?? []).map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</Select></label>
            <label className="grid gap-1 text-xs font-semibold">Method<Select name="method" className="field"><option value="BANK_TRANSFER">Bank transfer</option><option value="MOBILE_MONEY">Mobile money</option><option value="CASH">Cash</option><option value="OTHER">Other</option></Select></label>
            <label className="grid gap-1 text-xs font-semibold">Donor name<input name="donorName" className="field" /></label>
            <label className="grid gap-1 text-xs font-semibold">Donor phone<input name="donorPhone" className="field" /></label>
            <label className="grid gap-1 text-xs font-semibold">Transfer reference<input name="reference" className="field" /></label>
            <label className="grid gap-1 text-xs font-semibold">Received on<input name="receivedAt" type="date" className="field" /></label>
            <label className="grid gap-1 text-xs font-semibold sm:col-span-2">Notes<input name="notes" className="field" /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="anonymous" /> Donor wishes to stay anonymous</label>
            <p className="text-sm text-ink-muted">Saved as pending. Another member of the team checks the statement and verifies it before it counts on the project page.</p>
            {error && <p className="text-sm text-danger sm:col-span-2">{error}</p>}
            <div className="flex gap-2 sm:col-span-2"><button className={btn.primary}>Save</button><button type="button" className={btn.secondary} onClick={() => setAdding(false)}>Cancel</button></div>
          </form>
        </Panel>
      )}
      <div className="mb-3 flex flex-wrap gap-2">
        <button className={`chip ${current === '' ? 'chip-active' : ''}`} onClick={() => setStatus('')}>All</button>
        {DONATION_STATUSES.map((value) => <button key={value} className={`chip ${current === value ? 'chip-active' : ''}`} onClick={() => setStatus(value)}>{value.toLowerCase()}</button>)}
      </div>
      <Panel className="!p-0">
        {!data ? <p className="p-5 text-sm text-ink-muted">Loading…</p> : data.items.length === 0 ? <p className="p-5 text-sm text-ink-muted">No donations recorded.</p> : (
          <ul className="divide-y divide-line">
            {data.items.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                <div>
                  <p className="font-semibold">{formatMoney({ amount: row.amount, currency: row.currency })} · {row.donorName ?? (row.anonymous ? 'Anonymous' : 'Unnamed')}</p>
                  <p className="text-xs text-ink-muted">{row.project?.title ?? 'General outreach'} · {row.method.replace('_', ' ').toLowerCase()}{row.reference ? ` · ${row.reference}` : ''} · {new Date(row.receivedAt ?? row.createdAt).toLocaleDateString('en-GB')}</p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusPill status={row.status} />
                  {can(user, 'donations.publish') && row.status !== 'SUCCEEDED' && row.method !== 'CHECKOUT' && row.recordedById !== user?.id && <button className={btn.green} onClick={async () => { if ((await askConfirm('Mark as verified? Only do this after checking the account statement.'))) { try { await api.patch(`/cc/finance/donations/${row.id}`, { status: 'SUCCEEDED' }); } catch (caught) { setError(caught instanceof ApiError ? caught.message : 'Could not verify.'); } await reload(); } }}>Verify</button>}
                  {row.recordedById === user?.id && row.status === 'PENDING' && <span className="text-xs text-ink-muted">Recorded by you — another person verifies it</span>}
                  {row.donorHidden && can(user, 'donations.publish') && <button className={btn.secondary} data-testid="donor-reveal" onClick={() => setRevealing(row)}>Show donor details</button>}
                  {can(user, 'donations.edit') && row.status === 'PENDING' && <button className={btn.secondary} onClick={async () => { await api.patch(`/cc/finance/donations/${row.id}`, { status: 'FAILED' }); await reload(); }}>Not received</button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {revealing && <DonorRevealSheet row={revealing} onClose={() => setRevealing(null)} />}
    </AdminShell>
  );
}

/**
 * The donor of an anonymous donation, or of one by a deleted account, is hidden everywhere. Someone who verifies
 * donations can open it for one donation at a time, to check it, with a written reason that goes in the audit trail.
 * Shown here only, never kept on the page or put in an export.
 */
function DonorRevealSheet({ row, onClose }: { row: any; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<{ donorName: string | null; donorPhone: string | null; donorEmail: string | null; message: string | null } | null>(null);
  const open = async () => {
    if (reason.trim().length < 10) return setProblem('Say why you need to see who gave this (at least 10 characters).');
    setBusy(true);
    setProblem(null);
    try {
      setShown(await api.post(`/cc/finance/donations/${row.id}/reveal`, { reason: reason.trim() }));
    } catch (caught) {
      setProblem(caught instanceof ApiError ? caught.message : 'Could not open the donor details.');
    } finally {
      setBusy(false);
    }
  };
  const who = row.donorHidden === 'DELETED' ? 'This donation was made by an account that has since been deleted.' : 'The donor asked to stay anonymous.';
  return (
    <Sheet
      title="Show donor details"
      onClose={onClose}
      footer={shown
        ? <button type="button" onClick={onClose} className="h-12 w-full rounded-full bg-[#d4b07a] font-bold text-[#0b0d14]">Done</button>
        : <button type="button" onClick={open} disabled={busy} className="h-12 w-full rounded-full bg-[#d4b07a] font-bold text-[#0b0d14] disabled:opacity-60" data-testid="donor-reveal-open">{busy ? 'Opening…' : 'Show details'}</button>}
    >
      <div className="grid gap-4 text-sm">
        <div className="rounded-2xl bg-[#f4efe6] p-4 text-[#0b0e16]">
          <p className="font-semibold">{formatMoney({ amount: row.amount, currency: row.currency })}{row.reference ? ` · ${row.reference}` : ''}</p>
          <p className="mt-1">{who} Open the details only to check this donation. Your name, the time and your reason are kept in the audit trail.</p>
        </div>
        {shown ? (
          <dl className="grid gap-2 rounded-2xl border border-line p-4" data-testid="donor-revealed">
            <div><dt className="text-xs text-ink-muted">Name</dt><dd className="font-semibold">{shown.donorName ?? '—'}</dd></div>
            <div><dt className="text-xs text-ink-muted">Phone</dt><dd>{shown.donorPhone ?? '—'}</dd></div>
            <div><dt className="text-xs text-ink-muted">Email</dt><dd>{shown.donorEmail ?? '—'}</dd></div>
            {shown.message && <div><dt className="text-xs text-ink-muted">Message</dt><dd>{shown.message}</dd></div>}
          </dl>
        ) : (
          <Field label="Reason" hint="For example: matching this gift to the bank statement." error={problem ?? undefined}>
            <textarea className={textarea} value={reason} onChange={(event) => { setReason(event.target.value); setProblem(null); }} maxLength={500} data-testid="donor-reveal-reason" />
          </Field>
        )}
      </div>
    </Sheet>
  );
}
