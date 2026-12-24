'use client';

import { askText } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { useState } from 'react';
import { APPLICATION_STATUS_LABELS, formatMoney, moneyInputHelp, moneyInputValue, parseMoneyInput } from '@enhakkore/shared';
import { AdminShell, Panel } from '@/components/admin/AdminShell';
import { PaymentMethodFields, evidenceOf } from '@/components/admin/PaymentMethodFields';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { Sheet, Toggle, input } from '@/components/ui/canvas';
import { ApiError, api } from '@/lib/api';
import { can } from '@/lib/admin';
import { useSession } from '@/lib/session';
import { useApi, useQueryParam } from '@/lib/useApi';

/** What staff saw arrive: minor units, and the evidence for it. */
interface Arrived { amount: number; method: string; transactionRef?: string; note?: string; confirmOwedBack: boolean }

interface Row {
  id: string;
  reference: string;
  /** Minor units of `currency`. */
  amount: number;
  currency: string;
  methodName: string;
  payerPhone: string | null;
  /** Their receipt opens only with a reason, which goes in the audit trail. */
  accountDeleted: boolean;
  transactionRef: string | null;
  /** Another receipt or a recorded payment quoting the same transaction (P-1). */
  duplicateOf:
    | { kind: 'receipt'; id: string; reference: string; status: string; bookingReference: string }
    | { kind: 'payment'; id: string; bookingReference: string; receiptReference: string | null }
    | null;
  hasFile: boolean;
  status: string;
  reviewNote: string | null;
  createdAt: string;
  booking: {
    id: string;
    reference: string;
    status: string;
    shownStatus?: string;
    paymentStatus: string;
    travellers: number;
    trip: string;
    startDate: string;
    customer: { name: string; username: string | null; phone: string | null; email: string };
    summary: { total: number; deposit: number | null; paid: number; outstanding: number; currency: string };
  };
}

const FILTERS = [
  ['', 'All'],
  ['SUBMITTED', 'Receipt submitted'],
  ['UNDER_VERIFICATION', 'Under verification'],
  ['APPROVED', 'Approved'],
  ['REJECTED', 'Rejected'],
] as const;

/**
 * Trip payment receipts uploaded by travellers. A receipt is evidence, not
 * proof: check the money arrived in the account (M-Pesa statement, bank),
 * then approve. Every decision is recorded in the audit log.
 */
