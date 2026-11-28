'use client';

import { useState } from 'react';
import { PASS_STATUS_LABELS } from '@enhakkore/shared';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { CardGrid, EmptyNote, FilterTabs, Loading, RecordCard, toneFor } from '@/components/account/RecordCards';
import { passDate, type PassView } from '@/components/public/PassCard';
import { useApi } from '@/lib/useApi';

const KIND: Record<string, string> = { EVENT: 'Event pass', ACTIVITY: 'Activity pass', TRIP: 'Trip pass', PLACE: 'Reservation pass', TOURNAMENT: 'Tournament pass' };

/** My Passes: only passes actually issued — the organiser decides whether a listing needs one. */
export default function PassesPage() {
  const { data, error } = useApi<{ items: (PassView & { image: string | null })[] }>('/passes/mine');
  const [tab, setTab] = useState<'ALL' | 'UPCOMING' | 'USED'>('ALL');
  const items = data?.items ?? [];
  const upcoming = items.filter((pass) => pass.status === 'VALID');
  const used = items.filter((pass) => pass.status === 'CHECKED_IN');
  const shown = tab === 'ALL' ? items : tab === 'UPCOMING' ? upcoming : used;
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="My passes">
      <p className="mb-4 max-w-2xl text-sm text-ink-muted">Passes and tickets issued to you for confirmed events, activities, trips and reservations that use entry control. Open one to show its QR code at the entrance.</p>
      <FilterTabs value={tab} onChange={setTab} tabs={[{ key: 'ALL', label: 'All', count: items.length }, { key: 'UPCOMING', label: 'Upcoming', count: upcoming.length }, { key: 'USED', label: 'Used', count: used.length }]} />
      {!data ? <Loading error={error} /> : shown.length === 0 ? (
        <EmptyNote text={items.length ? 'Nothing in this filter.' : "You don't have any passes yet."} links={items.length ? undefined : [{ href: '/discovery', label: 'Discover' }, { href: '/travel', label: 'See trips' }]} />
      ) : (
        <CardGrid>
          {shown.map((pass) => (
            <li key={pass.id}>
              <RecordCard
                image={pass.image}
                kind={KIND[pass.listingType] ?? 'Pass'}
                status={pass.status === 'VALID' ? 'Upcoming' : pass.status === 'CHECKED_IN' ? 'Used' : PASS_STATUS_LABELS[pass.status] ?? pass.status}
                tone={toneFor(pass.status === 'CHECKED_IN' ? 'USED' : pass.status === 'VALID' ? 'UPCOMING' : pass.status)}
                title={pass.title}
                href={`/account/passes/${pass.reference}`}
                action="View pass"
                lines={[<span>📅 {passDate(pass.startsAt)}</span>, pass.location && <span>📍 {pass.location}</span>, <span className="text-xs text-ink-faint">{pass.verification === 'QR' ? 'QR pass' : 'Checked by name'} · {pass.reference}</span>]}
              />
            </li>
          ))}
        </CardGrid>
      )}
    </DashboardShell>
  );
}
