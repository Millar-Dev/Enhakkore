'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { dateRange, shortDate } from '@/components/account/RecordCards';
import { SegmentedTabs } from '@/components/ds/Chip';
import { DsIcon } from '@/components/ds/icons';
import { LoadError, PageNote, RecordEmpty, RecordList, RecordListSkeleton, RecordRow, statusTone } from '@/components/travel/Account';
import { useStaleGet } from '@/components/travel/useStaleGet';

interface RequestRow {
  id: string;
  reference: string | null;
  kindLabel: string;
  title: string;
  image: string | null;
  location: string | null;
  submittedAt: string;
  requestedStart: string | null;
  requestedEnd: string | null;
  people: number | null;
  state: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED' | 'CLOSED';
  stateLabel: string;
  statusDetail?: string;
  decidedAt: string | null;
  decisionReason: string | null;
  result: { label: string; href: string } | null;
  href: string;
}

/**
 * My Booking Requests. Pending: waiting for a decision. Processed: a decision
 * was made (accepted or declined), or the request was cancelled or closed.
 * Accepted is not the same as completed: the trip or stay may still be ahead.
 */
export default function RequestsPage() {
  const { data, error } = useStaleGet<{ items: RequestRow[]; counts: { pending: number; processed: number } }>('/account/requests');
  const [tab, setTab] = useState<'PENDING' | 'PROCESSED'>('PENDING');
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'processed') setTab('PROCESSED');
  }, []);
  const shown = (data?.items ?? []).filter((item) => (tab === 'PENDING' ? item.state === 'PENDING' : item.state !== 'PENDING'));
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="My booking requests">
      {/* The account shell is not dark-ready yet (legacy cream ground), so this content keeps the light token set. */}
      <div data-theme="light" className="text-ds-ink">
      <PageNote>Requests you sent for trips, stays, tables and other services. A request is not a booking until it is accepted.</PageNote>
      <SegmentedTabs label="Requests" value={tab} onChange={setTab} className="w-full sm:w-fit" options={[{ value: 'PENDING', label: 'Pending', count: data?.counts.pending }, { value: 'PROCESSED', label: 'Processed', count: data?.counts.processed }]} />
      {!data ? (error ? <LoadError error={error} /> : <RecordListSkeleton />) : shown.length === 0 ? (
        <RecordEmpty
          title={data.items.length === 0 ? "You haven't submitted any booking requests." : tab === 'PENDING' ? 'No requests are waiting for a decision.' : 'No requests have been processed yet.'}
          links={data.items.length === 0 ? [{ href: '/travel', label: 'See trips' }, { href: '/experiences', label: 'Explore places' }] : undefined}
        />
      ) : (
        <RecordList>
          {shown.map((item) => (
            <li key={item.id}>
              <RecordRow
                image={item.image}
                kind={item.kindLabel}
                status={item.stateLabel}
                tone={statusTone(item.state)}
                title={item.title}
                href={item.href}
                lines={[
                  <>Submitted {shortDate(item.submittedAt)}</>,
                  item.requestedStart && <><DsIcon.calendar size={14} />Requested {dateRange(item.requestedStart, item.requestedEnd)}</>,
                  item.people ? <><DsIcon.people size={14} />{item.people} {item.people === 1 ? 'person' : 'people'}</> : null,
                  item.state === 'PENDING' && item.statusDetail && item.statusDetail !== 'New' && <>{item.statusDetail}</>,
                  item.decidedAt && item.state !== 'PENDING' && <>Decided {shortDate(item.decidedAt)}{item.decisionReason ? ` — ${item.decisionReason}` : ''}</>,
                  item.reference && <span className="text-ds-ink-faint">Ref {item.reference}</span>,
                ]}
                footer={item.result ? <Link href={item.result.href} className="text-[0.8125rem] font-semibold text-ds-primary-strong underline">{item.result.label}</Link> : undefined}
              />
            </li>
          ))}
        </RecordList>
      )}
      </div>
    </DashboardShell>
  );
}
