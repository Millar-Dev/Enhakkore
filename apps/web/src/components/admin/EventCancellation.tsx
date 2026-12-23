'use client';

import { useEffect, useState } from 'react';
import { formatMoney, type TicketFigures } from '@enhakkore/shared';
import { Field, Sheet, input } from '@/components/ui/canvas';
import { ApiError, api } from '@/lib/api';
import { can } from '@/lib/admin';
import { useSession } from '@/lib/session';
import { Panel, btn } from './AdminShell';
import { EventSales } from './ResourceExtras';
import { Reason, box, stamp, tickets } from './TicketSheets';
import { useCached } from './kit';
import { useSend } from './tripMoney';

interface Report {
  event: { id: string; title: string; startsAt: string; status: string; cancelledAt: string | null; reason: string | null };
  over: boolean; cancelled: boolean; state: 'NOT_CANCELLED' | 'NOT_FINISHED' | 'MONEY_OUTSTANDING' | 'FINISHED';
  remaining: { purchases: number; tickets: number; records: number; willBeOwed: Record<string, number>; ofItKept: Record<string, number> };
  totals: { received: Record<string, number>; returned: Record<string, number>; checking: Record<string, number>; owed: Record<string, number> };
  rows: { id: string; reference: string; name: string; accountDeleted: boolean; currency: string; status: string; figures: TicketFigures; guest: boolean; phone: string | null; checkedIn: number; confirmedUnpaid: boolean; closed: boolean; done: boolean }[];
}
const STATE = { NOT_CANCELLED: ['', ''], NOT_FINISHED: ['Not finished', 'bg-danger-soft text-danger'], MONEY_OUTSTANDING: ['Money outstanding', 'bg-warning/10 text-warning'], FINISHED: ['Finished', 'bg-safari-50 text-safari-700'] } as const;
const sum = (value: Record<string, number>) => Object.entries(value).filter(([, amount]) => amount > 0).map(([currency, amount]) => formatMoney({ amount, currency })).join(' + ') || 'none';

/** An event's sales, and below them its cancellation. Partners see the sales of their own events only: the server gives them no cancellation report. */
export function EventMoney({ eventId, onChanged }: { eventId: string; onChanged: () => void }) {
  const [version, setVersion] = useState(0);
  return <><EventSales key={version} eventId={eventId} /><EventCancellation eventId={eventId} onChanged={() => { setVersion((n) => n + 1); onChanged(); }} /></>;
}

/** Cancelling an event for everyone who holds a ticket, and the lasting report of what became of each one. */
function EventCancellation({ eventId, onChanged }: { eventId: string; onChanged: () => void }) {
  const { user } = useSession();
  const { data, reload } = useCached<Report>(`/cc/events/${eventId}/cancellation`);
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [filter, setFilter] = useState('all');
  const [take, setTake] = useState(25);
  if (!data) return null;
  const may = can(user, 'events.edit') && can(user, 'events.publish');
  const groups: [string, string, Report['rows']][] = [
    ['all', 'All', data.rows],
    ['open', 'Not closed yet', data.rows.filter((row) => !row.closed)],
    ['owed', 'Money still owed', data.rows.filter((row) => row.figures.owed > 0 || row.figures.checking > 0)],
    ['unpaid', 'Confirmed with no payment recorded', data.rows.filter((row) => row.confirmedUnpaid)],
    ['in', 'Already checked in', data.rows.filter((row) => row.checkedIn > 0)],
    ['guest', 'No account: tell them yourself', data.rows.filter((row) => row.guest)],
  ];
  const rows = groups.find(([key]) => key === filter)?.[2] ?? data.rows;
  return (
    <Panel title={data.cancelled ? 'This event was cancelled' : 'Cancel this event'}>
    <div className="grid gap-3 text-sm" data-testid="event-cancellation">
      {message && <p role="status" className="rounded-xl bg-sand p-3 text-ink">{message}</p>}
      {!data.cancelled ? (
        <>
          <p className="text-ink-soft">{data.over ? 'This event has already taken place, so it cannot be cancelled. Money can still be returned on each registration.' : 'Closes every ticket, tells everyone once, and puts all the money received on the Money to return list. No money is kept. A cancelled event cannot be opened again.'}</p>
          {!data.over && may && <button type="button" className={`${btn.danger} justify-self-start`} onClick={() => setAsking(true)} data-testid="event-cancel">Cancel this event</button>}
          {!data.over && !may && <p className="text-xs text-ink-muted">Needs permission to edit and to publish events.</p>}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATE[data.state][1]}`} data-testid="cancellation-state">{STATE[data.state][0]}</span>{data.event.cancelledAt && <span className="text-xs text-ink-muted">Cancelled {stamp(data.event.cancelledAt)}{data.event.reason ? ` · “${data.event.reason}”` : ''}</span>}</div>
          {data.state === 'NOT_FINISHED' && may && <button type="button" className={`${btn.danger} justify-self-start`} onClick={() => setAsking(true)} data-testid="event-cancel-finish">Finish cancelling</button>}
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{([['Received', data.totals.received], ['Returned and checked', data.totals.returned], ['Waiting for a check', data.totals.checking], ['Still owed', data.totals.owed]] as const).map(([label, value]) => <div key={label}><dt className="text-xs text-ink-muted">{label}</dt><dd className="font-bold text-ink">{sum(value)}</dd></div>)}</dl>
          <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3">{groups.filter(([key, , list]) => key === 'all' || list.length > 0).map(([key, label, list]) => <button key={key} type="button" onClick={() => { setFilter(key); setTake(25); }} className={`chip shrink-0 ${filter === key ? 'chip-active' : ''}`}>{label} ({list.length})</button>)}</div>
          <ul className="divide-y divide-line rounded-xl border border-line">
            {rows.length === 0 && <li className="p-3 text-ink-muted">Nobody had a ticket.</li>}
            {rows.slice(0, take).map((row) => {
              const money = (amount: number) => formatMoney({ amount, currency: row.currency });
              return (
                <li key={row.id} className="p-3">
                  <a href={`/admin/registrations?eventId=${eventId}&q=${row.reference}`} className="font-semibold text-ink underline-offset-2 hover:underline">{row.name} · {row.reference}</a>
                  <span className="block text-xs text-ink-muted">{row.figures.received === 0 ? 'Nothing was paid' : [`Paid ${money(row.figures.received)}`, `returned ${money(row.figures.returned)}`, row.figures.checking > 0 ? `being checked ${money(row.figures.checking)}` : '', row.figures.owed > 0 ? `still owed ${money(row.figures.owed)}` : ''].filter(Boolean).join(' · ')}</span>
                  <span className="mt-1 flex flex-wrap gap-1">{[row.closed ? '' : 'Not closed yet', row.checkedIn > 0 ? 'Already checked in' : '', row.confirmedUnpaid ? 'Confirmed with no payment recorded' : '', row.guest ? 'No account' : ''].filter(Boolean).map((label) => <span key={label} className="rounded-full bg-sand px-2 py-0.5 text-xs font-semibold text-ink-soft">{label}</span>)}{row.guest && row.phone && <a className="text-xs font-semibold text-ink underline" href={`https://wa.me/${row.phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer">WhatsApp {row.phone}</a>}</span>
                </li>
              );
            })}
          </ul>
          {rows.length > take && <button type="button" className={`${btn.secondary} justify-self-center`} onClick={() => setTake(take + 50)}>Show more ({rows.length - take})</button>}
        </>
      )}
      {asking && <CancelEventSheet report={data} onRefresh={reload} onClose={() => setAsking(false)} onDone={(text) => { setAsking(false); setMessage(text); void reload(); onChanged(); }} />}
    </div>
    </Panel>
  );
}

