'use client';

import Link from 'next/link';
import { useState } from 'react';
import { formatMoney } from '@enhakkore/shared';
import { askConfirm, askText } from '@/components/ui/AskSheet';
import { Field, Sheet, textarea } from '@/components/ui/canvas';
import { api } from '@/lib/api';
import { can } from '@/lib/admin';
import { useSession } from '@/lib/session';
import { Panel, btn } from './AdminShell';
import { OweSheet, type MoneyOn } from './TripBookingSheets';
import { fail, useCached, useToast } from './kit';
import { day, sheetButton, useSend } from './tripMoney';

type Result = 'NOTHING_OWED' | 'ALREADY_RETURNED' | 'NEEDS_INFORMATION';
interface Check { id: string; result: Result; note: string; createdAt: string; createdById: string; by: string; status: string; decidedAt: string | null; decidedBy: string | null; decisionNote: string | null; changedSince: boolean }
interface Item { kind: 'trip' | 'ticket'; id: string; reference: string; group: string; title: string; who: string; accountDeleted: boolean; status: string; currency: string; held: number; recordedAsReturned: number; date: string; version: string; link: string; guest: boolean; waiting: Check | null; history: Check[] }
interface Counts { open: number; waiting: number; groups: Record<string, number> }
interface Page<T> { items: T[]; total: number; counts: Counts }

const GROUPS: [string, string, string][] = [
  ['HELD_CLOSED', 'Closed, money still held', 'Closed, with money still held and nothing written as owed.'],
  ['EVENT_GONE', 'Event cancelled or hidden', 'A paid ticket is still valid on an event that is cancelled or hidden.'],
  ['PARTLY_REFUNDED', 'Partly refunded', 'Closed after a refund, but some money is still held.'],
  ['ACCOUNT_DELETED', 'Account deleted', 'This person deleted their account and still holds something they paid for.'],
  ['NO_PROOF', 'Refund without proof', 'Marked as refunded, with nothing that proves the money went out.'],
];
const RESULT: Record<Result, string> = { NOTHING_OWED: 'Nothing is owed', ALREADY_RETURNED: 'Already returned earlier', NEEDS_INFORMATION: 'More information is needed' };
const STATUS: Record<string, string> = { WAITING: 'Waiting for a second person', AGREED: 'Agreed', REFUSED: 'Refused', WITHDRAWN: 'Taken back', VOID: 'No longer counts: the figures changed', RECORDED: 'Noted' };

