'use client';

import { useCallback, useState } from 'react';
import { AGREED_HOW, AGREED_HOW_LABELS, PAYMENT_RECORD_METHOD_LABELS, REFUND_CAUSE_LABELS, TICKET_CHANGE_LABELS, TICKET_CLOSED, formatMoney, toMajor, type TicketFigures } from '@enhakkore/shared';
import { Field, Sheet, input, pill, textarea, ymd } from '@/components/ui/canvas';
import { api } from '@/lib/api';
import { can } from '@/lib/admin';
import { useSession } from '@/lib/session';
import { askUnpaidReason } from '@/lib/unpaid';
import { StatusPill, btn } from './AdminShell';
import { RefundSheet, type RefundBooking } from './RefundSheet';
import { OweSheet, TripPaymentSheet, type MoneyOn } from './TripBookingSheets';
import { fail, useCached } from './kit';
import { DueStates, sheetButton, useAmount, useSend, type RefundDueView } from './tripMoney';

/** Everything the team can see and do on one ticket purchase. The server decides what is possible; refusals are shown in its words. */

interface Change { id: string; sequence: number; kind: string; quantityBefore: number; quantityAfter: number; valueBefore: number; valueAfter: number; amountUsed: number | null; reason: string | null; agreedHow: string | null; agreedOn: string | null; agreementNote: string | null; createdAt: string; by: string | null }
interface Debt { id: string; kind: string; cause: string; amount: number; reason: string | null; status: string; createdAt: string; by: string | null; decidedAt: string | null; decidedBy: string | null }
interface Line { id: string; type: string; amount: number; currency: string; method: string | null; reference: string | null; status: string; notes: string | null; createdAt: string; by: string | null; verifiedAt: string | null; verifiedBy: string | null; rejectedAt: string | null; rejectedBy: string | null; rejectReason: string | null }
interface Choice { quantity: number; left: number; value: number; owed: number; toPay: number }
interface ReopenPlan { quantity: number; value: number; uses: number; keptBack: number; toPay: number; staysOwed: number; unrecorded: number }
type Or<T> = T | { problem: string };

export interface TicketRow {
  id: string; reference: string; status: string; quantity: number; userId: string | null; name: string; phone: string; amountPaid: number; currency: string; checkedInCount: number; updatedAt: string;
  ticket: { name: string } | null;
  event: { title: string; slug: string; startsAt: string; status: string; cancelledAt: string | null };
  figures: TicketFigures;
  accountDeleted?: boolean;
  /** Partners do not get anything below. */
  cancelReason?: string | null;
  refundDue?: RefundDueView | null;
  booksDiffer?: { booked: number; received: number } | null;
  passScanned?: boolean;
}
interface Detail extends TicketRow { changes: Change[]; debtHistory: Debt[]; money: Line[]; options: { cancelSome: Or<{ choices: Choice[] }>; priceReduction: Or<{ max: number }>; reopen: Or<ReopenPlan> | null } }

export const tickets = (n: number) => `${n} ${n === 1 ? 'ticket' : 'tickets'}`;
export const stamp = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const moneyOf = (row: TicketRow) => (amount: number) => formatMoney({ amount, currency: row.currency });
const isProblem = (value: Or<object> | null | undefined): value is { problem: string } => !!value && 'problem' in value;

/** The ticket in the shape the shared money sheets read. */
const ticketAsBooking = (row: TicketRow): MoneyOn => ({ ticket: true, id: row.id, reference: row.reference, status: row.status, totalAmount: row.figures.currentValue, amountPaid: row.amountPaid, outstanding: row.figures.toPay, currency: row.currency, updatedAt: row.updatedAt, user: { name: row.name } });
export const ticketAsRefund = (row: Detail): RefundBooking => ({ ...ticketAsBooking(row), travellers: row.figures.validQuantity, trip: { title: row.event.title }, refunds: row.money.filter((line) => line.type === 'REFUND').map((line) => ({ ...line, date: line.createdAt })), refundDue: row.refundDue });
export const readTicketRefund = async (id: string) => ticketAsRefund(await api.get<Detail>(`/cc/registrations/${id}`));

