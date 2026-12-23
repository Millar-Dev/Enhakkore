import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { moneyBackOpen } from '@enhakkore/shared';
import { useTranslation } from 'react-i18next';
import { api } from '@/core/api';
import { Button } from '@/ui';
import {
  REQUEST_TABS,
  RESERVATION_TABS,
  TRIP_TABS,
  type RequestTab,
  type ReservationTab,
  type TripTab,
  dateRange,
  moneyBackText,
  outstanding,
  requestsFor,
  reservationsFor,
  toneFor,
  tripsFor,
} from './data';
import { BookingCard, TabbedList, openPath } from './parts';

/** Translated state label, falling back to the server's own words. */
function useStateLabel() {
  const { t: tr } = useTranslation();
  return (state: string, fallback: string) => tr(`bookings.state.${state}`, { defaultValue: fallback });
}

/** My Trips: accepted trip bookings. Payment and receipts open the website's booking page. */
export function MyTripsScreen() {
  const { t: tr, i18n } = useTranslation();
  const label = useStateLabel();
  const [tab, setTab] = useState<TripTab>('upcoming');
  const query = useQuery({ queryKey: ['bookings', 'trips'], queryFn: () => api.bookings.trips() });
  const rows = query.data?.items ?? [];
  return (
    <TabbedList testID="my-trips-screen" title={tr('bookings.trips.title')} tabs={TRIP_TABS} tab={tab} onTab={setTab} count={(k) => (query.data ? tripsFor(rows, k).length : null)} query={query} empty={tr(`bookings.trips.empty.${tab}`)}>
      {tripsFor(rows, tab).map((r) => {
        const due = outstanding(r);
        const awaiting = r.status === 'PENDING_PAYMENT';
        return (
          <BookingCard
            key={r.reference}
            image={r.image}
            title={r.title}
            lines={[r.destination, dateRange(r.startDate, r.endDate, i18n.language), tr('bookings.travellers', { count: r.travellers }), tr('bookings.reference', { ref: r.reference })]}
            state={awaiting ? tr('bookings.state.AWAITING_PAYMENT') : label(r.phase === 'UPCOMING' ? 'CONFIRMED' : r.phase, r.statusLabel)}
            tone={awaiting ? 'default' : toneFor(r.phase === 'UPCOMING' ? 'CONFIRMED' : r.phase)}
            note={due ? tr('bookings.outstanding', { amount: due }) : moneyBackOpen(r.moneyBack) ? moneyBackText(r.moneyBack, i18n.language).join(' ') : null}
            onPress={() => openPath(r.tripHref)}
            testID={`trip-${r.reference}`}
          >
            <Button label={due ? tr('bookings.trips.payOrReceipt') : tr('bookings.trips.details')} variant={due ? 'primary' : 'secondary'} onPress={() => openPath(r.href)} />
          </BookingCard>
        );
      })}
    </TabbedList>
  );
}

/** My Reservations: hotel, restaurant, venue and place requests the team confirms. */
export function ReservationsScreen() {
  const { t: tr, i18n } = useTranslation();
  const label = useStateLabel();
  const [tab, setTab] = useState<ReservationTab>('active');
  const query = useQuery({ queryKey: ['bookings', 'reservations'], queryFn: () => api.bookings.reservations() });
  const rows = query.data?.items ?? [];
  return (
    <TabbedList testID="reservations-screen" title={tr('bookings.reservations.title')} tabs={RESERVATION_TABS} tab={tab} onTab={setTab} count={(k) => (query.data ? reservationsFor(rows, k).length : null)} query={query} empty={tr(`bookings.reservations.empty.${tab}`)}>
      {reservationsFor(rows, tab).map((r) => (
        <BookingCard
          key={r.reference}
          image={r.image}
          title={r.title}
          lines={[
            [tr(`bookings.kind.${r.type}`, { defaultValue: r.typeLabel }), r.location].filter(Boolean).join(' · '),
            [dateRange(r.startDate, r.endDate, i18n.language), r.time].filter(Boolean).join(' · ') || null,
            r.guests ? tr('bookings.guests', { count: r.guests }) : null,
            tr('bookings.reference', { ref: r.reference }),
          ]}
          state={label(r.state, r.statusLabel)}
          tone={toneFor(r.state)}
          note={r.decisionReason}
          onPress={r.listingHref ? () => openPath(r.listingHref) : undefined}
          testID={`reservation-${r.reference}`}
        />
      ))}
    </TabbedList>
  );
}

/** My Booking Requests: everything asked for, waiting or answered. */
export function RequestsScreen() {
  const { t: tr, i18n } = useTranslation();
  const label = useStateLabel();
  const [tab, setTab] = useState<RequestTab>('pending');
  const query = useQuery({ queryKey: ['bookings', 'requests'], queryFn: () => api.bookings.requests() });
  const rows = query.data?.items ?? [];
  return (
    <TabbedList testID="requests-screen" title={tr('bookings.requests.title')} tabs={REQUEST_TABS} tab={tab} onTab={setTab} count={(k) => (query.data ? query.data.counts[k] : null)} query={query} empty={tr(`bookings.requests.empty.${tab}`)}>
      {requestsFor(rows, tab).map((r) => (
        <BookingCard
          key={r.id}
          image={r.image}
          title={r.title}
          lines={[
            [tr(`bookings.kind.${r.kind}`, { defaultValue: r.kindLabel }), r.location].filter(Boolean).join(' · '),
            dateRange(r.requestedStart, r.requestedEnd, i18n.language),
            r.people ? tr('bookings.people', { count: r.people }) : null,
            tr('bookings.sent', { date: new Date(r.submittedAt).toLocaleDateString(i18n.language, { day: 'numeric', month: 'long', year: 'numeric' }) }),
          ]}
          state={label(r.state, r.stateLabel)}
          tone={toneFor(r.state)}
          note={r.decisionReason}
          onPress={() => openPath(r.href)}
          testID={`request-${r.id}`}
        >
          {r.result ? <Button label={r.result.href === '/account/trips' ? tr('bookings.requests.seeTrips') : tr('bookings.requests.seeReservations')} variant="secondary" onPress={() => openPath(r.result!.href)} /> : null}
        </BookingCard>
      ))}
    </TabbedList>
  );
}
