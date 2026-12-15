'use client';

import { useState } from 'react';
import { formatMoney } from '@enhakkore/shared';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { dateRange } from '@/components/account/RecordCards';
import { SegmentedTabs } from '@/components/ds/Chip';
import { DsIcon } from '@/components/ds/icons';
import { LoadError, PageNote, RecordEmpty, RecordList, RecordListSkeleton, RecordRow, statusTone } from '@/components/travel/Account';
import { useStaleGet } from '@/components/travel/useStaleGet';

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
  const { data, error } = useStaleGet<{ items: TripRow[] }>('/account/trips');
  const [tab, setTab] = useState<'ALL' | 'UPCOMING' | 'COMPLETED'>('ALL');
  const items = data?.items ?? [];
  const upcoming = items.filter((item) => item.phase === 'UPCOMING');
  const done = items.filter((item) => item.phase === 'COMPLETED');
  const shown = tab === 'ALL' ? items : tab === 'UPCOMING' ? upcoming : done;
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="My trips">
      {/* The account shell is not dark-ready yet (legacy cream ground), so this content keeps the light token set. */}
      <div data-theme="light" className="text-ds-ink">
      <PageNote>Trips you have booked and that were accepted — upcoming or completed. Cancelled trips keep their history here.</PageNote>
      <SegmentedTabs
        label="Filter trips"
        value={tab}
        onChange={setTab}
        className="w-full sm:w-fit"
        options={[{ value: 'ALL', label: 'All', count: data ? items.length : undefined }, { value: 'UPCOMING', label: 'Upcoming', count: data ? upcoming.length : undefined }, { value: 'COMPLETED', label: 'Completed', count: data ? done.length : undefined }]}
      />
      {!data ? (error ? <LoadError error={error} /> : <RecordListSkeleton />) : shown.length === 0 ? (
        <RecordEmpty title={items.length ? 'Nothing in this filter.' : "You haven't booked any trips yet."} links={[{ href: '/travel', label: 'See upcoming trips' }, { href: '/account/requests', label: 'My booking requests' }]} />
      ) : (
        <RecordList>
          {shown.map((item) => (
            <li key={item.reference}>
              <RecordRow
                href={item.href}
                image={item.image}
                kind="Trip"
                status={item.statusLabel}
                tone={item.status === 'PENDING_PAYMENT' ? 'warning' : statusTone(item.phase === 'UPCOMING' ? 'CONFIRMED' : item.phase)}
                title={item.title}
                lines={[
                  <><DsIcon.calendar size={14} />{dateRange(item.startDate, item.endDate)}</>,
                  item.destination && <><DsIcon.location size={14} />{item.destination}</>,
                  <><DsIcon.people size={14} />{item.travellers} {item.travellers === 1 ? 'person' : 'people'}</>,
                  item.outstanding > 0 && item.phase === 'UPCOMING' && <span className="font-semibold text-ds-warning">To pay: {formatMoney({ amount: item.outstanding, currency: item.currency })}</span>,
                ]}
              />
            </li>
          ))}
        </RecordList>
      )}
      </div>
    </DashboardShell>
  );
}
