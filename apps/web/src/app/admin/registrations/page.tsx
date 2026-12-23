'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatMoney } from '@enhakkore/shared';
import { formatDate } from '@/lib/format';
import { AdminShell, Panel, StatusPill, btn } from '@/components/admin/AdminShell';
import { TicketSheet, tickets, type TicketRow } from '@/components/admin/TicketSheets';
import { fail, useCached, useToast } from '@/components/admin/kit';
import { DueStates } from '@/components/admin/tripMoney';
import { api } from '@/lib/api';
import { useQueryParam } from '@/lib/useApi';

type Row = TicketRow & { unpaidConfirmReason: string | null; unpaidConfirmedAt: string | null; unpaidConfirmedBy: { name: string } | null };
const STATUSES = ['', 'PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED'];

/** Event registrations: the door, and every ticket purchase with its money and its history. */
export default function RegistrationsAdmin() {
  const eventId = useQueryParam('eventId');
  const initial = useQueryParam('status');
  const linked = useQueryParam('q');
  const [status, setStatus] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? linked ?? '';
  const [q, setQ] = useState<string | null>(null);
  useEffect(() => { const timer = setTimeout(() => setQ(text.trim()), 250); return () => clearTimeout(timer); }, [text]);
  const [take, setTake] = useState(50);
  const current = status ?? initial ?? '';
  const search = q ?? linked ?? '';
  const { data, error, reload } = useCached<{ items: Row[]; total: number }>(`/cc/registrations?pageSize=${take}${eventId ? `&eventId=${eventId}` : ''}${current ? `&status=${current}` : ''}${search ? `&q=${encodeURIComponent(search)}` : ''}`);
  const [checkIn, setCheckIn] = useState('');
  const [result, setResult] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [opened, setOpened] = useState<Row | null>(null);
  const toast = useToast('ticket-toast');
  const changed = useCallback((message: string) => { toast.show(message); void reload(); }, [toast, reload]);

  return (
    <AdminShell title="Event registrations" permission="events.view">
      <Panel title="Door check-in" className="mb-5">
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={async (event) => {
            event.preventDefault();
            try {
              const row = await api.post<Row>('/cc/registrations/check-in', { reference: checkIn.trim(), count: 1, eventId: eventId ?? undefined });
              setResult({ tone: 'ok', text: `✓ ${row.name} · ${row.ticket?.name ?? 'ticket'} · ${row.checkedInCount} of ${row.figures.validQuantity} in` });
              setCheckIn('');
              await reload();
            } catch (caught) {
              setResult({ tone: 'error', text: fail(caught) });
            }
          }}
        >
          <input value={checkIn} onChange={(event) => setCheckIn(event.target.value.toUpperCase())} placeholder="Reference, e.g. EVT-4K7Q2M" className="field font-mono text-lg" autoCapitalize="characters" aria-label="Ticket reference" />
          <button className={btn.gold}>Check in one person</button>
        </form>
        {result && <p role="status" className={`mt-2 text-sm font-semibold ${result.tone === 'ok' ? 'text-safari-700' : 'text-danger'}`}>{result.text}</p>}
      </Panel>
      <div className="mb-3 flex flex-wrap gap-2">
        {STATUSES.map((value) => <button key={value} type="button" className={`chip ${current === value ? 'chip-active' : ''}`} onClick={() => { setStatus(value); setTake(50); }}>{value ? value.replace('_', ' ').toLowerCase() : 'All'}</button>)}
      </div>
      <input value={text} onChange={(event) => setTyped(event.target.value)} placeholder="Search name, phone or reference" className="field mb-4" aria-label="Search registrations" />
      <Panel className="!p-0">
        {!data ? <p className="p-5 text-sm text-ink-muted">{error ?? 'Loading…'}</p> : data.items.length === 0 ? <p className="p-5 text-sm text-ink-muted">No registrations.</p> : (
          <ul className="divide-y divide-line">{data.items.map((row) => <li key={row.id}><Registration row={row} onOpen={() => setOpened(row)} /></li>)}</ul>
        )}
      </Panel>
      {data && data.total > data.items.length && <button type="button" className={`${btn.secondary} mx-auto mt-4`} onClick={() => setTake(Math.min(200, take + 50))} disabled={take >= 200}>{take >= 200 ? 'Search to find older ones' : `Show more (${data.total - data.items.length})`}</button>}
      {opened && <TicketSheet key={opened.id} row={data?.items.find((row) => row.id === opened.id) ?? opened} onClose={() => setOpened(null)} onChanged={changed} />}
      {toast.node}
    </AdminShell>
  );
}

function Registration({ row, onOpen }: { row: Row; onOpen: () => void }) {
  const money = (amount: number) => formatMoney({ amount, currency: row.currency });
  const { figures } = row;
  const count = figures.validQuantity === figures.originalQuantity || figures.validQuantity === 0 ? tickets(figures.originalQuantity) : `${figures.validQuantity} of ${tickets(figures.originalQuantity)} valid`;
  const body = (
    <>
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block font-semibold text-ink">{row.name} · {count} · {row.ticket?.name ?? 'Ticket'}</span>
          <span className="block text-xs text-ink-muted">{row.event.title} · <span className="font-mono">{row.reference}</span>{row.phone ? ` · ${row.phone}` : ''}</span>
          <span className="block text-xs text-ink-muted">{[figures.originalPrice === 0 ? 'Free' : `Received ${money(figures.received)}`, figures.toPay > 0 ? `${money(figures.toPay)} still to pay` : '', `checked in ${row.checkedInCount}`].filter(Boolean).join(' · ')}</span>
        </span>
        <StatusPill status={row.status} />
      </span>
      {(row.refundDue || row.booksDiffer) && <span className="flex flex-wrap items-center gap-1">{row.refundDue && <DueStates states={row.refundDue.states} />}{figures.owed > 0 && <span className="text-xs font-bold text-ink">{money(figures.owed)}</span>}{row.booksDiffer && <span className="rounded-full bg-warning/10 px-2.5 py-1 text-xs font-bold text-warning">Check against Finance</span>}</span>}
      {row.unpaidConfirmReason && (
        <span className="block rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs" aria-label="Confirmed without payment">
          <span className="chip chip-active mb-1 inline-block !text-[11px]">Confirmed without payment</span>
          <span className="block text-ink">“{row.unpaidConfirmReason}”</span>
          <span className="mt-1 block text-ink-muted">{row.unpaidConfirmedBy?.name ?? 'Staff'}{row.unpaidConfirmedAt ? ` · ${formatDate(row.unpaidConfirmedAt, 'long')}` : ''}</span>
        </span>
      )}
    </>
  );
  // Partners see their list; the rest is the team's.
  if (!('refundDue' in row)) return <div className="grid gap-2 p-4 text-sm">{body}</div>;
  return <button type="button" onClick={onOpen} className="grid w-full gap-2 p-4 text-left text-sm" data-testid={`ticket-${row.reference}`}>{body}</button>;
}
