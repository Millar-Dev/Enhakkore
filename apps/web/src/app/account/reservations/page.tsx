'use client';

import { useState } from 'react';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { CardGrid, EmptyNote, FilterTabs, Loading, RecordCard, dateRange, toneFor } from '@/components/account/RecordCards';
import { useApi } from '@/lib/useApi';

interface Reservation {
  reference: string;
  typeLabel: string;
  title: string;
  image: string | null;
  location: string | null;
  startDate: string | null;
  endDate: string | null;
  time: string | null;
  guests: number | null;
  state: 'PENDING' | 'CONFIRMED' | 'DECLINED' | 'CANCELLED' | 'COMPLETED';
  statusLabel: string;
  decisionReason: string | null;
}

const STATE_LABEL = { PENDING: 'Pending', CONFIRMED: 'Confirmed', DECLINED: 'Declined', CANCELLED: 'Cancelled', COMPLETED: 'Completed' };

/** My Reservations: only hotel, restaurant, venue and place reservations the member actually requested. */
export default function ReservationsPage() {
  const { data, error } = useApi<{ items: Reservation[] }>('/account/reservations');
  const [tab, setTab] = useState<'ALL' | 'UPCOMING' | 'COMPLETED'>('ALL');
  const items = data?.items ?? [];
  const upcoming = items.filter((item) => item.state === 'PENDING' || item.state === 'CONFIRMED');
  const done = items.filter((item) => item.state === 'COMPLETED');
  const shown = tab === 'ALL' ? items : tab === 'UPCOMING' ? upcoming : done;
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="My reservations">
      <p className="mb-4 max-w-2xl text-sm text-ink-muted">Hotel, restaurant and venue reservations you requested. A reservation is confirmed only once the business has confirmed it to Enhakkore.</p>
      <FilterTabs value={tab} onChange={setTab} tabs={[{ key: 'ALL', label: 'All', count: items.length }, { key: 'UPCOMING', label: 'Upcoming', count: upcoming.length }, { key: 'COMPLETED', label: 'Completed', count: done.length }]} />
      {!data ? <Loading error={error} /> : shown.length === 0 ? (
        <EmptyNote text={items.length ? 'Nothing in this filter.' : "You don't have any reservations yet."} links={[{ href: '/experiences', label: 'Explore places' }]} />
      ) : (
        <CardGrid>
          {shown.map((item) => (
            <li key={item.reference}>
              <RecordCard
                image={item.image}
                kind={item.typeLabel}
                status={STATE_LABEL[item.state]}
                tone={toneFor(item.state)}
                title={item.title}
                href={`/account/enquiries#${item.reference}`}
                lines={[
                  (item.startDate || item.time) && <span>📅 {[dateRange(item.startDate, item.endDate), item.time].filter(Boolean).join(' · ')}</span>,
                  item.location && <span>📍 {item.location}</span>,
                  item.guests ? <span>👤 {item.guests} {item.guests === 1 ? 'guest' : 'guests'}</span> : null,
                  item.state !== 'CONFIRMED' && item.state !== 'COMPLETED' && <span className="text-xs text-ink-muted">{item.statusLabel}{item.decisionReason ? ` — ${item.decisionReason}` : ''}</span>,
                  <span className="text-xs text-ink-faint">Ref {item.reference}</span>,
                ]}
              />
            </li>
          ))}
        </CardGrid>
      )}
    </DashboardShell>
  );
}
