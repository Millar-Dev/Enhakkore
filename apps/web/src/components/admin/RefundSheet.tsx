'use client';

import { useRef, useState } from 'react';
import {
  APPLICATION_STATUS_LABELS,
  PAYMENT_RECORD_METHODS,
  PAYMENT_RECORD_METHOD_LABELS,
  REFUND_REFERENCE_METHODS,
  formatMoney,
  moneyInputHelp,
  moneyInputValue,
  parseMoneyInput,
  refundEvidenceProblem,
  toMajor,
} from '@enhakkore/shared';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { Field, Sheet, input, pill, textarea } from '@/components/ui/canvas';
import { ApiError, api } from '@/lib/api';
import { DueFigures, type RefundDueView } from './tripMoney';

export interface RefundLine { id: string; amount: number; currency: string; method: string | null; reference: string | null; status: string; date: string }
export interface RefundBooking {
  id: string;
  reference: string;
  status: string;
  travellers: number;
  totalAmount: number;
  amountPaid: number;
  currency: string;
  updatedAt: string;
  user: { name: string };
  trip: { title: string };
  refunds: RefundLine[];
  refundDue?: RefundDueView | null;
  /** A ticket purchase in this shape: only what is owed can be sent back, and nothing else about it changes. */
  ticket?: boolean;
}

/** Where a recorded refund stands. Only the second person's check makes it "refunded". */
const LINE_STATUS: Record<string, string> = { PENDING: 'Waiting for a second check', VERIFIED: 'Checked: refunded', CANCELLED: 'Refused: not refunded' };

