'use client';

import { askConfirm } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { use, useCallback, useEffect, useState } from 'react';
import { APPLICATION_STATUS_LABELS, formatMoney } from '@enhakkore/shared';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { tripDates } from '@/components/public/listings';
import { TripPayment } from '@/components/public/TripPayment';
import { Avatar, Skeleton } from '@/components/ds/Feedback';
import { Badge } from '@/components/ds/Badge';
import { buttonClass } from '@/components/ds/Button';
import { DsIcon } from '@/components/ds/icons';
import { statusTone } from '@/components/travel/Account';
import { cx } from '@/components/ui';
import { ApiError, api } from '@/lib/api';

interface Application {
  reference: string;
  status: string;
  travellers: { fullName: string }[];
  priceTier: string | null;
  totalAmount: number;
  amountPaid: number;
  currency: string;
  cancelReason: string | null;
  trip: { title: string; slug: string; paymentInstructions: string | null; paymentOptions: { method?: string; kind?: string; number?: string; name?: string }[]; cancellationPolicy: string | null };
  departure: { startDate: string; endDate: string };
  groupId: string | null;
  payments: { amount: number; currency: string; method: string; settledAt: string; providerRef: string | null }[];
  paymentMethods: { name: string; accountName: string | null; accountNumber: string | null; instructions: string | null }[];
}

const STEPS = ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'];

