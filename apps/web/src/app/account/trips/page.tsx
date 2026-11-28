'use client';

import { useState } from 'react';
import { formatMoney } from '@enhakkore/shared';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { CardGrid, EmptyNote, FilterTabs, Loading, RecordCard, dateRange, toneFor } from '@/components/account/RecordCards';
import { useApi } from '@/lib/useApi';

interface TripRow {
  reference: string;
  title: string;
  image: string | null;
  destination: string | null;
  startDate: string;
  endDate: string;
  travellers: number;
  status: string;
  statusLabel: string;
  phase: 'UPCOMING' | 'COMPLETED' | 'CANCELLED';
  outstanding: number;
  currency: string;
  href: string;
}

/** My Trips: only trips that were booked and accepted. Requests still waiting live in My Booking Requests. */
export default function TripsPage() {
  const { data, error } = useApi<{ items: TripRow[] }>('/account/trips');
  const [tab, setTab] = useState<'ALL' | 'UPCOMING' | 'COMPLETED'>('ALL');
  const items = data?.items ?? [];
  const upcoming = items.filter((item) => item.phase === 'UPCOMING');
  const done = items.filter((item) => item.phase === 'COMPLETED');
  const shown = tab === 'ALL' ? items : tab === 'UPCOMING' ? upcoming : done;
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="My trips">
      <p className="mb-4 max-w-2xl text-sm text-ink-muted">Trips you have booked and that were accepted — upcoming or completed. Cancelled trips keep their history here.</p>
      <FilterTabs value={tab} onChange={setTab} tabs={[{ key: 'ALL', label: 'All', count: items.length }, { key: 'UPCOMING', label: 'Upcoming', count: upcoming.length }, { key: 'COMPLETED', label: 'Completed', count: done.length }]} />
      {!data ? <Loading error={error} /> : shown.length === 0 ? (
        <EmptyNote text={items.length ? 'Nothing in this filter.' : "You haven't booked any trips yet."} links={[{ href: '/travel', label: 'See upcoming trips' }, { href: '/account/requests', label: 'My booking requests' }]} />
      ) : (
        <CardGrid>
          {shown.map((item) => (
            <li key={item.reference}>
              <RecordCard
                image={item.image}
                kind="Trip"
                status={item.statusLabel}
                tone={item.status === 'PENDING_PAYMENT' ? 'amber' : toneFor(item.phase === 'UPCOMING' ? 'CONFIRMED' : item.phase)}
                title={item.title}
                href={item.href}
                lines={[
                  <span>📅 {dateRange(item.startDate, item.endDate)}</span>,
                  item.destination && <span>📍 {item.destination}</span>,
                  <span>👤 {item.travellers} {item.travellers === 1 ? 'person' : 'people'}</span>,
                  item.outstanding > 0 && item.phase === 'UPCOMING' && <span className="text-xs font-semibold text-[#9a6700]">To pay: {formatMoney({ amount: item.outstanding, currency: item.currency })}</span>,
                ]}
              />
            </li>
          ))}
        </CardGrid>
      )}
    </DashboardShell>
  );
}
