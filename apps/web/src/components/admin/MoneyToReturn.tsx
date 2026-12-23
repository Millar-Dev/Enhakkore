'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { APPLICATION_STATUS_LABELS, PAYMENT_RECORD_METHOD_LABELS, REFUND_CAUSE_LABELS, formatMoney, toMajor } from '@enhakkore/shared';
import { askConfirm, askText } from '@/components/ui/AskSheet';
import { Field, Sheet, textarea } from '@/components/ui/canvas';
import { api } from '@/lib/api';
import { can } from '@/lib/admin';
import { useSession } from '@/lib/session';
import { Panel, btn } from './AdminShell';
import { RefundSheet, type RefundBooking } from './RefundSheet';
import { sums } from './ResourceExtras';
import { fail, useCached, useToast } from './kit';
import { DueFigures, DueStates, day, sheetButton, useAmount, useSend, type RefundDueView } from './tripMoney';

interface Entry { id: string; kind: string; cause: string; amount: number; reason: string | null; terms: string | null; status: string; createdAt: string; createdById: string | null; by: string | null; decidedAt: string | null; decidedBy: string | null; decisionNote: string | null }
interface Sent { id: string; amount: number; currency: string; method: string | null; reference: string | null; notes: string | null; status: string; createdAt: string; createdById: string | null; by: string | null; verifiedAt: string | null; verifiedBy: string | null; rejectedAt: string | null; rejectedBy: string | null; rejectReason: string | null }
interface Row extends RefundDueView {
  booking: { id: string; reference: string; shownStatus: string; amountPaid: number; userId: string; user: { name: string; email: string; phone: string | null }; trip: { title: string; cancellationPolicy: string | null }; departure: { id: string; startDate: string } };
  proposal: Entry | null;
}
interface Detail extends Row { entries: Entry[]; refunds: Sent[] }
interface List { items: Row[]; total: number; page: number; pageSize: number; counts: Record<string, number>; totals: { toSend: Record<string, number>; checking: Record<string, number> } }

const VIEWS = [['open', 'All open'], ['due', 'To send'], ['overdue', 'Overdue'], ['checking', 'Waiting for check'], ['partial', 'Partly returned'], ['rejected', 'Attempt rejected'], ['approval', 'Decision needed'], ['resolved', 'Finished']] as const;
const statusText = (status: string) => APPLICATION_STATUS_LABELS[status] ?? status.replace(/_/g, ' ').toLowerCase();