export default function ApplicationPage({ params }: { params: Promise<{ reference: string }> }) {
  const { reference } = use(params);
  const [data, setData] = useState<Application | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api.get<Application>(`/community/applications/${reference}`).then(setData).catch(() => setData(null)), [reference]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES}>
      {/* The account shell is not dark-ready yet (legacy cream ground), so this content keeps the light token set. */}
      <div data-theme="light" className="text-ds-ink">
      {data === undefined ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]" aria-busy="true" aria-label="Loading">
          <div className="space-y-4"><Skeleton className="h-3 w-40" rounded="sm" /><Skeleton className="h-8 w-3/4" rounded="sm" /><Skeleton className="h-12 w-full" /><Skeleton className="h-32 w-full" rounded="lg" /></div>
          <Skeleton className="h-72 w-full" rounded="lg" />
        </div>
      ) : data === null ? (
        <p className="rounded-ds-lg bg-ds-surface-raised p-6 text-[0.9375rem] text-ds-ink-muted shadow-ds-1">We could not find that application.</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-8">
          <div className="min-w-0 space-y-5">
            <div>
              <Link href="/account/applications" className="inline-flex min-h-10 items-center gap-1 text-[0.8125rem] font-semibold text-ds-ink-muted hover:text-ds-ink"><DsIcon.back size={16} /> My trips</Link>
              <p className="mt-1 font-mono text-[0.75rem] font-semibold tracking-wide text-ds-primary-strong">Application {data.reference}</p>
              <h1 className="mt-1 font-display text-[1.875rem] leading-tight text-ds-ink md:text-[2.25rem]">{data.trip.title}</h1>
              <p className="mt-1 inline-flex items-center gap-1.5 text-[0.9375rem] text-ds-ink-muted"><DsIcon.calendar size={16} />{tripDates(data.departure.startDate, data.departure.endDate)}</p>
              <p className="mt-2"><Link href={`/travel/${data.trip.slug}`} className="text-[0.8125rem] font-semibold text-ds-primary-strong hover:underline">See the trip page</Link></p>
            </div>

            {/* Progress: applied → approved, awaiting payment → confirmed. */}
            <ol className="grid grid-cols-3 gap-2" aria-label="Application progress">
              {STEPS.map((step, index) => {
                const reached = STEPS.indexOf(data.status) >= index || data.status === 'COMPLETED';
                const current = data.status === step;
                return (
                  <li key={step} aria-current={current ? 'step' : undefined} className="min-w-0">
                    <span className={cx('block h-1.5 rounded-full', reached ? 'bg-ds-primary' : 'bg-ds-surface-sunken')} aria-hidden />
                    <span className={cx('mt-2 flex items-start gap-1.5 text-[0.75rem] font-semibold leading-snug', reached ? 'text-ds-ink' : 'text-ds-ink-muted')}>
                      {reached ? <DsIcon.check size={14} strokeWidth={2.6} className="mt-px text-ds-primary" /> : <span className="mt-0.5 inline-block h-3 w-3 shrink-0 rounded-full border-2 border-ds-line-strong" aria-hidden />}
                      <span className="min-w-0">{APPLICATION_STATUS_LABELS[step]}<span className="sr-only">{reached ? ' — reached' : ' — not yet'}</span></span>
                    </span>
                  </li>
                );
              })}
            </ol>

            <div className="rounded-ds-lg bg-ds-surface-raised p-5 shadow-ds-1">
              <Badge tone={statusTone(data.status)}>{APPLICATION_STATUS_LABELS[data.status]}</Badge>
              <p className="mt-2 text-[0.9375rem] leading-relaxed text-ds-ink">
                {data.status === 'APPLIED' && 'Your places are held. Pay the deposit (or the full price) by one of the methods below and upload your receipt — your place is confirmed once the team verifies it.'}
                {data.status === 'PENDING_PAYMENT' && 'Approved. Pay by one of the methods below and upload your receipt. Your booking is confirmed once the payment is verified.'}
                {data.status === 'CONFIRMED' && 'You are confirmed. Your departure’s private group is open to you.'}
                {['DECLINED', 'CANCELLED', 'REFUNDED'].includes(data.status) && (data.cancelReason ?? 'This application is closed.')}
              </p>
              {data.status === 'CONFIRMED' && data.amountPaid < data.totalAmount && <p className="mt-2 text-[0.875rem] font-semibold text-ds-ink">Remaining balance: {formatMoney({ amount: data.totalAmount - data.amountPaid, currency: data.currency })}</p>}
              {data.groupId && <Link href={`/account/groups/${data.groupId}`} className={buttonClass({ className: 'mt-4' })}><DsIcon.chats size={18} /> Open the trip group</Link>}
            </div>

            <div className="rounded-ds-lg bg-ds-surface-raised p-5 shadow-ds-1">
              <p className="text-[0.9375rem] font-bold text-ds-ink">Travellers</p>
              <ul className="mt-3 grid gap-2.5">
                {data.travellers.map((traveller) => (
                  <li key={traveller.fullName} className="flex items-center gap-3 text-[0.9375rem] text-ds-ink"><Avatar name={traveller.fullName} size="sm" />{traveller.fullName}</li>
                ))}
              </ul>
              {data.priceTier && <p className="mt-3 text-[0.8125rem] text-ds-ink-muted">Price: {data.priceTier}</p>}
            </div>
            {data.trip.cancellationPolicy && (
              <div className="rounded-ds-lg bg-ds-surface-raised p-5 shadow-ds-1">
                <p className="text-[0.9375rem] font-bold text-ds-ink">Cancellation & refunds</p>
                <p className="mt-1.5 whitespace-pre-line text-[0.875rem] leading-relaxed text-ds-ink-muted">{data.trip.cancellationPolicy}</p>
              </div>
            )}
          </div>
          <aside className="min-w-0 space-y-4">
            <div className="rounded-ds-lg bg-ds-surface-raised p-5 shadow-ds-1">
              <p className="text-[0.8125rem] text-ds-ink-muted">Total</p>
              <p className="text-[1.875rem] font-bold leading-tight tracking-[-0.01em] text-ds-ink">{formatMoney({ amount: data.totalAmount, currency: data.currency })}</p>
              <p className="text-[0.875rem] text-ds-ink-muted">Verified so far: <span className="font-semibold text-ds-success">{formatMoney({ amount: data.amountPaid, currency: data.currency })}</span></p>
              {data.payments.length > 0 && <ul className="mt-3 space-y-1 border-t border-ds-line pt-3 text-[0.75rem] text-ds-ink-muted">{data.payments.map((payment, index) => <li key={index}>{new Date(payment.settledAt).toLocaleDateString('en-GB')} · {formatMoney({ amount: payment.amount, currency: payment.currency })}</li>)}</ul>}
            </div>
            <TripPayment reference={data.reference} onChanged={() => void load()} />
            {['APPLIED', 'PENDING_PAYMENT'].includes(data.status) && (
              <div className="px-1 text-[0.8125rem]">
                <button
                  className="min-h-10 font-semibold text-ds-ink-muted underline underline-offset-2 hover:text-ds-danger"
                  onClick={async () => {
                    if (!(await askConfirm('Withdraw this application? Your places will be released.'))) return;
                    try {
                      await api.post(`/community/applications/${data.reference}/withdraw`);
                      await load();
                    } catch (caught) {
                      setError(caught instanceof ApiError ? caught.message : 'Could not withdraw.');
                    }
                  }}
                >
                  Withdraw application
                </button>
                {error && <p role="alert" className="mt-2 text-[0.75rem] text-ds-danger">{error}</p>}
              </div>
            )}
          </aside>
        </div>
      )}
      </div>
    </DashboardShell>
  );
}
