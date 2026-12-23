'use client';

import { useState } from 'react';
import { REFUND_REFERENCE_METHODS, formatMoney, toMajor } from '@enhakkore/shared';
import { Field, Sheet, Toggle, input, pill, textarea, ymd } from '@/components/ui/canvas';
import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { PaymentMethodFields, evidenceOf } from './PaymentMethodFields';
import { sums } from './ResourceExtras';
import { day, sheetButton, useAmount, useSend } from './tripMoney';

const CLOSED = ['CANCELLED', 'DECLINED', 'REFUNDED'];

interface Booking {
  id: string;
  reference: string;
  status: string;
  totalAmount: number;
  /** The trip's own price, before anything added: what one place costs comes from it. */
  tripAmount: number;
  amountPaid: number;
  /** What is still due, from the API. */
  outstanding: number;
  travellers: number;
  currency: string;
  updatedAt: string;
  user: { name: string };
}

/** What a payment or a debt is recorded on: a trip booking, or a ticket purchase in the same shape (see ticketAsBooking). */
export type MoneyOn = Pick<Booking, 'id' | 'reference' | 'status' | 'totalAmount' | 'amountPaid' | 'outstanding' | 'currency' | 'updatedAt' | 'user'> & { ticket?: boolean };
const pathOf = (on: MoneyOn) => `/cc/${on.ticket ? 'registrations' : 'applications'}/${on.id}`;

/**
 * Money that arrived for a trip booking or a ticket. More than is due (or anything on a
 * closed one) can be recorded as it really was, once staff confirm it; the
 * extra is then owed back.
 */
export function TripPaymentSheet({ booking, onClose, onSaved }: { booking: MoneyOn; onClose: () => void; onSaved: () => void }) {
  const { currency } = booking;
  const thing = booking.ticket ? 'ticket' : 'booking';
  const money = (minor: number) => formatMoney({ amount: minor, currency });
  const closed = CLOSED.includes(booking.status);
  const due = closed ? 0 : Math.max(0, booking.outstanding);
  const amount = useAmount(currency);
  const [method, setMethod] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(ymd(new Date()));
  const [confirmed, setConfirmed] = useState(false);
  const { busy, send, node, fields, setFields, clear } = useSend();
  const byReference = REFUND_REFERENCE_METHODS.includes(method);
  const excess = amount.typed.ok ? Math.max(0, amount.typed.minor - due) : 0;

  const save = () => {
    const found = evidenceOf({ method, reference, note });
    if (excess > 0 && !confirmed) found.confirm = 'Confirm that this amount really arrived.';
    setFields(found);
    amount.fail(amount.help());
    const { typed } = amount;
    if (!typed.ok || Object.keys(found).length > 0) return;
    void send(async () => {
      await api.post(`${pathOf(booking)}/payments`, {
        amount: toMajor(typed.minor, currency),
        currency,
        method,
        reference: byReference ? reference.trim() : undefined,
        note: note.trim() || undefined,
        date: date || undefined,
        confirmOwedBack: excess > 0,
        version: booking.ticket ? booking.updatedAt : undefined,
      });
      onSaved();
    });
  };

  return (
    <Sheet title="Record a payment" onClose={onClose} footer={<button type="button" onClick={save} disabled={busy} className={sheetButton} data-testid="payment-save">{busy ? 'Recording…' : amount.typed.ok ? `Record ${money(amount.typed.minor)}` : 'Record payment'}</button>}>
      <div className="grid gap-5">
        {node}
        <div className="rounded-2xl bg-[#f4efe6] p-4 text-sm text-[#0b0e16]">
          <p className="font-semibold">{booking.user.name} · {booking.reference}</p>
          <p className="mt-1">{closed ? `This ${thing} is closed, so nothing is due on it.` : <>Still due: <strong>{money(due)}</strong> of {money(booking.totalAmount)}</>}</p>
        </div>
        <p className="text-[0.82rem] text-[#5d6474]">Record this only after you have seen the money arrive. Someone else on the team then checks it in Finance.</p>
        <div>
          {amount.field('Amount that arrived', 'payment-amount')}
          {due > 0 && <button type="button" onClick={() => amount.set(due)} className={`${pill(amount.typed.ok && amount.typed.minor === due)} mt-1`}>All that is due: {money(due)}</button>}
        </div>
        {excess > 0 && (
          <div className="rounded-2xl border border-warning/40 bg-warning/10 p-4" data-testid="payment-excess">
            <p className="text-sm font-semibold text-[#0b0e16]">{money(excess)} {closed ? `came in after this ${thing} closed` : 'more than is due'}. It is recorded as owed back to the {booking.ticket ? 'ticket holder' : 'traveller'}.</p>
            <Toggle on={confirmed} onChange={(on) => { setConfirmed(on); clear('confirm'); }} label="This amount really arrived" />
            {fields.confirm && <span className="text-[0.78rem] font-semibold text-[#b42318]">{fields.confirm}</span>}
          </div>
        )}
        <PaymentMethodFields method={method} reference={reference} note={note} errors={fields} onMethod={setMethod} onReference={setReference} onNote={setNote} onTouched={clear} testId="payment" />
        <Field label="Date received"><input type="date" className={input} value={date} max={ymd(new Date())} onChange={(event) => setDate(event.target.value)} /></Field>
      </div>
    </Sheet>
  );
}