export default function PaymentsPage() {
  const { user } = useSession();
  // Checking receipts is a booking change; read-only roles (e.g. Customer Support) see them without the buttons.
  const decide = can(user, 'bookings.edit');
  const [status, setStatus] = useState('SUBMITTED');
  // One receipt on its own (e.g. opened from a "Duplicate reference" badge).
  const linked = useQueryParam('receipt');
  const [focus, setFocus] = useState<string | null | undefined>(undefined);
  const only = focus === undefined ? linked : focus;
  const { data, reload } = useApi<{ items: Row[]; counts: Record<string, number> }>(
    only ? `/cc/receipts?pageSize=100&reference=${encodeURIComponent(only)}` : `/cc/receipts?pageSize=100${status ? `&status=${status}` : ''}`,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [approving, setApproving] = useState<Row | null>(null);

  /** `arrived`: what reached the account and what proves it, when approving. Returns why it was refused, if it was. */
  async function act(row: Row, action: 'verify' | 'approve' | 'reject', arrived?: Arrived): Promise<string | void> {
    let body: Record<string, unknown> = { action };
    if (action === 'approve') body = { ...body, ...arrived, currency: row.currency };
    if (action === 'reject') {
      const note = (await askText('Reason (the traveller sees this):'));
      if (!note) return;
      body = { ...body, note };
    }
    try {
      const saved = await api.post<{ unfinished?: string[] }>(`/cc/receipts/${row.id}/decision`, body);
      // The decision is saved; the server names any follow-up step that did not finish.
      const unfinished = saved?.unfinished ?? [];
      const parts = [`${row.reference}: ${action === 'approve' ? 'approved and recorded' : action === 'reject' ? 'rejected' : 'marked under verification'}.`];
      if (unfinished.includes('confirm_place')) parts.push('The payment is saved, but the place was not confirmed automatically: confirm it under Applications.');
      if (unfinished.includes('check_place')) parts.push('The payment is saved. Check the application under Applications and confirm the place if the deposit is covered.');
      if (unfinished.includes('booking_closed')) parts.push('The payment is saved, but the booking was closed while this was being saved: check it under Applications.');
      if (action !== 'verify') parts.push(unfinished.includes('notify_traveller') ? 'The traveller could not be notified: please tell them directly.' : 'The traveller has been notified.');
      setMessage(parts.join(' '));
      await reload();
    } catch (caught) {
      const refused = caught instanceof ApiError ? Object.values(caught.fields)[0] ?? caught.message : 'That did not work. Check your connection.';
      if (action === 'approve') return refused;
      setMessage(refused);
    }
  }

  async function open(row: Row) {
    const reason = row.accountDeleted ? await askText('This person deleted their account. Why do you need to open their receipt? Your name and this reason go in the audit trail.') : null;
    if (row.accountDeleted && !reason) return;
    try {
      const path = `/cc/receipts/${row.id}/file`;
      const result = reason ? await api.post<{ url: string }>(path, { reason }) : await api.get<{ url: string }>(path);
      window.open(result.url, '_blank', 'noopener');
    } catch (caught) {
      setMessage(caught instanceof ApiError ? caught.message : 'Could not open the file.');
    }
  }

  return (
    <AdminShell title="Payments & receipts" permission="bookings.view">
      <div className="mb-4 flex flex-wrap gap-2">
        {only && (
          <button type="button" onClick={() => setFocus(null)} className="chip chip-active">
            Receipt {only} · show all ✕
          </button>
        )}
        {FILTERS.map(([value, label]) => (
          <button key={value} type="button" onClick={() => { setFocus(null); setStatus(value); }} className={`chip ${!only && status === value ? 'chip-active' : ''}`}>
            {label}{value && data?.counts[value] ? ` (${data.counts[value]})` : ''}
          </button>
        ))}
      </div>
      {message && <p role="status" className="mb-4 rounded-xl bg-sand p-3 text-sm text-ink-soft">{message}</p>}
      <Panel className="!p-0">
        {!data ? <p className="p-5 text-sm text-ink-muted">Loading…</p> : data.items.length === 0 ? <p className="p-5 text-sm text-ink-muted">Nothing here.</p> : (
          <ul className="divide-y divide-line">
            {data.items.map((row) => (
              <li key={row.id} className="grid gap-2 p-4 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-ink">{formatMoney({ amount: row.amount, currency: row.currency })} · {row.methodName}</p>
                    <p className="text-xs text-ink-muted">{row.reference} · {new Date(row.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}{row.transactionRef ? ` · transaction ${row.transactionRef}` : ''}{row.payerPhone ? ` · from ${row.payerPhone}` : ''}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {row.duplicateOf && (
                      <span className="rounded-full bg-danger px-2.5 py-1 text-xs font-bold text-white" title="Another receipt or payment quotes the same transaction reference">
                        Duplicate reference
                      </span>
                    )}
                    <span className="rounded-full bg-sand px-2.5 py-1 text-xs font-bold text-acacia-700">{row.status.replace('_', ' ').toLowerCase()}</span>
                  </div>
                </div>
                {row.duplicateOf && (
                  <div className="rounded-xl border border-danger bg-danger-soft p-3 text-xs text-danger">
                    <p className="font-semibold">The same transaction reference is {row.duplicateOf.kind === 'payment' ? 'already recorded as a payment' : 'on another receipt'}.</p>
                    <p className="mt-1">
                      {row.duplicateOf.kind === 'payment' ? (
                        <Link href={`/admin/applications?q=${encodeURIComponent(row.duplicateOf.bookingReference)}`} className="font-semibold underline">
                          Payment on {row.duplicateOf.bookingReference}{row.duplicateOf.receiptReference ? ` (receipt ${row.duplicateOf.receiptReference})` : ''} →
                        </Link>
                      ) : (
                        <button type="button" onClick={() => setFocus((row.duplicateOf as { reference: string }).reference)} className="font-semibold underline">
                          Receipt {row.duplicateOf.reference} on {row.duplicateOf.bookingReference} ({row.duplicateOf.status.replace('_', ' ').toLowerCase()}) →
                        </button>
                      )}
                    </p>
                    <p className="mt-1 text-danger/80">One bank or M-Pesa transaction counts once. Check the statement; a second approval with this reference is refused.</p>
                  </div>
                )}
                <p className="text-xs text-ink-soft">
                  <Link href="/admin/applications" className="font-semibold text-acacia-700 underline">{row.booking.reference}</Link> · {row.booking.trip} · {row.booking.customer.name}{row.booking.customer.username ? ` (@${row.booking.customer.username})` : ''} · {row.booking.travellers} traveller{row.booking.travellers === 1 ? '' : 's'}
                </p>
                <p className="text-xs text-ink-muted">
                  Price {formatMoney({ amount: row.booking.summary.total, currency: row.booking.summary.currency })}
                  {row.booking.summary.deposit !== null ? ` · deposit ${formatMoney({ amount: row.booking.summary.deposit, currency: row.booking.summary.currency })}` : ''} · verified {formatMoney({ amount: row.booking.summary.paid, currency: row.booking.summary.currency })} · outstanding {formatMoney({ amount: row.booking.summary.outstanding, currency: row.booking.summary.currency })}
                </p>
                {row.reviewNote && <p className="text-xs text-ink-soft">Note: {row.reviewNote}</p>}
                <div className="flex flex-wrap gap-2">
                  {row.hasFile && <button type="button" onClick={() => open(row)} className="h-10 rounded-full border border-line-strong px-4 text-xs font-semibold">Open receipt</button>}
                  {decide && row.status === 'SUBMITTED' && <button type="button" onClick={() => act(row, 'verify')} className="h-10 rounded-full border border-line-strong px-4 text-xs font-semibold">Start verifying</button>}
                  {decide && ['SUBMITTED', 'UNDER_VERIFICATION'].includes(row.status) && (
                    <>
                      <button type="button" onClick={() => setApproving(row)} className="h-10 rounded-full bg-acacia-600 px-4 text-xs font-bold text-white">Approve payment</button>
                      <button type="button" onClick={() => act(row, 'reject')} className="h-10 rounded-full border border-danger px-4 text-xs font-semibold text-danger">Reject</button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <p className="mt-4 text-xs text-ink-muted">Approve only after the money shows in the receiving account. Approving records the payment in Finance, and confirms the place once the deposit is covered — the traveller then joins the trip group chat. Rejected receipts are kept for the record.</p>
      {approving && <ApproveSheet row={approving} onClose={() => setApproving(null)} onApprove={(arrived) => act(approving, 'approve', arrived)} />}
    </AdminShell>
  );
}

/** Approving a receipt: the amount that really arrived, starting from what the traveller reported. */
function ApproveSheet({ row, onClose, onApprove }: { row: Row; onClose: () => void; onApprove: (arrived: Arrived) => Promise<string | void> }) {
  const { currency } = row;
  const [amount, setAmount] = useState(moneyInputValue(row.amount, currency));
  const [method, setMethod] = useState(/bank/i.test(row.methodName) ? 'BANK_TRANSFER' : /cash/i.test(row.methodName) ? 'CASH' : 'MOBILE_MONEY');
  const [reference, setReference] = useState(row.transactionRef ?? '');
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const typed = parseMoneyInput(amount, currency);
  const money = (minor: number) => formatMoney({ amount: minor, currency });
  const closed = ['CANCELLED', 'DECLINED', 'REFUNDED'].includes(row.booking.status);
  const due = closed ? 0 : Math.max(0, row.booking.summary.outstanding);
  const excess = typed.ok ? Math.max(0, typed.minor - due) : 0;
  const approve = async () => {
    if (busy) return;
    const found = evidenceOf({ method, reference, note });
    if (excess > 0 && !confirmed) found.confirm = 'Confirm that this amount really arrived.';
    if (!typed.ok) found.amount = moneyInputHelp(typed.problem, currency);
    setFields(found);
    setError(null);
    if (!typed.ok || Object.keys(found).length > 0) return;
    setBusy(true);
    const refused = await onApprove({ amount: typed.minor, method, transactionRef: reference.trim() || undefined, note: note.trim() || undefined, confirmOwedBack: excess > 0 });
    setBusy(false);
    if (refused) setError(refused);
    else onClose();
  };
  return (
    <Sheet
      title="Approve payment"
      onClose={onClose}
      footer={<button type="button" onClick={() => void approve()} disabled={busy} className="h-12 w-full rounded-full bg-[#111521] text-[0.95rem] font-semibold text-white disabled:opacity-60" data-testid="approve-save">{busy ? 'Approving…' : typed.ok ? `Approve ${money(typed.minor)}` : 'Approve'}</button>}
    >
      <div className="grid gap-4">
        {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm text-danger" data-testid="approve-problem">{error}</p>}
        <div className="rounded-2xl bg-[#f4efe6] p-4 text-sm text-[#0b0e16]">
          <p className="font-semibold">{row.booking.customer.name} · {row.booking.reference}</p>
          <p className="mt-1">Reported: <strong>{money(row.amount)}</strong> by {row.methodName}{row.transactionRef ? ` · ${row.transactionRef}` : ', no transaction reference given'}</p>
          <p className="text-[#5d6474]">{closed ? `This booking is closed (${(APPLICATION_STATUS_LABELS[row.booking.shownStatus ?? row.booking.status] ?? row.booking.status).toLowerCase()}), so nothing is due on it.` : `Still to pay on this booking: ${money(due)}`}</p>
        </div>
        <p className="text-[0.82rem] text-[#5d6474]">Check your statement first. Enter what actually arrived, even if the traveller reported something else.</p>
        <MoneyInput label={`Amount that arrived (${currency})`} value={amount} onChange={(text) => { setFields({}); setError(null); setAmount(text); }} currency={currency} error={fields.amount ?? null} className={input} required testId="approve-amount" />
        {excess > 0 && (
          <div className="rounded-2xl border border-warning/40 bg-warning/10 p-4" data-testid="approve-excess">
            <p className="text-sm font-semibold text-[#0b0e16]">{money(excess)} {closed ? 'came in after this booking closed' : 'more than is due'}. It is recorded as owed back to the traveller.</p>
            <Toggle on={confirmed} onChange={(on) => { setConfirmed(on); setFields({}); }} label="This amount really arrived" />
            {fields.confirm && <span className="text-[0.78rem] font-semibold text-[#b42318]">{fields.confirm}</span>}
          </div>
        )}
        <PaymentMethodFields method={method} reference={reference} note={note} errors={fields} onMethod={setMethod} onReference={setReference} onNote={setNote} onTouched={() => setFields({})} testId="approve" />
      </div>
    </Sheet>
  );
}