/** Every trip booking with money owed back on it: what is still to be sent, what waits for a check, and what is finished. */
export function MoneyToReturn({ q: linked, onChanged }: { q: string | null; onChanged: () => void }) {
  const [view, setView] = useState<string>('open');
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? linked ?? '';
  const [q, setQ] = useState(text);
  useEffect(() => { const timer = setTimeout(() => setQ(text.trim()), 250); return () => clearTimeout(timer); }, [text]);
  const [take, setTake] = useState(25);
  const { data, error, reload } = useCached<List>(`/cc/refunds-due?view=${view}&pageSize=${take}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  const [opened, setOpened] = useState<Row | null>(null);
  const toast = useToast('return-toast');
  const changed = useCallback((message: string) => { toast.show(message); void reload(); onChanged(); }, [toast, reload, onChanged]);
  return (
    <div className="grid gap-4" data-testid="money-to-return">
      <p className="text-sm text-ink-soft">Money owed back on trip bookings. Nothing is sent from here: send it, record it, and someone else checks it. A booking is called refunded only when all of it has been checked.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-line bg-white p-4"><p className="text-xs text-ink-muted">Still to send</p><p className="mt-1 text-lg font-bold text-ink">{data ? sums(data.totals.toSend) : '…'}</p></div>
        <div className="rounded-2xl border border-line bg-white p-4"><p className="text-xs text-ink-muted">Recorded, waiting for a second check</p><p className="mt-1 text-lg font-bold text-ink">{data ? sums(data.totals.checking) : '…'}</p></div>
      </div>
      <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3">
        {VIEWS.map(([key, label]) => <button key={key} type="button" onClick={() => { setView(key); setTake(25); }} className={`chip shrink-0 ${view === key ? 'chip-active' : ''}`} data-testid={`return-view-${key}`}>{label}{data?.counts[key] ? ` (${data.counts[key]})` : ''}</button>)}
      </div>
      <input value={text} onChange={(event) => setTyped(event.target.value)} placeholder="Search name, trip or booking reference" className="field" aria-label="Search money to return" />
      <Panel className="!p-0">
        {!data ? <p className="p-5 text-sm text-ink-muted">{error ?? 'Loading…'}</p> : data.items.length === 0 ? <p className="p-5 text-sm text-ink-muted">{q ? 'Nothing matches.' : view === 'open' ? 'Nothing is owed back.' : 'Nothing here.'}</p> : (
          <ul className="divide-y divide-line">
            {data.items.map((row) => (
              <li key={row.id}>
                <button type="button" onClick={() => setOpened(row)} className="flex w-full flex-wrap items-start justify-between gap-2 p-4 text-left text-sm" data-testid={`return-${row.booking.reference}`}>
                  <span className="min-w-0">
                    <span className="block font-semibold text-ink">{row.booking.user.name} · {row.booking.trip.title}</span>
                    <span className="block text-xs text-ink-muted">{row.booking.reference} · {statusText(row.booking.shownStatus)}{row.resolvedAt ? ` · finished ${day(row.resolvedAt)}` : ` · aim to finish by ${day(row.dueBy)}`}</span>
                    <span className="mt-1.5 flex flex-wrap gap-1"><DueStates states={row.states} />{row.proposal && <span className="rounded-full bg-[#111521] px-2.5 py-1 text-xs font-bold text-white">Decision needed</span>}</span>
                  </span>
                  <span className="sm:text-right"><span className="block font-bold text-ink">{formatMoney({ amount: row.resolvedAt ? row.returned : row.open, currency: row.currency })}</span><span className="block text-xs text-ink-muted">{row.resolvedAt ? 'returned' : 'not finished'}</span></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {data && data.total > data.items.length && <button type="button" className={`${btn.secondary} justify-self-center`} onClick={() => setTake(take + 25)}>Show more ({data.total - data.items.length})</button>}
      {opened && <DueSheet row={opened} onClose={() => setOpened(null)} onChanged={changed} />}
      {toast.node}
    </div>
  );
}

/** One debt in full: the figures, everything that happened to it, and what can be done next. */
function DueSheet({ row, onClose, onChanged }: { row: Row; onClose: () => void; onChanged: (message: string) => void }) {
  const { user } = useSession();
  const { data, error, reload } = useCached<Detail>(`/cc/refunds-due/${row.id}`);
  const [step, setStep] = useState<'see' | 'keep'>('see');
  const [refunding, setRefunding] = useState<RefundBooking | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const due = data ?? row;
  const money = (amount: number) => formatMoney({ amount, currency: due.currency });
  const mayRecord = can(user, 'bookings.edit') && can(user, 'finance.create');
  const mine = row.booking.userId === user?.id;

  const act = async (work: () => Promise<unknown>, message: string) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await work();
      onChanged(message);
    } catch (caught) {
      setProblem(fail(caught));
    }
    await reload();
    setBusy(false);
  };
  const openRefund = async () => {
    try { setRefunding(await api.get<RefundBooking>(`/cc/applications/${row.booking.id}`)); } catch (caught) { setProblem(fail(caught)); }
  };
  const decide = async (entry: Entry, action: 'approve' | 'reject' | 'withdraw') => {
    let note: string | undefined;
    if (action === 'reject') {
      const answer = await askText('Why do you refuse it? The person who proposed it reads this.');
      if (!answer) return;
      note = answer;
    } else if (!(await askConfirm(action === 'approve' ? `Agree to keep ${money(entry.amount)}? The traveller is told, and it is no longer owed.` : 'Take back this proposal? The money stays owed.'))) return;
    await act(() => api.post(`/cc/refunds-due/reductions/${entry.id}/decision`, { action, note }), { approve: 'Agreed. The traveller has been told.', reject: 'Refused. The money stays owed.', withdraw: 'Taken back. The money stays owed.' }[action]);
  };
  const verify = async (line: Sent) => {
    if (!(await askConfirm(`Did ${money(line.amount)} really go out? Check the statement or the note first.`))) return;
    await act(() => api.patch(`/cc/finance/transactions/${line.id}`, { status: 'VERIFIED' }), 'Refund checked.');
  };
  const refuse = async (line: Sent, own: boolean) => {
    const reason = await askText(own ? 'Why do you take back this refund entry?' : 'Why do you refuse this refund?');
    if (reason) await act(() => api.post(`/cc/finance/transactions/${line.id}/reject`, { reason }), 'Refund refused. The money is owed again.');
  };

  if (refunding) return <RefundSheet booking={refunding} onClose={() => { setRefunding(null); void reload(); }} onSaved={() => { setRefunding(null); void reload(); onChanged('Refund recorded. Someone else now checks it.'); }} />;
  if (step === 'keep') return <KeepSheet due={due} onClose={() => setStep('see')} onSaved={() => { setStep('see'); void reload(); onChanged('Proposed. Someone else has to agree before anything changes.'); }} />;

  const proposal = data?.entries.find((entry) => entry.status === 'PROPOSED');
  const steps = data ? [
    ...data.entries.map((entry) => ({ at: entry.createdAt, key: entry.id, node: <EntryLine entry={entry} money={money} /> })),
    ...data.refunds.map((line) => ({ at: line.createdAt, key: line.id, node: (
      <>
        <SentLine line={line} money={money} />
        {line.status === 'PENDING' && !mine && (
          <span className="mt-2 flex flex-wrap gap-2">
            {line.createdById !== user?.id && can(user, 'finance.publish') && <button type="button" disabled={busy} className={btn.small} onClick={() => void verify(line)} data-testid="due-verify">Checked: it went out</button>}
            {(line.createdById === user?.id ? can(user, 'finance.create') : can(user, 'finance.publish')) && <button type="button" disabled={busy} className={btn.smallDanger} onClick={() => void refuse(line, line.createdById === user?.id)} data-testid="due-refuse">{line.createdById === user?.id ? 'Take back my entry' : 'Refuse it'}</button>}
          </span>
        )}
      </>
    ) })),
  ].sort((a, b) => a.at.localeCompare(b.at)) : [];

  return (
    <Sheet
      title="Money to return"
      onClose={onClose}
      footer={due.toSend > 0 && mayRecord && !mine ? (
        <div className="grid gap-2">
          <button type="button" onClick={() => void openRefund()} className={sheetButton} data-testid="due-record">Record money sent back</button>
          {!proposal && <button type="button" onClick={() => setStep('keep')} className="h-11 w-full rounded-full text-sm font-semibold text-[#0b0e16] ring-1 ring-[#d8d0c2]" data-testid="due-keep">Keep some under the cancellation terms</button>}
        </div>
      ) : undefined}
    >
      <div className="grid gap-5" data-testid="due-detail">
        {problem && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm text-danger">{problem}</p>}
        <div className="grid gap-3 rounded-2xl bg-[#f4efe6] p-4">
          <div className="text-sm text-[#0b0e16]">
            <p className="font-semibold">{due.booking.user.name} · {due.booking.reference}</p>
            <p>{due.booking.trip.title} · {day(due.booking.departure.startDate)}</p>
            <p className="text-xs text-[#5d6474]">{[due.booking.user.phone, due.booking.user.email].filter(Boolean).join(' · ')}</p>
          </div>
          <DueStates states={due.states} />
          <DueFigures due={due} />
          <Link href={`/admin/applications?q=${encodeURIComponent(due.booking.reference)}`} className="text-xs font-semibold text-[#0b0e16] underline">Open the booking</Link>
        </div>
        {mine && <p className="rounded-xl bg-[#f4efe6] p-3 text-sm text-[#0b0e16]">This is your own booking, so another member of the team has to handle it.</p>}
        {proposal && (
          <div className="grid gap-2 rounded-2xl border border-warning/40 bg-warning/10 p-4 text-sm text-[#0b0e16]" data-testid="due-proposal">
            <p className="font-bold">Keep {money(proposal.amount)}?</p>
            <p><span className="font-semibold">Why:</span> {proposal.reason}</p>
            <p className="whitespace-pre-line"><span className="font-semibold">Terms:</span> {proposal.terms}</p>
            <p className="text-xs text-[#5d6474]">Proposed by {proposal.by} on {day(proposal.createdAt)}. All of it stays owed until someone else agrees.</p>
            <div className="flex flex-wrap gap-2">
              {proposal.createdById === user?.id ? <button type="button" disabled={busy} className={btn.small} onClick={() => void decide(proposal, 'withdraw')}>Take it back</button> : can(user, 'finance.publish') && !mine && (
                <>
                  <button type="button" disabled={busy} className={btn.small} onClick={() => void decide(proposal, 'approve')} data-testid="proposal-approve">Agree</button>
                  <button type="button" disabled={busy} className={btn.smallDanger} onClick={() => void decide(proposal, 'reject')} data-testid="proposal-reject">Refuse</button>
                </>
              )}
            </div>
          </div>
        )}
        <div>
          <h3 className="text-sm font-bold text-[#0b0e16]">What happened</h3>
          {!data ? <p className="mt-2 text-sm text-[#5d6474]">{error ?? 'Loading…'}</p> : <ol className="mt-2 grid gap-3 border-l-2 border-[#e9e4da] pl-4">{steps.map((item) => <li key={item.key} className="text-sm">{item.node}</li>)}</ol>}
        </div>
      </div>
    </Sheet>
  );
}

const note = 'block text-xs text-[#5d6474]';

function EntryLine({ entry, money }: { entry: Entry; money: (amount: number) => string }) {
  const title = entry.kind === 'REDUCTION'
    ? { PROPOSED: `Proposed keeping ${money(entry.amount)}`, APPROVED: `Agreed to keep ${money(entry.amount)}`, REJECTED: `Keeping ${money(entry.amount)} was refused`, WITHDRAWN: `Proposal to keep ${money(entry.amount)} taken back` }[entry.status]
    : entry.kind === 'CORRECTION' ? `${money(entry.amount)} taken off: that payment never arrived` : `${money(entry.amount)} owed back`;
  return (
    <>
      <span className="block font-semibold text-[#0b0e16]">{title}</span>
      {entry.kind === 'ADDED' && <span className={note}>{REFUND_CAUSE_LABELS[entry.cause] ?? entry.cause}</span>}
      {entry.kind === 'RELEASED' && <span className={note}>Given back after all, out of what had been kept</span>}
      {entry.reason && <span className={note}>“{entry.reason}”</span>}
      {entry.terms && <span className={note}>Terms: {entry.terms}</span>}
      <span className={note}>{entry.by ?? 'Automatic'} · {stamp(entry.createdAt)}</span>
      {entry.decidedAt && <span className={note}>Decided by {entry.decidedBy} · {stamp(entry.decidedAt)}{entry.decisionNote ? ` · “${entry.decisionNote}”` : ''}</span>}
    </>
  );
}

function SentLine({ line, money }: { line: Sent; money: (amount: number) => string }) {
  const state = { PENDING: 'waiting for a second check', VERIFIED: 'checked: returned', CANCELLED: 'refused' }[line.status] ?? line.status;
  return (
    <>
      <span className="block font-semibold text-[#0b0e16]">{money(line.amount)} sent back, {state}</span>
      <span className={note}>{line.method ? PAYMENT_RECORD_METHOD_LABELS[line.method] ?? line.method : 'Method not recorded'}{line.reference ? ` · ${line.reference}` : ''}</span>
      {line.notes && <span className={`${note} whitespace-pre-line`}>{line.notes}</span>}
      <span className={note}>Recorded by {line.by ?? 'the system'} · {stamp(line.createdAt)}</span>
      {line.verifiedAt && <span className={note}>Checked by {line.verifiedBy} · {stamp(line.verifiedAt)}</span>}
      {line.rejectedAt && <span className={note}>Refused by {line.rejectedBy} · {stamp(line.rejectedAt)} · “{line.rejectReason}”</span>}
    </>
  );
}

const stamp = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

/** Proposes keeping part of a debt. The terms are written down, and a second person decides. */
function KeepSheet({ due, onClose, onSaved }: { due: Row; onClose: () => void; onSaved: () => void }) {
  const amount = useAmount(due.currency);
  const [reason, setReason] = useState('');
  const [terms, setTerms] = useState('');
  const { busy, send, node, fields, setFields, clear } = useSend();
  const money = (minor: number) => formatMoney({ amount: minor, currency: due.currency });
  const policy = due.booking.trip.cancellationPolicy;
  const save = () => {
    amount.fail(amount.typed.ok && amount.typed.minor > due.toSend ? `Only ${money(due.toSend)} is still to be sent.` : amount.help());
    const found: Record<string, string> = {};
    if (reason.trim().length < 10) found.reason = 'Say why this is kept (at least 10 characters).';
    if (terms.trim().length < 10) found.terms = 'Write the cancellation terms that allow it (at least 10 characters).';
    setFields(found);
    const { typed } = amount;
    if (!typed.ok || typed.minor > due.toSend || Object.keys(found).length > 0) return;
    void send(async () => {
      await api.post(`/cc/refunds-due/${due.id}/reductions`, { amount: toMajor(typed.minor, due.currency), currency: due.currency, reason: reason.trim(), terms: terms.trim() });
      onSaved();
    });
  };
  return (
    <Sheet title="Keep some under the terms" onClose={onClose} footer={<button type="button" onClick={save} disabled={busy} className={sheetButton} data-testid="keep-save">{busy ? 'Sending…' : amount.typed.ok ? `Propose keeping ${money(amount.typed.minor)}` : 'Propose'}</button>}>
      <div className="grid gap-5">
        {node}
        <p className="rounded-2xl bg-[#f4efe6] p-4 text-sm text-[#0b0e16]">Still to send to {due.booking.user.name}: <strong>{money(due.toSend)}</strong>. All of it stays owed until a second person agrees with you.</p>
        {amount.field('Amount to keep', 'keep-amount')}
        <Field label="Why is it kept?" error={fields.reason}><textarea className={textarea} value={reason} onChange={(event) => { setReason(event.target.value); clear('reason'); }} maxLength={1000} data-testid="keep-reason" /></Field>
        <Field label="Which cancellation terms allow it?" hint="Copy the exact words." error={fields.terms}><textarea className={textarea} value={terms} onChange={(event) => { setTerms(event.target.value); clear('terms'); }} maxLength={2000} data-testid="keep-terms" /></Field>
        {policy ? (
          <div className="rounded-2xl p-4 text-sm ring-1 ring-[#e9e4da]"><p className="font-semibold text-[#0b0e16]">This trip’s terms today</p><p className="mt-1 whitespace-pre-line text-[#5d6474]">{policy}</p>{policy.length <= 2000 && <button type="button" onClick={() => { setTerms(policy); clear('terms'); }} className={`${btn.small} mt-2`}>Use these words</button>}</div>
        ) : <p className="text-sm text-[#5d6474]">This trip has no cancellation terms written on it.</p>}
      </div>
    </Sheet>
  );
}
