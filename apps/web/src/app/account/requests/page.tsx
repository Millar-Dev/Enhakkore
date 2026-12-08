'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { CardGrid, EmptyNote, FilterTabs, Loading, RecordCard, dateRange, shortDate, toneFor } from '@/components/account/RecordCards';
import { useApi } from '@/lib/useApi';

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
  const { data, error } = useApi<{ items: RequestRow[]; counts: { pending: number; processed: number } }>('/account/requests');
  const [tab, setTab] = useState<'PENDING' | 'PROCESSED'>('PENDING');
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'processed') setTab('PROCESSED');
  }, []);
  const shown = (data?.items ?? []).filter((item) => (tab === 'PENDING' ? item.state === 'PENDING' : item.state !== 'PENDING'));
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="My booking requests">
      <p className="mb-4 max-w-2xl text-sm text-ink-muted">Requests you sent for trips, stays, tables and other services. A request is not a booking until it is accepted.</p>
      <FilterTabs value={tab} onChange={setTab} tabs={[{ key: 'PENDING', label: 'Pending', count: data?.counts.pending }, { key: 'PROCESSED', label: 'Processed', count: data?.counts.processed }]} />
      {!data ? <Loading error={error} /> : shown.length === 0 ? (
        <EmptyNote
          text={data.items.length === 0 ? "You haven't submitted any booking requests." : tab === 'PENDING' ? 'No requests are waiting for a decision.' : 'No requests have been processed yet.'}
          links={data.items.length === 0 ? [{ href: '/travel', label: 'See trips' }, { href: '/experiences', label: 'Explore places' }] : undefined}
        />
      ) : (
        <CardGrid>
          {shown.map((item) => (
            <li key={item.id}>
              <RecordCard
                image={item.image}
                kind={item.kindLabel}
                status={item.stateLabel}
                tone={toneFor(item.state)}
                title={item.title}
                href={item.href}
                lines={[
                  <span>🗓️ Submitted {shortDate(item.submittedAt)}</span>,
                  item.requestedStart && <span>📅 Requested {dateRange(item.requestedStart, item.requestedEnd)}</span>,
                  item.people ? <span>👥 {item.people} {item.people === 1 ? 'person' : 'people'}</span> : null,
                  item.state === 'PENDING' && item.statusDetail && item.statusDetail !== 'New' && <span className="text-xs text-ink-muted">{item.statusDetail}</span>,
                  item.decidedAt && item.state !== 'PENDING' && <span className="text-xs text-ink-muted">Decided {shortDate(item.decidedAt)}{item.decisionReason ? ` — ${item.decisionReason}` : ''}</span>,
                  item.reference && <span className="text-xs text-ink-faint">Ref {item.reference}</span>,
                ]}
                footer={item.result ? <Link href={item.result.href} className="text-sm font-bold text-acacia-700 underline">{item.result.label}</Link> : undefined}
              />
            </li>
          ))}
        </CardGrid>
      )}
    </DashboardShell>
  );
}
