'use client';

import { useState } from 'react';
import { formatMoney } from '@enhakkore/shared';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { shortDate } from '@/components/account/RecordCards';
import { SegmentedTabs } from '@/components/ds/Chip';
import { LoadError, PageNote, RecordEmpty, RecordList, RecordListSkeleton, RecordRow } from '@/components/travel/Account';
import { useStaleGet } from '@/components/travel/useStaleGet';

interface Paid { id: string; bookingReference: string; title: string; image: string | null; kind: string; amount: number; currency: string; date: string; status: string; transactionRef: string | null; href: string }
interface Due { bookingReference: string; title: string; image: string | null; kind: string; amount: number; totalOutstanding: number; currency: string; dueDate: string | null; status: string; href: string }

function Amount({ value, label }: { value: string; label: string }) {
  return (
    <>
      <span className="text-[0.6875rem] text-ds-ink-muted">{label}</span>
      <span className="text-[1rem] font-bold text-ds-ink">{value}</span>
    </>
  );
}

/** My Trip Payments: verified payments, and what is still to pay. Linked to the booking each belongs to. */
export default function PaymentsPage() {
  const { data, error } = useStaleGet<{ paid: Paid[]; due: Due[] }>('/account/payments');
  const [tab, setTab] = useState<'DUE' | 'PAID'>('DUE');
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="My trip payments">
      {/* The account shell is not dark-ready yet (legacy cream ground), so this content keeps the light token set. */}
      <div data-theme="light" className="text-ds-ink">
      <PageNote>A payment shows as paid only after Enhakkore has verified the money arrived. Uploading a receipt does not mark it paid by itself.</PageNote>
      <SegmentedTabs label="Payments" value={tab} onChange={setTab} className="w-full sm:w-fit" options={[{ value: 'DUE', label: 'To complete', count: data?.due.length }, { value: 'PAID', label: 'Paid', count: data?.paid.length }]} />
      {!data ? (error ? <LoadError error={error} /> : <RecordListSkeleton rows={2} />) : tab === 'DUE' ? (
        data.due.length === 0 ? <RecordEmpty title={data.paid.length ? 'Nothing left to pay.' : 'No payment records yet.'} /> : (
          <RecordList>
            {data.due.map((item) => {
              const amount = formatMoney({ amount: item.amount, currency: item.currency });
              return (
                <li key={item.bookingReference}>
                  <RecordRow
                    href={item.href}
                    image={item.image}
                    kind={item.kind}
                    status={item.status}
                    tone="warning"
                    title={item.title}
                    right={<Amount label="To pay" value={amount} />}
                    lines={[
                      <span className="font-semibold text-ds-ink sm:hidden">To pay: {amount}</span>,
                      item.dueDate ? `Due ${shortDate(item.dueDate)}` : null,
                      item.totalOutstanding !== item.amount ? `Total outstanding ${formatMoney({ amount: item.totalOutstanding, currency: item.currency })}` : null,
                      `Booking ${item.bookingReference}`,
                    ]}
                  />
                </li>
              );
            })}
          </RecordList>
        )
      ) : data.paid.length === 0 ? <RecordEmpty title="No payment records yet." /> : (
        <RecordList>
          {data.paid.map((item) => {
            const amount = formatMoney({ amount: item.amount, currency: item.currency });
            return (
              <li key={item.id}>
                <RecordRow
                  href={item.href}
                  image={item.image}
                  kind={item.kind}
                  status={item.status}
                  tone={item.status === 'Refunded' ? 'danger' : 'success'}
                  title={item.title}
                  right={<Amount label="Paid" value={amount} />}
                  lines={[
                    <span className="font-semibold text-ds-ink sm:hidden">Paid: {amount}</span>,
                    shortDate(item.date),
                    item.transactionRef ? `Ref ${item.transactionRef}` : null,
                  ]}
                />
              </li>
            );
          })}
        </RecordList>
      )}
      </div>
    </DashboardShell>
  );
}