/** The seven figures, each on its own line. Money waiting for its second check is never called returned. */
export function TicketFiguresList({ row }: { row: TicketRow }) {
  const { figures } = row;
  const money = moneyOf(row);
  const lines: [string, string, boolean][] = [
    ['Bought', `${tickets(figures.originalQuantity)} for ${money(figures.originalPrice)}`, true],
    ['Valid now', figures.validQuantity === 0 ? 'No valid tickets' : `${tickets(figures.validQuantity)} worth ${money(figures.currentValue)}`, true],
    ['Received', money(figures.received), true],
    ['Returned and checked', money(figures.returned), true],
    ['Sent back, waiting for a check', money(figures.checking), figures.checking > 0],
    ['Kept under the terms', money(figures.retained), true],
    ['Still owed to the holder', money(figures.owed), true],
    ['Holder still has to pay', money(figures.toPay), true],
  ];
  return (
    <dl className="grid gap-1.5 text-sm" data-testid="ticket-figures">
      {lines.filter(([, , shown]) => shown).map(([label, value]) => <div key={label} className="flex justify-between gap-3"><dt className="text-[#5d6474]">{label}</dt><dd className="text-right font-bold text-[#0b0e16]">{value}</dd></div>)}
    </dl>
  );
}

const note = 'block text-xs text-[#5d6474]';
export const box = 'rounded-2xl bg-[#f4efe6] p-4 text-sm text-[#0b0e16]';

function ChangeStep({ item, money }: { item: Change; money: (n: number) => string }) {
  return (
    <>
      <span className="block font-semibold text-[#0b0e16]">{item.sequence}. {TICKET_CHANGE_LABELS[item.kind] ?? item.kind}</span>
      <span className={note}>{item.kind === 'PRICE_REDUCTION' ? `${money(item.valueBefore)} to ${money(item.valueAfter)}` : `${tickets(item.quantityBefore)} (${money(item.valueBefore)}) to ${tickets(item.quantityAfter)} (${money(item.valueAfter)})`}</span>
      {!!item.amountUsed && <span className={note}>{money(item.amountUsed)} of the holder’s own money used</span>}
      {item.reason && <span className={note}>“{item.reason}”</span>}
      {item.agreedHow && <span className={note}>Agreed by {(AGREED_HOW_LABELS[item.agreedHow as keyof typeof AGREED_HOW_LABELS] ?? item.agreedHow).toLowerCase()}{item.agreedOn ? ` on ${new Date(item.agreedOn).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })}` : ''}: “{item.agreementNote}”</span>}
      <span className={note}>{item.by ?? 'Automatic'} · {stamp(item.createdAt)}</span>
    </>
  );
}

function DebtStep({ item, money }: { item: Debt; money: (n: number) => string }) {
  const title = item.kind === 'REDUCTION'
    ? { PROPOSED: `Proposed keeping ${money(item.amount)}`, APPROVED: `Agreed to keep ${money(item.amount)}`, REJECTED: `Keeping ${money(item.amount)} was refused`, WITHDRAWN: `Proposal to keep ${money(item.amount)} taken back` }[item.status]
    : item.kind === 'CORRECTION' ? `${money(item.amount)} no longer owed` : `${money(item.amount)} owed back`;
  return (
    <>
      <span className="block font-semibold text-[#0b0e16]">{title}</span>
      <span className={note}>{REFUND_CAUSE_LABELS[item.cause] ?? item.cause}{item.reason ? ` · “${item.reason}”` : ''}</span>
      <span className={note}>{item.by ?? 'Automatic'} · {stamp(item.createdAt)}{item.decidedAt ? ` · decided by ${item.decidedBy}, ${stamp(item.decidedAt)}` : ''}</span>
    </>
  );
}

function MoneyStep({ item, money }: { item: Line; money: (n: number) => string }) {
  const state = item.type === 'REFUND'
    ? { PENDING: 'sent back, waiting for a second check', VERIFIED: 'sent back and checked', CANCELLED: 'refund refused' }[item.status]
    : { PENDING: 'received, waiting for a second check', VERIFIED: 'received and checked', CANCELLED: 'was not received' }[item.status];
  return (
    <>
      <span className="block font-semibold text-[#0b0e16]">{money(item.amount)} {state ?? item.status}</span>
      <span className={note}>{item.method ? PAYMENT_RECORD_METHOD_LABELS[item.method] ?? item.method : 'Method not recorded'}{item.reference ? ` · ${item.reference}` : ''}</span>
      {item.notes && <span className={`${note} whitespace-pre-line`}>{item.notes}</span>}
      <span className={note}>{item.by ?? 'Automatic'} · {stamp(item.createdAt)}{item.verifiedAt ? ` · checked by ${item.verifiedBy ?? 'the system'}` : ''}</span>
      {item.rejectedAt && <span className={note}>By {item.rejectedBy}, {stamp(item.rejectedAt)}: “{item.rejectReason}”</span>}
    </>
  );
}

