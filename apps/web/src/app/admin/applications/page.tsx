'use client';

import { askConfirm, askText } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { useState } from 'react';
import { APPLICATION_STATUSES, APPLICATION_STATUS_LABELS, bookingDeposit, formatMoney, fullPaymentRequired } from '@enhakkore/shared';
import { AdminShell, Panel, StatusPill, btn } from '@/components/admin/AdminShell';
import { RefundLines, RefundSheet } from '@/components/admin/RefundSheet';
import { OweSheet, RemoveTravellerSheet, TripPaymentSheet } from '@/components/admin/TripBookingSheets';
import { DueFigures, DueStates } from '@/components/admin/tripMoney';
import { useToast } from '@/components/admin/kit';
import { ApiError, api } from '@/lib/api';
import { can } from '@/lib/admin';
import { useSession } from '@/lib/session';
import { useApi, useQueryParam } from '@/lib/useApi';
import { askUnpaidReason } from '@/lib/unpaid';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Trip applications: review, approve, record payments, confirm — and the traveller joins the group. */
export default function ApplicationsAdmin() {
  const { user } = useSession();
  const departureId = useQueryParam('departureId');
  const initialStatus = useQueryParam('status');
  const [status, setStatus] = useState<string | null>(null);
  const initialQ = useQueryParam('q');
  const [typed, setQ] = useState<string | null>(null);
  const q = typed ?? initialQ ?? '';
  const current = status ?? initialStatus ?? '';
  const { data, reload } = useApi<{ items: any[]; statusCounts: Record<string, number> }>(`/cc/applications?pageSize=100${current ? `&status=${current}` : ''}${departureId ? `&departureId=${departureId}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const edit = can(user, 'bookings.edit');
  const confirmUnpaid = can(user, 'bookings.confirm_unpaid');
  /** The sheet that is open, and for which booking (and traveller). */
  const [sheet, setSheet] = useState<{ kind: 'pay' | 'refund' | 'owe' | 'remove'; id: string; travellerId?: string } | null>(null);
  const sheetItem = data?.items.find((item) => item.id === sheet?.id);
  const leaving = sheetItem?.travellerList.find((traveller: any) => traveller.id === sheet?.travellerId);
  const closeSheet = () => { setSheet(null); void reload(); };
  const saved = (message: string) => { toast.show(message); closeSheet(); };
  const toast = useToast('applications-toast');
  /** The trip's deposit, which counts only for bookings in the currency it is set in. */
  const terms = (item: any) => ({ depositPerPerson: item.trip?.depositAmount, depositCurrency: item.trip?.currency, currency: item.currency });
  /** What must be paid before a booking can be confirmed in the normal way (the same rule as the API). */
  const depositDue = (item: any) => bookingDeposit({ ...terms(item), travellers: item.travellers, total: item.totalAmount }) ?? item.totalAmount;
  const dueText = (item: any) => `${fullPaymentRequired(terms(item)) ? `the full price, ${formatMoney({ amount: depositDue(item), currency: item.currency })}, because the trip’s deposit is in ${item.trip.currency}` : formatMoney({ amount: depositDue(item), currency: item.currency })}`;
  const unpaid = (item: any) => item.amountPaid < depositDue(item);

  /** Confirming without the deposit needs bookings.confirm_unpaid and a written reason. */
  const confirmBooking = async (item: any) => {
    if (!unpaid(item)) return decide(item.id, 'confirm');
    const reason = await askUnpaidReason(`Booking ${item.reference}`, item.amountPaid > 0 ? `has ${formatMoney({ amount: item.amountPaid, currency: item.currency })} paid of the ${formatMoney({ amount: depositDue(item), currency: item.currency })} due` : undefined);
    if (reason === null) return;
    setError(null);
    try {
      await api.post(`/cc/applications/${item.id}/decision`, { action: 'confirm', reason });
      await reload();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not update.');
    }
  };

  const decide = async (id: string, action: string, ask?: string) => {
    let reason: string | undefined;
    if (ask) {
      const answer = (await askText(ask));
      if (answer === null) return;
      reason = answer || undefined;
    } else if (!(await askConfirm(`${action[0]!.toUpperCase()}${action.slice(1)} this application?`))) return;
    setError(null);
    try {
      await api.post(`/cc/applications/${id}/decision`, { action, reason });
      await reload();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not update.');
    }
  };

  return (
    <AdminShell title="Trip applications" permission="bookings.view" actions={departureId ? <Link className={btn.secondary} href={`/admin/departures/${departureId}`}>Departure roster & budget</Link> : undefined}>
      <div className="no-scrollbar -mx-3 mb-3 flex gap-2 overflow-x-auto px-3">
        <button className={`chip ${current === '' ? 'chip-active' : ''}`} onClick={() => setStatus('')}>All</button>
        {APPLICATION_STATUSES.map((item) => <button key={item} className={`chip ${current === item ? 'chip-active' : ''}`} onClick={() => setStatus(item)}>{APPLICATION_STATUS_LABELS[item]} {data?.statusCounts[item] ? `(${data.statusCounts[item]})` : ''}</button>)}
      </div>
      <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search name, email, phone or reference" className="field mb-4" />
      {error && <p className="mb-3 rounded-lg bg-danger-soft p-3 text-sm text-danger">{error}</p>}
      <Panel className="!p-0">
        {!data ? <p className="p-5 text-sm text-ink-muted">Loading…</p> : data.items.length === 0 ? <p className="p-5 text-sm text-ink-muted">No applications yet.</p> : (
          <ul className="divide-y divide-line">
            {data.items.map((item) => (
              <li key={item.id} className="p-4">
                <button className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen(open === item.id ? null : item.id)}>
                  <div className="min-w-0">
                    <p className="font-semibold">{item.user.name} · {item.travellers} traveller{item.travellers === 1 ? '' : 's'}</p>
                    <p className="text-sm text-ink-muted">{item.trip.title} · {item.departure.startDate.slice(0, 10)} · {item.reference}</p>
                    <p className="text-xs text-ink-muted">Paid {formatMoney({ amount: item.amountPaid, currency: item.currency })} of {formatMoney({ amount: item.totalAmount, currency: item.currency })}{item.outstanding ? ` · ${formatMoney({ amount: item.outstanding, currency: item.currency })} outstanding` : ''}</p>
                  </div>
                  <span className="flex shrink-0 flex-col items-end gap-1"><StatusPill status={item.shownStatus ?? item.status} />{item.refundDue && item.refundDue.open > 0 && <DueStates states={item.refundDue.states} />}</span>
                </button>
                {open === item.id && (
                  <div className="mt-3 grid gap-3 rounded-xl bg-[#fbf9f5] p-4 text-sm">
                    <div className="grid gap-1 sm:grid-cols-2">
                      {item.accountDeleted ? <p className="sm:col-span-2" data-testid="account-deleted">This person deleted their account, so their contact details are hidden. While money is owed to them, Finance can open them under Money to return.</p> : <>
                        <p><span className="text-ink-muted">Email:</span> {item.user.email}</p>
                        <p><span className="text-ink-muted">Phone:</span> {item.contactPhone ?? item.user.phone ?? '—'}</p>
                      </>}
                      {item.priceTier && <p><span className="text-ink-muted">Price:</span> {item.priceTier}</p>}
                      <p><span className="text-ink-muted">Applied:</span> {new Date(item.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</p>
                    </div>
                    <div>
                      <p className="text-xs font-bold text-ink-muted">Travellers</p>
                      <ul className="mt-1 list-disc pl-5">{item.travellerList.map((traveller: any) => (
                        <li key={traveller.id}>
                          <span className={traveller.leftAt ? 'text-ink-muted line-through' : undefined}>{traveller.fullName}{traveller.notes ? ` — ${traveller.notes}` : ''}</span>
                          {traveller.leftAt && <span className="text-xs text-ink-muted"> removed {new Date(traveller.leftAt).toLocaleDateString('en-GB')}</span>}
                          {edit && !traveller.leftAt && item.travellers > 1 && ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'].includes(item.status) && <button type="button" className="ml-2 min-h-8 text-xs font-semibold text-danger underline" onClick={() => setSheet({ kind: 'remove', id: item.id, travellerId: traveller.id })} data-testid="traveller-remove">Remove</button>}
                        </li>
                      ))}</ul>
                    </div>
                    {item.notes && <p className="rounded-lg bg-white p-2">“{item.notes}”</p>}
                    {item.payments.length > 0 && (
                      <div>
                        <p className="text-xs font-bold text-ink-muted">Payments</p>
                        <ul className="mt-1 text-xs">{item.payments.map((payment: any) => <li key={payment.id}>{new Date(payment.settledAt ?? payment.createdAt).toLocaleDateString('en-GB')} · {formatMoney({ amount: payment.amount, currency: payment.currency })} · {payment.method} · {payment.providerRef}</li>)}</ul>
                      </div>
                    )}
                    {item.refunds?.length > 0 && (
                      <div>
                        <p className="text-xs font-bold text-ink-muted">Refunds recorded</p>
                        <RefundLines refunds={item.refunds} />
                      </div>
                    )}
                    {item.refundDue && (
                      <div className="grid gap-2 rounded-xl bg-white p-3" data-testid="booking-owed">
                        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-bold text-ink-muted">Money owed back</p><DueStates states={item.refundDue.states} /></div>
                        <DueFigures due={item.refundDue} />
                        {can(user, 'finance.view') && <Link className="text-xs font-semibold text-acacia-600 underline" href={`/admin/finance?tab=return&q=${encodeURIComponent(item.reference)}`}>Open in Money to return →</Link>}
                      </div>
                    )}
                    {fullPaymentRequired(terms(item)) && ['APPLIED', 'PENDING_PAYMENT'].includes(item.status) && (
                      <p className="rounded-xl bg-white p-3 text-xs text-ink-soft">The trip’s deposit is in {item.trip.currency} and this booking is in {item.currency}, so the full price is due before it is confirmed.</p>
                    )}
                    {edit && (
                      <div className="flex flex-wrap gap-2">
                        {(item.contactPhone || item.user.phone) && <a className={btn.secondary} target="_blank" rel="noreferrer" href={`https://wa.me/${String(item.contactPhone ?? item.user.phone).replace(/\D/g, '')}`}>WhatsApp</a>}
                        {item.status === 'APPLIED' && <button className={btn.primary} onClick={() => decide(item.id, 'approve')}>Approve</button>}
                        {['APPLIED', 'PENDING_PAYMENT'].includes(item.status) && (!unpaid(item) || confirmUnpaid) && <button className={btn.gold} onClick={() => void confirmBooking(item)}>{!unpaid(item) ? 'Confirm booking' : item.amountPaid > 0 ? 'Confirm before it is fully paid' : 'Confirm without payment'}</button>}
                        {['APPLIED', 'PENDING_PAYMENT'].includes(item.status) && <button className={btn.secondary} onClick={() => decide(item.id, 'decline', 'Reason for declining (shown to the applicant):')}>Decline</button>}
                        {['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'].includes(item.status) && <button className={btn.danger} onClick={() => decide(item.id, 'cancel', 'Reason for cancelling (shown to the traveller):')}>Cancel</button>}
                        {item.status === 'CONFIRMED' && <button className={btn.secondary} onClick={() => decide(item.id, 'complete')}>Mark completed</button>}
                      </div>
                    )}
                    {edit && !confirmUnpaid && ['APPLIED', 'PENDING_PAYMENT'].includes(item.status) && unpaid(item) && (
                      <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs text-warning">Record what is due ({dueText(item)}) to confirm this booking. Confirming earlier needs the “Confirm without payment” permission.</p>
                    )}
                    {edit && (
                      <div className="flex flex-wrap gap-2">
                        <button className={btn.green} onClick={() => setSheet({ kind: 'pay', id: item.id })} data-testid="payment-open">Record a payment</button>
                        {can(user, 'finance.create') && item.amountPaid > 0 && <button className={btn.danger} onClick={() => setSheet({ kind: 'refund', id: item.id })} data-testid="refund-open">Record a refund</button>}
                        {can(user, 'finance.create') && item.amountPaid > (item.refundDue?.toSend ?? 0) && !['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'].includes(item.status) && <button className={btn.secondary} onClick={() => setSheet({ kind: 'owe', id: item.id })} data-testid="owe-open">Money is owed back</button>}
                      </div>
                    )}
                    <Link className="text-xs font-semibold text-acacia-600 underline" href={`/admin/departures/${item.tripDateId}`}>This departure’s roster & budget →</Link>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {sheetItem && sheet?.kind === 'pay' && <TripPaymentSheet key={sheetItem.id} booking={sheetItem} onClose={closeSheet} onSaved={() => saved('Payment recorded. It now waits for a second person to check it in Finance.')} />}
      {sheetItem && sheet?.kind === 'refund' && <RefundSheet key={sheetItem.id} booking={sheetItem} onClose={closeSheet} onSaved={() => saved('Refund recorded. It now waits for a second person to check it in Finance.')} />}
      {sheetItem && sheet?.kind === 'owe' && <OweSheet key={sheetItem.id} booking={sheetItem} onClose={closeSheet} onSaved={() => saved('Added to Money to return.')} />}
      {sheetItem && leaving && sheet?.kind === 'remove' && <RemoveTravellerSheet key={leaving.id} booking={sheetItem} traveller={leaving} onClose={closeSheet} onSaved={() => saved(`${leaving.fullName} was removed.`)} />}
      {toast.node}
    </AdminShell>
  );
}