function CancelEventSheet({ report, onClose, onRefresh, onDone }: { report: Report; onClose: () => void; onRefresh: () => Promise<void>; onDone: (message: string) => void }) {
  const { remaining, cancelled } = report;
  const [reason, setReason] = useState('');
  /** An interrupted cancellation keeps the reason it was given. */
  const asks = !(cancelled && report.event.reason);
  const [typed, setTyped] = useState('');
  const { busy, send, node, fields, setFields, clear } = useSend();
  // Always the newest count: a saved copy may be old.
  useEffect(() => { void onRefresh(); }, [onRefresh]);
  const save = () => {
    const found: Record<string, string> = {};
    if (asks && reason.trim().length < 10) found.reason = 'Say why it is cancelled (at least 10 characters).';
    if (Number(typed) !== remaining.tickets || typed.trim() === '') found.tickets = `Type ${remaining.tickets} to confirm.`;
    setFields(found);
    if (Object.keys(found).length > 0) return;
    void send(async () => {
      const result = await api.post<Report & { failed: string[] }>(`/cc/events/${report.event.id}/cancel`, { reason: asks ? reason.trim() : undefined, tickets: remaining.tickets });
      onDone(result.failed.length > 0 ? `The event is cancelled, but these could not be closed: ${result.failed.join(', ')}. Press “Finish cancelling”.` : 'The event is cancelled and every ticket is closed.');
    }, (refused: ApiError) => { if (refused.status === 409) { setTyped(''); void onRefresh(); } });
  };
  return (
    <Sheet title={cancelled ? 'Finish cancelling' : 'Cancel this event'} onClose={onClose} footer={<button type="button" onClick={save} disabled={busy} className="h-12 w-full rounded-full bg-[#b42318] text-[0.95rem] font-semibold text-white disabled:opacity-60" data-testid="event-cancel-save">{busy ? 'Cancelling…' : cancelled ? 'Finish cancelling' : 'Cancel it for everyone'}</button>}>
      <div className="grid gap-5">
        {node}
        <div className={box} data-testid="event-cancel-effect"><p className="font-semibold">{report.event.title}</p><ul className="mt-2 grid gap-1">
          <li><strong>{tickets(remaining.tickets)}</strong> in {remaining.purchases} {remaining.purchases === 1 ? 'purchase' : 'purchases'} will no longer be valid.</li>
          <li>{sum(remaining.willBeOwed) === 'none' ? 'No more money becomes owed back.' : <><strong>{sum(remaining.willBeOwed)}</strong> becomes owed back. No money is sent by this.</>}</li>
          {sum(remaining.ofItKept) !== 'none' && <li>That includes {sum(remaining.ofItKept)} that had been kept from earlier cancellations. Nothing is kept when an event is cancelled.</li>}
          <li>Everyone with an account is told once. People without one are listed for you to tell.</li>
          <li>The event cannot be opened again. To hold it later, make a new event.</li>
        </ul></div>
        {asks && <Reason value={reason} onChange={(value) => { setReason(value); clear('reason'); }} error={fields.reason} hint="Ticket holders read this, as you write it." testId="event-cancel-reason" />}
        <Field label={`Type the number of tickets, ${remaining.tickets}, to confirm`} error={fields.tickets}><input className={input} inputMode="numeric" value={typed} onChange={(event) => { setTyped(event.target.value.replace(/\D/g, '')); clear('tickets'); }} data-testid="event-cancel-count" /></Field>
      </div>
    </Sheet>
  );
}