type Step = 'see' | 'pay' | 'refund' | 'owe' | 'some' | 'price' | 'reopen' | 'cancel';

/** One ticket purchase in full, with what can be done next. */
export function TicketSheet({ row, onClose, onChanged }: { row: TicketRow; onClose: () => void; onChanged: (message: string) => void }) {
  const { user } = useSession();
  const { data, error, reload } = useCached<Detail>(`/cc/registrations/${row.id}`);
  const [step, setStep] = useState<Step>('see');
  const [problem, setProblem] = useState<string | null>(null);
  const now = data ?? row;
  const money = moneyOf(now);
  const back = useCallback(() => { setStep('see'); void reload(); }, [reload]);
  const saved = useCallback((message: string) => { setStep('see'); setProblem(null); void reload(); onChanged(message); }, [reload, onChanged]);

  if (data && step === 'pay') return <TripPaymentSheet booking={ticketAsBooking(data)} onClose={back} onSaved={() => saved('Payment recorded. Someone else now checks it in Finance.')} />;
  if (data && step === 'refund') return <RefundSheet booking={ticketAsRefund(data)} refetch={() => readTicketRefund(row.id)} onClose={back} onSaved={() => saved('Refund recorded. Someone else now checks it in Finance.')} />;
  if (data && step === 'owe') return <OweSheet booking={ticketAsBooking(data)} onClose={back} onSaved={() => saved('Added to Money to return.')} />;
  if (data && step === 'cancel') return <CancelSheet row={data} onClose={back} onSaved={saved} />;
  if (data && step === 'some' && !isProblem(data.options.cancelSome)) return <CancelSomeSheet row={data} choices={data.options.cancelSome.choices} onClose={back} onSaved={saved} />;
  if (data && step === 'price' && !isProblem(data.options.priceReduction)) return <PriceSheet row={data} max={data.options.priceReduction.max} onClose={back} onSaved={saved} />;
  if (data && step === 'reopen' && data.options.reopen && !isProblem(data.options.reopen)) return <ReopenSheet row={data} plan={data.options.reopen} onClose={back} onSaved={saved} />;

  const mine = !!now.userId && now.userId === user?.id;
  const closed = TICKET_CLOSED.includes(now.status);
  const cancelled = now.event.status === 'CANCELLED' || !!now.event.cancelledAt;
  const events = can(user, 'events.edit') && !mine;
  const finance = can(user, 'finance.create') && !mine;
  const { figures } = now;
  const held = closed ? figures.paying : 0;

  const confirm = async () => {
    const reason = figures.toPay > 0 ? await askUnpaidReason(`${now.name} (${now.reference})`, figures.paying > 0 ? 'has not been paid in full' : undefined) : undefined;
    if (reason === null) return;
    try { await api.post(`/cc/registrations/${row.id}/status`, { status: 'CONFIRMED', reason, version: now.updatedAt }); saved('Ticket confirmed.'); } catch (caught) { setProblem(fail(caught)); void reload(); }
  };

  const actions: { key: string; label: string; onClick: () => void; danger?: boolean }[] = [];
  if (data) {
    if (events && !closed && (figures.toPay > 0 || now.status === 'PENDING_PAYMENT')) actions.push({ key: 'pay', label: 'Record a payment', onClick: () => setStep('pay') });
    if (events && now.status === 'PENDING_PAYMENT' && (figures.toPay === 0 || can(user, 'bookings.confirm_unpaid'))) actions.push({ key: 'confirm', label: figures.toPay === 0 ? 'Confirm' : 'Confirm without full payment', onClick: () => void confirm() });
    if (finance && figures.owed > 0) actions.push({ key: 'refund', label: 'Record money sent back', onClick: () => setStep('refund') });
    if (finance && held > 0) actions.push({ key: 'owe', label: 'Add money owed back', onClick: () => setStep('owe') });
    if (events && data.options.reopen && !isProblem(data.options.reopen)) actions.push({ key: 'reopen', label: 'Open this ticket again', onClick: () => setStep('reopen') });
    if (events && !closed && !isProblem(data.options.cancelSome) && data.options.cancelSome.choices.length > 0) actions.push({ key: 'some', label: 'Cancel some tickets', onClick: () => setStep('some') });
    if (finance && !closed && !isProblem(data.options.priceReduction)) actions.push({ key: 'price', label: 'Reduce the price', onClick: () => setStep('price') });
    if (events && !closed && !(figures.toPay > 0)) actions.push({ key: 'pay', label: 'Record an extra payment', onClick: () => setStep('pay') });
    if (events && closed) actions.push({ key: 'pay', label: 'Record a late payment', onClick: () => setStep('pay') });
    if (events && !closed && !cancelled) actions.push({ key: 'cancel', label: figures.validQuantity > 1 ? 'Cancel all of it' : 'Cancel this ticket', onClick: () => setStep('cancel'), danger: true });
  }
  // One entry each, first wins: "Record a payment" and "extra payment" are the same form.
  const shown = actions.filter((action, i) => actions.findIndex((other) => other.key === action.key) === i);
  const cannot = data && !mine ? [
    events && closed && isProblem(data.options.reopen) ? ['Cannot be opened again', data.options.reopen.problem] : null,
    events && !closed && figures.validQuantity > 1 && isProblem(data.options.cancelSome) ? ['Cannot cancel only some', data.options.cancelSome.problem] : null,
    finance && !closed && figures.currentValue > 0 && isProblem(data.options.priceReduction) ? ['The price cannot be reduced', data.options.priceReduction.problem] : null,
  ].filter((item): item is string[] => !!item) : [];

  const steps = data ? [
    ...data.changes.map((item) => ({ at: item.createdAt, key: item.id, node: <ChangeStep item={item} money={money} /> })),
    ...data.debtHistory.map((item) => ({ at: item.createdAt, key: item.id, node: <DebtStep item={item} money={money} /> })),
    ...data.money.map((item) => ({ at: item.createdAt, key: item.id, node: <MoneyStep item={item} money={money} /> })),
  ].sort((a, b) => a.at.localeCompare(b.at)) : [];

  return (
    <Sheet title={now.reference} onClose={onClose}>
      <div className="grid gap-5" data-testid="ticket-detail">
        {problem && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm text-danger">{problem}</p>}
        <div className={`${box} grid gap-3`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><p className="font-semibold">{now.name}</p><p>{now.event.title} · {now.ticket?.name ?? 'Ticket'}</p>{now.phone && <p className="text-xs text-[#5d6474]">{now.phone}</p>}</div>
            <StatusPill status={now.status} />
          </div>
          <TicketFiguresList row={now} />
          {now.refundDue && <DueStates states={now.refundDue.states} />}
          <p className="text-xs text-[#5d6474]">Checked in: {now.checkedInCount}{figures.validQuantity > 0 ? ` of ${figures.validQuantity}` : ''}{now.cancelReason ? ` · Closed: “${now.cancelReason}”` : ''}</p>
        </div>
        {now.booksDiffer && <p className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm text-[#0b0e16]" data-testid="books-differ">Finance shows {money(now.booksDiffer.booked)} received, but this ticket shows {money(now.booksDiffer.received)}. This is an older record: nothing was changed. Check it before you send money.</p>}
        {now.accountDeleted && <p className={box}>This person deleted their account. What is owed to them stays owed. Finance can open the contact details from Money to return.</p>}
        {cancelled && <p className={box}>The whole event was cancelled. Its tickets are closed from the event page.</p>}
        {mine && <p className={box}>This is your own ticket, so another member of the team has to handle it.</p>}
        {held > 0 && <p className={box}>{money(held)} is still held on this closed ticket and is not on the Money to return list.</p>}
        {!data ? <p className="text-sm text-[#5d6474]">{error ?? 'Loading…'}</p> : (
          <>
            {shown.length > 0 && <div className="grid gap-2">{shown.map((action) => <button key={action.key} type="button" onClick={action.onClick} className={`flex h-12 items-center justify-between rounded-2xl px-4 text-left text-[0.92rem] font-semibold ring-1 transition active:scale-[0.99] ${action.danger ? 'text-[#b42318] ring-[#b42318]/30' : 'text-[#0b0e16] ring-[#e9e4da] hover:ring-[#8d93a1]'}`} data-testid={`ticket-${action.key}`}>{action.label}<span aria-hidden>›</span></button>)}</div>}
            {cannot.length > 0 && <ul className="grid gap-1 text-xs text-[#5d6474]">{cannot.map(([title, why]) => <li key={title}><span className="font-semibold">{title}:</span> {why}</li>)}</ul>}
            <div>
              <h3 className="text-sm font-bold text-[#0b0e16]">What happened</h3>
              {steps.length === 0 ? <p className="mt-2 text-sm text-[#5d6474]">Nothing has changed since it was bought.</p> : <ol className="mt-2 grid gap-3 border-l-2 border-[#e9e4da] pl-4" data-testid="ticket-history">{steps.map((item) => <li key={item.key} className="text-sm">{item.node}</li>)}</ol>}
            </div>
          </>
        )}
        {now.phone && <a className={`${btn.secondary} justify-self-start`} target="_blank" rel="noreferrer" href={`https://wa.me/${now.phone.replace(/\D/g, '')}`}>WhatsApp</a>}
      </div>
    </Sheet>
  );
}

type Form = { row: Detail; onClose: () => void; onSaved: (message: string) => void };
export const Reason = ({ value, onChange, error, label = 'Reason', hint, testId }: { value: string; onChange: (value: string) => void; error?: string; label?: string; hint?: string; testId: string }) => (
  <Field label={label} hint={hint} error={error}><textarea className={textarea} value={value} onChange={(event) => onChange(event.target.value)} maxLength={500} data-testid={testId} /></Field>
);

function CancelSheet({ row, onClose, onSaved }: Form) {
  const [reason, setReason] = useState('');
  const { busy, send, node, fields, setFields, clear } = useSend();
  const money = moneyOf(row);
  const { figures } = row;
  const save = () => {
    if (reason.trim().length < 5) return setFields({ reason: 'Say why it is cancelled (at least 5 characters).' });
    void send(async () => { await api.post(`/cc/registrations/${row.id}/status`, { status: 'CANCELLED', reason: reason.trim(), version: row.updatedAt }); onSaved('Ticket cancelled.'); });
  };
  return (
    <Sheet title="Cancel the whole purchase" onClose={onClose} footer={<button type="button" onClick={save} disabled={busy} className="h-12 w-full rounded-full bg-[#b42318] text-[0.95rem] font-semibold text-white disabled:opacity-60" data-testid="cancel-save">{busy ? 'Cancelling…' : `Cancel ${tickets(figures.validQuantity)}`}</button>}>
      <div className="grid gap-5">
        {node}
        <div className={box}><p className="font-semibold">{row.name} · {row.reference}</p><ul className="mt-2 grid gap-1"><li>{tickets(figures.validQuantity)} will no longer be valid.</li><li>{figures.paying > 0 ? <><strong>{money(figures.paying)}</strong> becomes owed back. No money is sent by this.</> : 'Nothing was paid for them, so nothing more is owed back.'}</li><li>The ticket holder is told.</li></ul></div>
        <Reason value={reason} onChange={(value) => { setReason(value); clear('reason'); }} error={fields.reason} hint="Kept in the audit trail. The ticket holder does not see it." testId="cancel-reason" />
      </div>
    </Sheet>
  );
}

function CancelSomeSheet({ row, choices, onClose, onSaved }: Form & { choices: Choice[] }) {
  const [picked, setPicked] = useState<number | null>(choices.length === 1 ? choices[0]!.quantity : null);
  const [reason, setReason] = useState('');
  const { busy, send, node, fields, setFields, clear } = useSend();
  const money = moneyOf(row);
  const choice = choices.find((item) => item.quantity === picked);
  const save = () => {
    const found: Record<string, string> = {};
    if (!choice) found.quantity = 'Choose how many tickets to cancel.';
    if (reason.trim().length < 5) found.reason = 'Say why these tickets are cancelled (at least 5 characters).';
    setFields(found);
    if (!choice || found.reason) return;
    void send(async () => { await api.post(`/cc/registrations/${row.id}/cancel-tickets`, { quantity: choice.quantity, value: choice.value, reason: reason.trim(), version: row.updatedAt }); onSaved(`${tickets(choice.quantity)} cancelled.`); });
  };
  return (
    <Sheet title="Cancel some tickets" onClose={onClose} footer={<button type="button" onClick={save} disabled={busy} className="h-12 w-full rounded-full bg-[#b42318] text-[0.95rem] font-semibold text-white disabled:opacity-60" data-testid="some-save">{busy ? 'Cancelling…' : choice ? `Cancel ${tickets(choice.quantity)}` : 'Cancel tickets'}</button>}>
      <div className="grid gap-5">
        {node}
        <div className="grid gap-1.5">
          <p className="text-[0.85rem] font-semibold text-[#0b0e16]" id="some-how-many">How many of {tickets(row.figures.validQuantity)}?</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="some-how-many">{choices.map((item) => <button key={item.quantity} type="button" role="radio" aria-checked={picked === item.quantity} onClick={() => { setPicked(item.quantity); clear('quantity'); }} className={pill(picked === item.quantity)} data-testid={`some-${item.quantity}`}>{item.quantity}</button>)}</div>
          {fields.quantity && <span className="text-[0.78rem] font-semibold text-[#b42318]">{fields.quantity}</span>}
        </div>
        {choice && <div className={box} data-testid="some-effect"><ul className="grid gap-1"><li>{tickets(choice.left)} stay valid, worth <strong>{money(choice.value)}</strong> instead of {money(row.figures.currentValue)}.</li><li>{choice.owed > 0 ? <><strong>{money(choice.owed)}</strong> becomes owed back. No money is sent by this.</> : 'Nothing becomes owed back.'}</li>{choice.toPay > 0 && <li>The holder still has to pay {money(choice.toPay)}.</li>}<li>What was bought first ({tickets(row.figures.originalQuantity)}, {money(row.figures.originalPrice)}) stays on record.</li></ul></div>}
        <Reason value={reason} onChange={(value) => { setReason(value); clear('reason'); }} error={fields.reason} hint="Kept in the audit trail." testId="some-reason" />
      </div>
    </Sheet>
  );
}

function PriceSheet({ row, max, onClose, onSaved }: Form & { max: number }) {
  const amount = useAmount(row.currency);
  const [reason, setReason] = useState('');
  const { busy, send, node, fields, setFields, clear } = useSend();
  const money = moneyOf(row);
  const { typed } = amount;
  const save = () => {
    const over = typed.ok && typed.minor > max;
    amount.fail(over ? `It can go down by ${money(max)} at most.` : amount.help());
    const found: Record<string, string> = reason.trim().length < 5 ? { reason: 'Say why the price is reduced (at least 5 characters).' } : {};
    setFields(found);
    if (!typed.ok || over || found.reason) return;
    void send(async () => { await api.post(`/cc/registrations/${row.id}/price-reduction`, { amount: toMajor(typed.minor, row.currency), currency: row.currency, reason: reason.trim(), version: row.updatedAt }); onSaved(`Price reduced. ${money(typed.minor)} is now owed back.`); });
  };
  return (
    <Sheet title="Reduce the price" onClose={onClose} footer={<button type="button" onClick={save} disabled={busy} className={sheetButton} data-testid="price-save">{busy ? 'Saving…' : typed.ok ? `Reduce by ${money(typed.minor)}` : 'Reduce the price'}</button>}>
      <div className="grid gap-5">
        {node}
        <p className={box}>All {tickets(row.figures.validQuantity)} stay valid. The price now is <strong>{money(row.figures.currentValue)}</strong>{typed.ok && typed.minor <= max ? <>; it becomes <strong>{money(row.figures.currentValue - typed.minor)}</strong>, and {money(typed.minor)} becomes owed back</> : null}. No money is sent by this, and the original price stays on record.</p>
        {amount.field('Reduce the price by', 'price-amount')}
        <Reason value={reason} onChange={(value) => { setReason(value); clear('reason'); }} error={fields.reason} hint="Kept in the audit trail." testId="price-reason" />
      </div>
    </Sheet>
  );
}

function ReopenSheet({ row, plan, onClose, onSaved }: Form & { plan: ReopenPlan }) {
  const [reason, setReason] = useState('');
  const [how, setHow] = useState('');
  const [on, setOn] = useState(ymd(new Date()));
  const [agreement, setAgreement] = useState('');
  const { busy, send, node, fields, setFields, clear } = useSend();
  const money = moneyOf(row);
  const uses = plan.uses + plan.keptBack;
  // The amount is part of what staff confirm: say so if it changed while the form was open.
  const [seen] = useState(uses);
  const save = () => {
    const found: Record<string, string> = {};
    if (reason.trim().length < 5) found.reason = 'Say why the ticket is opened again (at least 5 characters).';
    if (!how) found.agreedHow = 'Choose how the ticket holder agreed.';
    if (!on) found.agreedOn = 'Choose the day the ticket holder agreed.';
    if (agreement.trim().length < 5) found.agreementNote = 'Write what the ticket holder agreed to (at least 5 characters).';
    setFields(found);
    if (Object.keys(found).length > 0) return;
    void send(async () => { await api.post(`/cc/registrations/${row.id}/reopen`, { reason: reason.trim(), agreedHow: how, agreedOn: on, agreementNote: agreement.trim(), uses, version: row.updatedAt }); onSaved(plan.toPay > 0 ? `Opened again. ${money(plan.toPay)} still has to be paid.` : 'Opened again. The ticket is valid.'); });
  };
  return (
    <Sheet title="Open this ticket again" onClose={onClose} footer={<button type="button" onClick={save} disabled={busy} className={sheetButton} data-testid="reopen-save">{busy ? 'Opening…' : uses > 0 ? `Open it, using ${money(uses)}` : 'Open it again'}</button>}>
      <div className="grid gap-5">
        {node}
        {seen !== uses && <p className="rounded-xl bg-warning/10 p-3 text-sm text-[#0b0e16]">The amounts changed. Read them again with the ticket holder.</p>}
        <div className={box} data-testid="reopen-plan"><ul className="grid gap-1">
          <li>{tickets(plan.quantity)}, worth {money(plan.value)}, as they stood just before it was closed.</li>
          <li>{uses > 0 ? <><strong>{money(uses)}</strong> of the holder’s own money pays for {plan.quantity === 1 ? 'it' : 'them'}.</> : 'No money owed back is used.'}{plan.keptBack > 0 ? ` ${money(plan.keptBack)} of that had been kept for this cancellation.` : ''}</li>
          {plan.toPay > 0 && <li>The holder still has to pay <strong>{money(plan.toPay)}</strong>.</li>}
          {plan.staysOwed > 0 && <li>{money(plan.staysOwed)} stays owed back.</li>}
          <li>Money that was already sent back is never used again.</li>
        </ul></div>
        <div className="grid gap-1.5">
          <p className="text-[0.85rem] font-semibold text-[#0b0e16]" id="agreed-how">How did the ticket holder agree?</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="agreed-how">{AGREED_HOW.map((value) => <button key={value} type="button" role="radio" aria-checked={how === value} onClick={() => { setHow(value); clear('agreedHow'); }} className={pill(how === value)} data-testid={`agreed-${value}`}>{AGREED_HOW_LABELS[value]}</button>)}</div>
          {fields.agreedHow && <span className="text-[0.78rem] font-semibold text-[#b42318]">{fields.agreedHow}</span>}
        </div>
        <Field label="When?" error={fields.agreedOn}><input type="date" className={input} value={on} max={ymd(new Date())} onChange={(event) => { setOn(event.target.value); clear('agreedOn'); }} data-testid="agreed-on" /></Field>
        <Reason label="What did they agree to?" value={agreement} onChange={(value) => { setAgreement(value); clear('agreementNote'); }} error={fields.agreementNote} hint="For example, what they wrote or said, and to whom." testId="agreed-note" />
        <Reason label="Why is it opened again?" value={reason} onChange={(value) => { setReason(value); clear('reason'); }} error={fields.reason} testId="reopen-reason" />
      </div>
    </Sheet>
  );
}
