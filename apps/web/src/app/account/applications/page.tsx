'use client';

import { useEffect, useState } from 'react';
import { APPLICATION_STATUS_LABELS, formatMoney } from '@enhakkore/shared';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { tripDates } from '@/components/public/listings';
import { SegmentedTabs } from '@/components/ds/Chip';
import { DsIcon } from '@/components/ds/icons';
import { PageNote, RecordEmpty, RecordList, RecordListSkeleton, RecordRow, statusTone } from '@/components/travel/Account';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

const PAYMENT_LABELS: Record<string, string> = { AWAITING_PAYMENT: 'Awaiting payment', RECEIPT_SUBMITTED: 'Receipt submitted', UNDER_VERIFICATION: 'Under verification', APPROVED: 'Payment approved', REJECTED: 'Payment rejected', REFUNDED: 'Refunded', CANCELLED: 'Cancelled' };

interface Row {
  reference: string;
  status: string;
  paymentStatus?: string;
  travellers: number;
  totalAmount: number;
  amountPaid: number;
  currency: string;
  trip: { title: string; slug: string };
  departure: { startDate: string; endDate: string };
}

type Phase = 'UPCOMING' | 'ACTIVE' | 'COMPLETED' | 'PAYMENTS';
function phaseOf(row: Row): Exclude<Phase, 'PAYMENTS'> {
  const now = Date.now();
  if (['CANCELLED', 'DECLINED', 'COMPLETED', 'WITHDRAWN'].includes(row.status) || new Date(row.departure.endDate).getTime() < now) return 'COMPLETED';
  if (new Date(row.departure.startDate).getTime() <= now) return 'ACTIVE';
  return 'UPCOMING';
}

/** Last list per member for this tab: a revisit shows it at once while the same request refreshes it. */
const memory = new Map<string, Row[]>();

/** My Trips: upcoming, active (travelling now) and completed — and My Trip Payments. */
export default function ApplicationsPage() {
  const { user } = useSession();
  const [all, setAll] = useState<Row[] | null>(null);
  const [phase, setPhase] = useState<Phase>('UPCOMING');
  useEffect(() => {
    if (user && memory.has(user.id)) setAll((current) => current ?? memory.get(user.id)!);
  }, [user]);
  useEffect(() => {
    api.get<Row[]>('/community/applications').then((rows) => { if (user) memory.set(user.id, rows); setAll(rows); }).catch(() => setAll([]));
    if (new URLSearchParams(window.location.search).get('view') === 'payments') setPhase('PAYMENTS');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- one request on arrival, as before
  const rows = all === null ? null : phase === 'PAYMENTS' ? all.filter((row) => row.status !== 'CANCELLED') : all.filter((row) => phaseOf(row) === phase);
  const count = (key: Exclude<Phase, 'PAYMENTS'>) => (all ? all.filter((row) => phaseOf(row) === key).length : undefined);
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title={phase === 'PAYMENTS' ? 'My Trip Payments' : 'My Trips'}>
      {/* The account shell is not dark-ready yet (legacy cream ground), so this content keeps the light token set. */}
      <div data-theme="light" className="text-ds-ink">
      <SegmentedTabs
        label="Trips"
        value={phase}
        onChange={setPhase}
        className="mb-4 w-full sm:w-fit"
        options={[{ value: 'UPCOMING', label: 'Upcoming', count: count('UPCOMING') }, { value: 'ACTIVE', label: 'Active', count: count('ACTIVE') }, { value: 'COMPLETED', label: 'Completed', count: count('COMPLETED') }, { value: 'PAYMENTS', label: 'Payments' }]}
      />
      {phase === 'PAYMENTS' && <PageNote>Open a trip to see the price, deposit, balance, payment methods and your receipts. A receipt is checked by the team before a payment is approved.</PageNote>}
      {rows === null ? (
        <RecordListSkeleton />
      ) : rows.length === 0 ? (
        <RecordEmpty title={phase === 'COMPLETED' ? 'No completed trips yet' : phase === 'ACTIVE' ? 'No trip in progress' : 'No upcoming trips'} links={[{ href: '/travel', label: 'See upcoming trips' }]} />
      ) : (
        <RecordList>
          {rows.map((row) => (
            <li key={row.reference}>
              <RecordRow
                href={`/account/applications/${row.reference}`}
                kind={row.reference}
                status={APPLICATION_STATUS_LABELS[row.status] ?? row.status}
                tone={statusTone(row.status)}
                title={row.trip.title}
                lines={[
                  <><DsIcon.calendar size={14} />{tripDates(row.departure.startDate, row.departure.endDate)}</>,
                  <><DsIcon.people size={14} />{row.travellers} traveller{row.travellers === 1 ? '' : 's'}</>,
                  row.paymentStatus && <>Payment: {PAYMENT_LABELS[row.paymentStatus] ?? row.paymentStatus}</>,
                  <span className="font-semibold text-ds-ink">Paid {formatMoney({ amount: row.amountPaid, currency: row.currency })} of {formatMoney({ amount: row.totalAmount, currency: row.currency })}</span>,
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