/** Older bookings and tickets that may owe money back. Looking at one changes nothing on it. */
export function FinanceReviews({ onChanged }: { onChanged: () => void }) {
  const [group, setGroup] = useState('');
  const [take, setTake] = useState(25);
  const checked = group === 'checked';
  const path = (view: string) => `/cc/finance/reviews?pageSize=${take}${view}`;
  const list = useCached<Page<Item>>(checked ? null : path(group ? `&group=${group}` : ''));
  const history = useCached<Page<Check & { kind: string; reference: string; title: string }>>(checked ? path('&view=checked') : null);
  const [opened, setOpened] = useState<Item | null>(null);
  const toast = useToast('review-toast');
  const current = checked ? history : list;
  const counts = current.data?.counts;
  const pick = (key: string) => { setGroup(key); setTake(25); };
  const changed = (message: string) => { setOpened(null); toast.show(message); void current.reload(); onChanged(); };
  return (
    <div className="grid gap-4" data-testid="finance-reviews">
      <p className="text-sm text-ink-soft">Older bookings and tickets that may owe money back. Check each one against your statements. Nothing on the record itself changes here, and “nothing is owed” or “already returned” counts only when a second person agrees.</p>
      <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3">
        {[['', 'All to check'], ...GROUPS.map(([key, label]) => [key, label]), ['checked', 'Checked']].map(([key, label]) => {
          const n = key === '' ? counts?.open : counts?.groups[key!];
          return <button key={key} type="button" onClick={() => pick(key!)} className={`chip shrink-0 ${group === key ? 'chip-active' : ''}`} data-testid={`review-group-${key || 'all'}`}>{label}{n ? ` (${n})` : ''}</button>;
        })}
      </div>
      <Panel className="!p-0">
        {!current.data ? <p className="p-5 text-sm text-ink-muted">{current.error ?? 'Loading…'}</p> : current.data.items.length === 0 ? <p className="p-5 text-sm text-ink-muted">{checked ? 'Nothing has been checked yet.' : 'Nothing to check here.'}</p> : checked ? (
          <ul className="divide-y divide-line">{history.data!.items.map((item) => <li key={item.id} className="p-4 text-sm"><p className="font-semibold text-ink">{item.reference} · {item.title}</p><CheckLine check={item} /></li>)}</ul>
        ) : (
          <ul className="divide-y divide-line">
            {list.data!.items.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => setOpened(item)} className="flex w-full flex-wrap items-start justify-between gap-2 p-4 text-left text-sm" data-testid={`review-${item.reference}`}>
                  <span className="min-w-0">
                    <span className="block font-semibold text-ink">{item.who} · {item.title}</span>
                    <span className="block text-xs text-ink-muted">{item.kind === 'ticket' ? 'Ticket' : 'Trip'} · {item.reference} · {item.status.replace(/_/g, ' ').toLowerCase()} · {day(item.date)}</span>
                    <span className="mt-1.5 flex flex-wrap gap-1"><span className="rounded-full bg-sand px-2.5 py-1 text-xs font-bold text-ink-soft">{GROUPS.find(([key]) => key === item.group)?.[1]}</span>{item.waiting && <span className="rounded-full bg-[#111521] px-2.5 py-1 text-xs font-bold text-white">Second person needed</span>}</span>
                  </span>
                  <span className="sm:text-right"><span className="block font-bold text-ink">{formatMoney({ amount: item.held, currency: item.currency })}</span><span className="block text-xs text-ink-muted">held</span></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {current.data && current.data.total > current.data.items.length && <button type="button" className={`${btn.secondary} justify-self-center`} onClick={() => setTake(take + 25)}>Show more ({current.data.total - current.data.items.length})</button>}
      {opened && <ReviewSheet item={list.data?.items.find((row) => row.id === opened.id) ?? opened} onClose={() => setOpened(null)} onChanged={changed} />}
      {toast.node}
    </div>
  );
}

function CheckLine({ check }: { check: Check }) {
  return (
    <>
      <p className="text-ink">{RESULT[check.result]}: “{check.note}”</p>
      <p className="text-xs text-ink-muted">{check.by}, {day(check.createdAt)} · {STATUS[check.status] ?? check.status}{check.decidedBy ? ` by ${check.decidedBy}` : ''}{check.decisionNote ? ` · “${check.decisionNote}”` : ''}{check.changedSince && check.status === 'AGREED' ? ' · the figures changed since' : ''}</p>
    </>
  );
}

function ReviewSheet({ item, onClose, onChanged }: { item: Item; onClose: () => void; onChanged: (message: string) => void }) {
  const { user } = useSession();
  const [result, setResult] = useState<Result | null>(null);
  const [text, setText] = useState('');
  const [owing, setOwing] = useState<MoneyOn | null>(null);
  const { busy, send, node, fields, setFields, clear } = useSend();
  const [problem, setProblem] = useState<string | null>(null);
  const money = (amount: number) => formatMoney({ amount, currency: item.currency });
  const may = can(user, 'finance.create');
  const mayOwe = may && item.held > 0 && ['CANCELLED', 'DECLINED', 'REFUNDED'].includes(item.status) && can(user, item.kind === 'trip' ? 'bookings.edit' : 'events.view');
  const { waiting } = item;

  const owe = async () => {
    try {
      const row = await api.get<{ updatedAt: string; amountPaid: number; status: string }>(`/cc/${item.kind === 'trip' ? 'applications' : 'registrations'}/${item.id}`);
      setOwing({ ticket: item.kind === 'ticket', id: item.id, reference: item.reference, status: row.status, totalAmount: 0, amountPaid: row.amountPaid, outstanding: 0, currency: item.currency, updatedAt: row.updatedAt, user: { name: item.who } });
    } catch (caught) { setProblem(fail(caught)); }
  };
  const save = () => {
    if (!result) return;
    if (text.trim().length < 10) return setFields({ note: 'Write what you found (at least 10 characters).' });
    void send(async () => {
      await api.post('/cc/finance/reviews', { kind: item.kind, id: item.id, result, note: text.trim(), version: item.version });
      onChanged(result === 'NEEDS_INFORMATION' ? 'Noted. It stays on the list.' : 'Saved. Someone else now has to agree.');
    });
  };
  const decide = async (action: 'agree' | 'refuse' | 'withdraw') => {
    if (!waiting) return;
    let note: string | undefined;
    if (action === 'refuse') { const answer = await askText('Why do you refuse it? The person who checked it reads this.'); if (!answer) return; note = answer; }
    else if (!(await askConfirm(action === 'agree' ? `Did you check it yourself? “${RESULT[waiting.result]}” takes this record off the list.` : 'Take back your check? The record stays on the list.'))) return;
    void send(async () => {
      await api.post(`/cc/finance/reviews/${waiting.id}/decision`, { action, note });
      onChanged({ agree: 'Agreed. It is off the list.', refuse: 'Refused. It is on the list again.', withdraw: 'Taken back.' }[action]);
    });
  };

  if (owing) return <OweSheet booking={owing} onClose={() => setOwing(null)} onSaved={() => onChanged('Added to Money to return.')} />;
  return (
    <Sheet title="Check this record" onClose={onClose} footer={result ? <button type="button" onClick={save} disabled={busy} className={sheetButton} data-testid="review-save">{busy ? 'Saving…' : result === 'NEEDS_INFORMATION' ? 'Save the note' : 'Send to a second person'}</button> : undefined}>
      <div className="grid gap-5" data-testid="review-detail">
        {node}
        {problem && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm text-danger">{problem}</p>}
        <div className="grid gap-1 rounded-2xl bg-[#f4efe6] p-4 text-sm text-[#0b0e16]">
          <p className="font-semibold">{item.who} · {item.reference}</p>
          <p>{item.title}</p>
          <p className="mt-1">{GROUPS.find(([key]) => key === item.group)?.[2]}</p>
          <p>Held now: <strong>{money(item.held)}</strong></p>
          {item.recordedAsReturned > 0 && <p>Refunds written in Finance: <strong>{money(item.recordedAsReturned)}</strong></p>}
          {item.accountDeleted && <p className="text-[#5d6474]">Contact details open from Money to return, once money is written as owed.</p>}
          <Link href={item.link} className="text-xs font-semibold underline">Open the {item.kind === 'trip' ? 'booking' : 'ticket'}</Link>
        </div>
        {waiting ? (
          <div className="grid gap-2 rounded-2xl border border-warning/40 bg-warning/10 p-4 text-sm" data-testid="review-waiting">
            <CheckLine check={waiting} />
            <div className="flex flex-wrap gap-2">
              {waiting.createdById === user?.id ? <button type="button" disabled={busy} className={btn.small} onClick={() => void decide('withdraw')}>Take it back</button> : can(user, 'finance.publish') && <>
                <button type="button" disabled={busy} className={btn.small} onClick={() => void decide('agree')} data-testid="review-agree">Agree</button>
                <button type="button" disabled={busy} className={btn.smallDanger} onClick={() => void decide('refuse')} data-testid="review-refuse">Refuse</button>
              </>}
            </div>
          </div>
        ) : may && (
          <div className="grid gap-2">
            <p className="text-[0.85rem] font-semibold text-[#0b0e16]" id="review-found">What did you find?</p>
            <div className="grid gap-2" role="radiogroup" aria-labelledby="review-found">
              {mayOwe && <button type="button" onClick={() => void owe()} className="rounded-2xl bg-white p-3.5 text-left ring-1 ring-[#e9e4da]" data-testid="review-owed"><span className="block text-[0.92rem] font-bold text-[#0b0e16]">Money is owed</span><span className="block text-[0.8rem] text-[#5d6474]">Put the amount on the Money to return list.</span></button>}
              {([['ALREADY_RETURNED', 'You have proof. A second person checks it.'], ['NOTHING_OWED', 'You know why. A second person checks it.'], ['NEEDS_INFORMATION', 'It stays on the list with your note.']] as const).map(([value, hint]) => (
                <button key={value} type="button" role="radio" aria-checked={result === value} onClick={() => { setResult(value); clear('note'); }} className={`rounded-2xl p-3.5 text-left ring-1 ${result === value ? 'bg-[#111521] text-white ring-[#111521]' : 'bg-white text-[#0b0e16] ring-[#e9e4da]'}`} data-testid={`review-${value}`}><span className="block text-[0.92rem] font-bold">{RESULT[value]}</span><span className={`block text-[0.8rem] ${result === value ? 'text-white/75' : 'text-[#5d6474]'}`}>{hint}</span></button>
              ))}
            </div>
            {!mayOwe && item.group === 'EVENT_GONE' && item.kind === 'ticket' && <p className="text-xs text-[#5d6474]">If money is owed, cancel the event from its page: that closes the tickets and puts the money on the Money to return list.</p>}
            {!mayOwe && item.group === 'ACCOUNT_DELETED' && <p className="text-xs text-[#5d6474]">If money is owed, cancel the {item.kind === 'trip' ? 'booking' : 'ticket'} first: what was paid then goes on the Money to return list.</p>}
          </div>
        )}
        {result && !waiting && <Field label={result === 'ALREADY_RETURNED' ? 'What proves it?' : result === 'NOTHING_OWED' ? 'Why is nothing owed?' : 'What is missing, and who are you asking?'} hint={result === 'ALREADY_RETURNED' ? 'The reference and date on the statement, or who handed over the cash.' : undefined} error={fields.note}><textarea className={textarea} value={text} onChange={(event) => { setText(event.target.value); clear('note'); }} maxLength={2000} data-testid="review-note" /></Field>}
        {item.history.some((check) => check.id !== waiting?.id) && <div><h3 className="text-sm font-bold text-[#0b0e16]">Earlier checks</h3><ul className="mt-2 grid gap-3 border-l-2 border-[#e9e4da] pl-4 text-sm">{item.history.filter((check) => check.id !== waiting?.id).map((check) => <li key={check.id}><CheckLine check={check} /></li>)}</ul></div>}
      </div>
    </Sheet>
  );
}