/** Takes one person off a booking: the price and one place go down, and what is then paid too much is owed back. */
export function RemoveTravellerSheet({ booking, traveller, onClose, onSaved }: { booking: Booking; traveller: { id: string; fullName: string }; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState('');
  const { busy, send, node, fields, setFields, clear } = useSend();
  const money = (minor: number) => formatMoney({ amount: minor, currency: booking.currency });
  const total = booking.totalAmount - Math.round(booking.tripAmount / booking.travellers);
  const save = () => {
    if (reason.trim().length < 3) return setFields({ reason: 'Say why this traveller is removed.' });
    void send(async () => {
      await api.post(`/cc/applications/${booking.id}/travellers/${traveller.id}/remove`, { reason: reason.trim(), version: booking.updatedAt });
      onSaved();
    });
  };
  return (
    <Sheet title="Remove a traveller" onClose={onClose} footer={<button type="button" onClick={save} disabled={busy} className={sheetButton} data-testid="remove-save">{busy ? 'Removing…' : `Remove ${traveller.fullName}`}</button>}>
      <div className="grid gap-5">
        {node}
        <div className="rounded-2xl bg-[#f4efe6] p-4 text-sm text-[#0b0e16]">
          <p className="font-semibold">{traveller.fullName} · {booking.reference}</p>
          <ul className="mt-2 grid gap-1">
            <li>The price goes from {money(booking.totalAmount)} to <strong>{money(total)}</strong>.</li>
            <li>One place is given back to the departure.</li>
            <li>{booking.amountPaid > total ? <>What is paid above the new price, up to <strong>{money(booking.amountPaid - total)}</strong>, is owed back to the traveller.</> : 'Nothing is owed back: what is paid does not go above the new price.'}</li>
          </ul>
        </div>
        <Field label="Reason" hint="Kept in the audit trail. The person who booked is told who was removed and the new total, not this reason." error={fields.reason}><textarea className={textarea} value={reason} onChange={(event) => { setReason(event.target.value); clear('reason'); }} maxLength={500} data-testid="remove-reason" /></Field>
      </div>
    </Sheet>
  );
}

/** For a booking or ticket that is over (an older one, or something that went wrong on the trip): money is owed back on it. */
export function OweSheet({ booking, onClose, onSaved }: { booking: MoneyOn; onClose: () => void; onSaved: () => void }) {
  const amount = useAmount(booking.currency);
  const [reason, setReason] = useState('');
  const { busy, send, node, fields, setFields, clear } = useSend();
  const money = (minor: number) => formatMoney({ amount: minor, currency: booking.currency });
  const save = () => {
    amount.fail(amount.help());
    const found: Record<string, string> = reason.trim().length < 10 ? { reason: 'Say why this is owed (at least 10 characters).' } : {};
    setFields(found);
    const { typed } = amount;
    if (!typed.ok || found.reason) return;
    void send(async () => {
      await api.post(`${pathOf(booking)}/owe`, { amount: toMajor(typed.minor, booking.currency), currency: booking.currency, reason: reason.trim(), version: booking.updatedAt });
      onSaved();
    });
  };
  return (
    <Sheet title="Money owed back" onClose={onClose} footer={<button type="button" onClick={save} disabled={busy} className={sheetButton} data-testid="owe-save">{busy ? 'Saving…' : amount.typed.ok ? `Add ${money(amount.typed.minor)} as owed` : 'Add as owed'}</button>}>
      <div className="grid gap-5">
        {node}
        <div className="rounded-2xl bg-[#f4efe6] p-4 text-sm text-[#0b0e16]"><p className="font-semibold">{booking.user.name} · {booking.reference}</p><p className="mt-1">Held on this {booking.ticket ? 'ticket' : 'booking'}: <strong>{money(booking.amountPaid)}</strong></p></div>
        <p className="text-[0.82rem] text-[#5d6474]">This puts the amount on the Money to return list. It sends nothing, and it can be taken off again only by sending the money or with a second person’s agreement.</p>
        {amount.field('Amount owed back', 'owe-amount')}
        <Field label="Why is it owed?" error={fields.reason}><textarea className={textarea} value={reason} onChange={(event) => { setReason(event.target.value); clear('reason'); }} maxLength={1000} data-testid="owe-reason" /></Field>
      </div>
    </Sheet>
  );
}

interface Preview { departure: { id: string; startDate: string; status: string; trip: string }; over: boolean; summary: { bookings: number; people: number; confirmed: number; withMoney: number; owedBack: Record<string, number> } }

/** Cancels a departure for everyone on it, after showing exactly what that does. */
export function CancelDepartureSheet({ departureId, onClose, onDone }: { departureId: string; onClose: () => void; onDone: (message: string) => void }) {
  const { data, error, reload } = useApi<Preview>(`/cc/departures/${departureId}/cancellation`);
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const { busy, send, node, fields, setFields, clear } = useSend();
  const summary = data?.summary;
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const save = () => {
    if (!data) return;
    const found: Record<string, string> = {};
    if (reason.trim().length < 10) found.reason = 'Say why it is cancelled (at least 10 characters). The travellers will read it.';
    if (!confirmed) found.confirm = 'Confirm that this departure is cancelled for everyone.';
    setFields(found);
    if (Object.keys(found).length > 0) return;
    void send(async () => {
      const result = await api.post<{ cancelled: number; owedBack: Record<string, number>; failed: string[] }>(`/cc/departures/${departureId}/cancel`, { reason: reason.trim(), confirm: true, bookings: data.summary.bookings });
      const owed = Object.keys(result.owedBack).length > 0 ? ` ${sums(result.owedBack)} is now owed back.` : '';
      onDone(result.failed.length > 0
        ? `Cancelled ${plural(result.cancelled, 'booking')}.${owed} These could not be closed: ${result.failed.join(', ')}. Cancel the departure again to finish them.`
        : `Departure cancelled. ${plural(result.cancelled, 'booking')} closed.${owed}`);
    }, (refused) => {
      if (refused.status !== 409) return;
      setConfirmed(false);
      void reload();
    });
  };
  return (
    <Sheet title="Cancel this departure" onClose={onClose} footer={<button type="button" onClick={save} disabled={busy || !data || data.over} className="h-12 w-full rounded-full bg-[#b42318] text-[0.95rem] font-semibold text-white disabled:opacity-60" data-testid="departure-cancel-save">{busy ? 'Cancelling…' : 'Cancel this departure'}</button>}>
      <div className="grid gap-5">
        {node}
        {!data || !summary ? <p className="text-sm text-[#5d6474]">{error ?? 'Checking who is on it…'}</p> : data.over ? <p className="rounded-xl bg-[#f4efe6] p-3 text-sm text-[#0b0e16]">This departure has already taken place, so it cannot be cancelled. Money can still be given back on each booking.</p> : (
          <>
            <div className="rounded-2xl bg-[#f4efe6] p-4 text-sm text-[#0b0e16]" data-testid="departure-cancel-summary">
              <p className="font-semibold">{data.departure.trip} · {day(data.departure.startDate)}</p>
              <ul className="mt-2 grid gap-1">
                <li>{summary.bookings === 0 ? 'There are no open bookings on it.' : <><strong>{plural(summary.bookings, 'open booking')}</strong> for {summary.people} {summary.people === 1 ? 'person' : 'people'} will be closed.</>}</li>
                {summary.withMoney > 0 && <li><strong>{sums(summary.owedBack)}</strong> paid on {plural(summary.withMoney, 'booking')} becomes owed back. No money is sent by this.</li>}
                <li>Nobody can join this departure any more.</li>
                {summary.bookings > 0 && <li>Everyone who booked is told, with your reason.</li>}
              </ul>
            </div>
            <Field label="Reason" hint="The travellers read this." error={fields.reason}><textarea className={textarea} value={reason} onChange={(event) => { setReason(event.target.value); clear('reason'); }} maxLength={500} data-testid="departure-cancel-reason" /></Field>
            <div>
              <Toggle on={confirmed} onChange={(on) => { setConfirmed(on); clear('confirm'); }} label="Cancel it for everyone" hint="This cannot be undone here." />
              {fields.confirm && <span className="text-[0.78rem] font-semibold text-[#b42318]">{fields.confirm}</span>}
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