/** The refunds already on a booking, so nobody records one twice. */
export function RefundLines({ refunds }: { refunds: RefundLine[] }) {
  return (
    <ul className="mt-1 grid gap-1 text-xs" data-testid="refund-lines">
      {refunds.map((line) => (
        <li key={line.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-semibold">{formatMoney({ amount: line.amount, currency: line.currency })}</span>
          <span className="text-ink-muted">{new Date(line.date).toLocaleDateString('en-GB')} · {line.method ? PAYMENT_RECORD_METHOD_LABELS[line.method] ?? line.method : 'method not recorded'}{line.reference ? ` · ${line.reference}` : ''}</span>
          <span className={`rounded-full px-2 py-0.5 font-semibold ${line.status === 'VERIFIED' ? 'bg-safari-50 text-safari-700' : line.status === 'PENDING' ? 'bg-warning/10 text-warning' : 'bg-sand text-ink-muted'}`}>{LINE_STATUS[line.status] ?? line.status}</span>
        </li>
      ))}
    </ul>
  );
}

const OPEN = ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'];

/**
 * Recording a refund on a booking. It writes down money the team has already
 * sent back: it sends nothing, and the refund waits for a second person's check.
 *
 * The form sends the booking exactly as it was when the sheet opened, so if a
 * colleague recorded the same refund meanwhile the server refuses this one; the
 * sheet then shows the booking as it is now, with everything typed still there.
 */
export function RefundSheet({ booking, onClose, onSaved, refetch }: { booking: RefundBooking; onClose: () => void; onSaved: () => void; /** Reads it again after a colleague changed it. */ refetch?: () => Promise<RefundBooking> }) {
  const [seen, setSeen] = useState(booking);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [closes, setCloses] = useState<boolean | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const top = useRef<HTMLDivElement>(null);

  /** A message goes as soon as its field is changed. */
  const clear = (...names: string[]) => setErrors((now) => Object.fromEntries(Object.entries(now).filter(([name]) => !names.includes(name))));

  const { currency } = seen;
  const money = (minor: number) => formatMoney({ amount: minor, currency });
  const ticket = !!seen.ticket;
  const open = !ticket && OPEN.includes(seen.status);
  const typed = parseMoneyInput(amount, currency);
  const toSend = seen.refundDue?.toSend ?? 0;
  const most = ticket ? toSend : seen.amountPaid;
  const byReference = REFUND_REFERENCE_METHODS.includes(method);
  const seats = `${seen.travellers} ${seen.travellers === 1 ? 'seat' : 'seats'}`;

  const check = () => {
    const found: Record<string, string> = {};
    if (!typed.ok) found.amount = moneyInputHelp(typed.problem, currency);
    else if (typed.minor > most) found.amount = ticket ? `Only ${money(toSend)} is still to be sent on this ticket.` : `That is more than has been paid on this booking (${money(seen.amountPaid)}).`;
    if (!method) found.method = 'Choose how the money was sent back.';
    else {
      const evidence = refundEvidenceProblem({ method, reference, note });
      if (evidence) found[evidence.field] = evidence.message;
    }
    if (reason.trim().length < 3) found.reason = 'Say why the money was given back.';
    if (open && closes === null) found.cancel = 'Choose what happens to the booking.';
    return found;
  };

  const save = async () => {
    if (busy) return;
    const found = check();
    setErrors(found);
    setProblem(null);
    if (Object.keys(found).length > 0 || !typed.ok) return;
    setBusy(true);
    try {
      await api.post(`/cc/${ticket ? 'registrations' : 'applications'}/${seen.id}/refund`, {
        amount: toMajor(typed.minor, currency),
        currency,
        method,
        reference: byReference ? reference.trim() : undefined,
        note: byReference ? undefined : note.trim(),
        reason: reason.trim(),
        cancel: ticket ? undefined : open && closes === true,
        version: seen.updatedAt,
      });
      onSaved();
    } catch (caught) {
      if (caught instanceof ApiError) {
        const { cancel, ...fields } = caught.fields;
        setErrors({ ...fields, ...(cancel ? { cancel } : {}) });
        setProblem(Object.keys(caught.fields).length > 0 ? 'Nothing was recorded. Check the fields marked below.' : caught.message);
        // Someone changed the booking meanwhile: show it as it is now, and keep what was typed.
        if (caught.status === 409) {
          const now = await (refetch ? refetch() : api.get<RefundBooking>(`/cc/applications/${seen.id}`)).catch(() => null);
          if (now) setSeen(now);
        }
      } else {
        setProblem('The connection dropped before the answer came back, so this refund may already be recorded. Press the button again: it cannot be recorded twice.');
      }
      top.current?.scrollIntoView({ block: 'nearest' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Record a refund"
      onClose={onClose}
      footer={
        <button type="button" onClick={() => void save()} disabled={busy} className="h-12 w-full rounded-full bg-[#111521] text-[0.95rem] font-semibold text-white disabled:opacity-60" data-testid="refund-save">
          {busy ? 'Recording…' : typed.ok ? `Record refund of ${money(typed.minor)}` : 'Record refund'}
        </button>
      }
    >
      <div ref={top} className="grid gap-5">
        {problem && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm text-danger" data-testid="refund-problem">{problem}</p>}
        <div className="rounded-2xl bg-[#f4efe6] p-4 text-sm">
          <p className="font-semibold text-[#0b0e16]">{seen.user.name} · {seen.reference}</p>
          <p className="text-[#5d6474]">{seen.trip.title}</p>
          <p className="mt-2 text-[#0b0e16]">{ticket ? <>Held on this ticket: <strong>{money(seen.amountPaid)}</strong></> : <>Paid and not given back: <strong>{money(seen.amountPaid)}</strong> of {money(seen.totalAmount)}</>}</p>
          {seen.refundDue && <div className="mt-2 border-t border-[#d8d0c2] pt-2"><p className="text-xs font-bold text-[#5d6474]">Owed back</p><DueFigures due={seen.refundDue} /></div>}
          {seen.refunds.length > 0 && (
            <div className="mt-2 border-t border-[#d8d0c2] pt-2">
              <p className="text-xs font-bold text-[#5d6474]">Refunds already recorded</p>
              <RefundLines refunds={seen.refunds} />
            </div>
          )}
        </div>
        <p className="text-[0.82rem] text-[#5d6474]">Use this after you have sent the money back. It records the refund and does not send any money. Someone else on the team then checks it in Finance; until they do, it shows as waiting for a second check.</p>

        <div>
          <MoneyInput label={`Amount sent back (${currency})`} value={amount} onChange={(text) => { setAmount(text); clear('amount'); }} currency={currency} error={errors.amount} className={input} required testId="refund-amount" />
          <div className="mt-1 flex flex-wrap gap-2">
          {toSend > 0 && (ticket || toSend !== seen.amountPaid) && <button type="button" onClick={() => { setAmount(moneyInputValue(toSend, currency)); clear('amount'); }} className={pill(typed.ok && typed.minor === toSend)} data-testid="refund-owed">All that is owed: {money(toSend)}</button>}
          {!ticket && <button type="button" onClick={() => { setAmount(moneyInputValue(seen.amountPaid, currency)); clear('amount'); }} className={pill(typed.ok && typed.minor === seen.amountPaid)}>Everything paid: {money(seen.amountPaid)}</button>}
          </div>
        </div>

        <div className="grid gap-1.5">
          <p className="text-[0.85rem] font-semibold text-[#0b0e16]" id="refund-method">How was it sent back?</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="refund-method">
            {PAYMENT_RECORD_METHODS.map((value) => (
              <button key={value} type="button" role="radio" aria-checked={method === value} onClick={() => { setMethod(value); clear('method', 'reference', 'note'); }} className={pill(method === value)} data-testid={`refund-method-${value}`}>{PAYMENT_RECORD_METHOD_LABELS[value]}</button>
            ))}
          </div>
          {errors.method && <span className="text-[0.78rem] font-semibold text-[#b42318]">{errors.method}</span>}
        </div>

        {method && byReference && (
          <Field label="Transaction reference of the refund" hint="From the message or statement for the money you sent, not the original payment." error={errors.reference}>
            <input className={input} value={reference} onChange={(event) => { setReference(event.target.value); clear('reference'); }} maxLength={120} autoCapitalize="characters" autoComplete="off" spellCheck={false} data-testid="refund-reference" />
          </Field>
        )}
        {method && !byReference && (
          <Field label="How it was handed over" hint="Who gave it, where, and how the other person acknowledged it." error={errors.note}>
            <textarea className={textarea} value={note} onChange={(event) => { setNote(event.target.value); clear('note'); }} maxLength={1000} data-testid="refund-note" />
          </Field>
        )}

        <Field label="Reason for the refund" hint={open && closes ? 'The traveller sees this on their booking.' : 'Kept in the books and the audit trail.'} error={errors.reason}>
          <textarea className={textarea} value={reason} onChange={(event) => { setReason(event.target.value); clear('reason'); }} maxLength={1000} data-testid="refund-reason" />
        </Field>

        {open ? (
          <div className="grid gap-1.5">
            <p className="text-[0.85rem] font-semibold text-[#0b0e16]" id="refund-booking">What happens to the booking?</p>
            <div className="grid gap-2" role="radiogroup" aria-labelledby="refund-booking">
              {([[false, 'Keep it open', `The traveller keeps ${seats} and stays in the trip group.`], [true, 'Close it', `Gives back ${seats} and takes the traveller out of the trip group.`]] as const).map(([value, title, text]) => (
                <button key={title} type="button" role="radio" aria-checked={closes === value} onClick={() => { setCloses(value); clear('cancel'); }} data-testid={value ? 'refund-close-booking' : 'refund-keep-booking'} className={`rounded-2xl p-3.5 text-left ring-1 transition active:scale-[0.99] ${closes === value ? 'bg-[#111521] text-white ring-[#111521]' : 'bg-white ring-[#e9e4da] hover:ring-[#8d93a1]'}`}>
                  <span className="block text-[0.92rem] font-bold">{title}</span>
                  <span className={`block text-[0.8rem] ${closes === value ? 'text-white/75' : 'text-[#5d6474]'}`}>{text}</span>
                </button>
              ))}
            </div>
            {closes && typed.ok && typed.minor < seen.amountPaid && <p className="rounded-xl bg-[#f4efe6] p-3 text-[0.82rem] text-[#0b0e16]" data-testid="refund-rest">The rest of what was paid, {money(seen.amountPaid - typed.minor)}, then stays on the Money to return list until it is sent too.</p>}
            {errors.cancel && <span className="text-[0.78rem] font-semibold text-[#b42318]">{errors.cancel}</span>}
          </div>
        ) : ticket ? <p className="rounded-xl bg-[#f4efe6] p-3 text-[0.82rem] text-[#5d6474]">Recording a refund does not cancel tickets and does not change their price.</p> : (
          <p className="rounded-xl bg-[#f4efe6] p-3 text-[0.82rem] text-[#5d6474]" data-testid="refund-closed">This booking is already closed ({(APPLICATION_STATUS_LABELS[seen.status] ?? seen.status).toLowerCase()}). Recording a refund does not change its status or its seats.</p>
        )}
      </div>
    </Sheet>
  );
}
