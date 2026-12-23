'use client';

import { useState } from 'react';
import { formatMoney, moneyBackLines, moneyBackOpen, type MoneyBack } from '@enhakkore/shared';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { EmptyNote, FilterTabs, Loading, shortDate } from '@/components/account/RecordCards';
import Link from 'next/link';
import { useApi } from '@/lib/useApi';

interface Paid { id: string; bookingReference: string; title: string; image: string | null; kind: string; amount: number; currency: string; date: string; status: string; transactionRef: string | null; href: string }
interface Return extends MoneyBack { bookingReference: string; title: string; image: string | null; href: string }
interface Due { bookingReference: string; title: string; image: string | null; kind: string; amount: number; totalOutstanding: number; currency: string; dueDate: string | null; status: string; href: string }

function Row({ image, title, kind, right, sub, href, badge, tone }: { image: string | null; title: string; kind: string; right: string; sub: (string | null)[]; href: string; badge: string; tone: string }) {
  return (
    <li>
      <Link href={href} className="flex items-center gap-3 rounded-2xl border border-line bg-white p-3 hover:border-clay-400">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" loading="lazy" />
        ) : <span className="h-14 w-14 shrink-0 rounded-xl bg-[#111521]" aria-hidden />}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold text-ink">{title}</span>
          <span className="block text-sm text-ink-soft">{kind}</span>
          <span className="block text-xs text-ink-muted">{sub.filter(Boolean).join(' · ')}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1 text-right">
          <span className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-bold ${tone}`}>{badge}</span>
          <span className="text-sm font-bold text-ink">{right}</span>
        </span>
      </Link>
    </li>
  );
}

/** My Trip Payments: verified payments, and what is still to pay. Linked to the booking each belongs to. */
export default function PaymentsPage() {
  const { data, error } = useApi<{ paid: Paid[]; due: Due[]; returns?: Return[] }>('/account/payments');
  const [tab, setTab] = useState<'DUE' | 'PAID' | 'BACK'>('DUE');
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="My trip payments">
      <p className="mb-4 max-w-2xl text-sm text-ink-muted">A payment shows as paid only after Enhakkore has verified the money arrived. Uploading a receipt does not mark it paid by itself.</p>
      <FilterTabs value={tab} onChange={setTab} tabs={[{ key: 'DUE', label: 'To complete', count: data?.due.length }, { key: 'PAID', label: 'Paid', count: data?.paid.length }, ...(data?.returns?.length ? [{ key: 'BACK' as const, label: 'Money back', count: data.returns.length }] : [])]} />
      {!data ? <Loading error={error} /> : tab === 'DUE' ? (
        data.due.length === 0 ? <EmptyNote text={data.paid.length ? 'Nothing left to pay.' : 'No payment records yet.'} /> : (
          <ul className="mt-4 grid gap-3 lg:grid-cols-2">
            {data.due.map((item) => (
              <Row key={item.bookingReference} image={item.image} title={item.title} kind={item.kind} href={item.href} badge={item.status} tone="bg-[#d4b07a] text-[#07090f]"
                right={formatMoney({ amount: item.amount, currency: item.currency })}
                sub={[item.dueDate ? `Due ${shortDate(item.dueDate)}` : null, item.totalOutstanding !== item.amount ? `Total outstanding ${formatMoney({ amount: item.totalOutstanding, currency: item.currency })}` : null, `Booking ${item.bookingReference}`]} />
            ))}
          </ul>
        )
      ) : tab === 'BACK' ? (
        <ul className="mt-4 grid gap-3 lg:grid-cols-2">
          {(data.returns ?? []).map((item) => (
            <Row key={item.bookingReference} image={item.image} title={item.title} kind={moneyBackLines(item).join(' ')} href={item.href}
              badge={moneyBackOpen(item) ? (item.owed > 0 ? 'Refund due' : 'Being checked') : item.returned > 0 ? 'Returned' : 'Closed'} tone={moneyBackOpen(item) ? 'bg-[#d4b07a] text-[#07090f]' : 'bg-[#217a4d] text-white'}
              right={formatMoney({ amount: moneyBackOpen(item) ? item.owed + item.checking : item.returned, currency: item.currency })} sub={[`${item.href.startsWith('/events/') ? 'Ticket' : 'Booking'} ${item.bookingReference}`]} />
          ))}
        </ul>
      ) : data.paid.length === 0 ? <EmptyNote text="No payment records yet." /> : (
        <ul className="mt-4 grid gap-3 lg:grid-cols-2">
          {data.paid.map((item) => (
            <Row key={item.id} image={item.image} title={item.title} kind={item.kind} href={item.href} badge={item.status} tone={item.status === 'Refunded' ? 'bg-[#b42318] text-white' : 'bg-[#217a4d] text-white'}
              right={formatMoney({ amount: item.amount, currency: item.currency })}
              sub={[shortDate(item.date), item.transactionRef ? `Ref ${item.transactionRef}` : null]} />
          ))}
        </ul>
      )}
    </DashboardShell>
  );
}
