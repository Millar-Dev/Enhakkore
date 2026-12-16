import type { TripListing } from '@enhakkore/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, View, useWindowDimensions } from 'react-native';
import { api } from '@/core/api';
import { openLink } from '@/core/links';
import { useOnline } from '@/core/net/useOnline';
import { useSession } from '@/core/session/SessionProvider';
import { EmptyState, ErrorState, Screen, ScreenHeader, SegmentedTabs, useGutter, usePullRefresh, useRefreshControl, useTheme } from '@/ui';
import { useSavedIds, useToggleSaved } from '../explore/data';
import { TRAVEL_TABS, tripWhatsApp, useSite, useTrips, type TravelTab } from './data';
import { PrivateTripCard } from './PrivateTripCard';
import { TravelSkeleton } from './TravelSkeleton';
import { TripCard, type TripCardFavourite } from './TripCard';
import { TripCarousel } from './TripCarousel';
import { TripMemoryCard } from './TripMemoryCard';

/**
 * Travel, as on the website: Upcoming and Completed group trips, and a way to
 * plan a private trip. Every figure (dates, seats, prices) comes from the trip
 * itself; nothing is estimated here.
 */
export function TravelScreen() {
  const { t: tr } = useTranslation();
  return (
    <Screen tabRoot variant="list" testID="travel-screen" header={<ScreenHeader variant="large" title={tr('tabs.travel')} subtitle={tr('travel.subtitle')} testID="travel-header" />}>
      <TravelList />
    </Screen>
  );
}

type Row =
  | { key: string; kind: 'tabs' | 'loading' | 'error' | 'empty' | 'carousel' | 'private' }
  | { key: string; kind: 'memory'; trip: TripListing; index: number };

/** Both lists load from the start, so switching between Upcoming and Completed is instant. */
function TravelList() {
  const t = useTheme();
  const gutter = useGutter();
  const { t: tr, i18n } = useTranslation();
  const screen = useWindowDimensions();
  const online = useOnline();
  const { status } = useSession();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<TravelTab>('upcoming');
  const upcoming = useTrips('upcoming');
  const completed = useTrips('completed');
  const trips = tab === 'completed' ? completed : upcoming;
  const site = useSite();
  const saved = useSavedIds();
  const toggle = useToggleSaved();
  const pull = usePullRefresh(trips.refetch);
  const refreshControl = useRefreshControl(pull);
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const privateWa = tripWhatsApp(site.data, null, 'privateTrip');
  const generalWa = tripWhatsApp(site.data, null, 'general');
  // The list's own width: the screen, or the centred column on a wide screen.
  const listWidth = Math.min(screen.width, t.layout.maxContent + gutter * 2) - gutter * 2;

  const items: TripListing[] = Array.isArray(trips.data?.items) ? trips.data.items : [];
  const hasUpcoming = Array.isArray(upcoming.data?.items) && upcoming.data.items.length > 0;
  const savedIds = Array.isArray(saved.data) ? saved.data : [];

  const open = (trip: TripListing) => router.push(`/travel/${encodeURIComponent(trip.slug)}`);
  // The trip page starts loading as the finger lands; it opens on the same cached query.
  const warm = (trip: TripListing) =>
    void queryClient.prefetchQuery({ queryKey: ['travel', 'trip', trip.slug], queryFn: () => api.travel.trip(trip.slug), staleTime: 2 * 60_000 });
  const favourite = (trip: TripListing): TripCardFavourite | undefined => {
    const id = trip.id;
    if (status !== 'signedIn' || !id) return undefined;
    return { saved: savedIds.includes(`TRIP:${id}`), onToggle: () => toggle.mutate({ type: 'TRIP', id }) };
  };

  const rows: Row[] = [{ key: 'tabs', kind: 'tabs' }];
  // A skeleton only with nothing saved: a refetch keeps the cards on screen.
  if (!trips.data && trips.isPending) rows.push({ key: `loading-${tab}`, kind: 'loading' });
  else if (!trips.data && trips.isError) rows.push({ key: `error-${tab}`, kind: 'error' });
  else if (!items.length) rows.push({ key: `empty-${tab}`, kind: 'empty' });
  else if (tab === 'upcoming') rows.push({ key: 'carousel', kind: 'carousel' });
  else items.forEach((trip, index) => rows.push({ key: `trip-${trip.slug}`, kind: 'memory', trip, index }));
  rows.push({ key: 'private', kind: 'private' });

  const renderRow = ({ item: row }: { item: Row }): ReactElement => {
    switch (row.kind) {
      case 'tabs':
        return (
          <SegmentedTabs
            label={tr('tabs.travel')}
            items={TRAVEL_TABS.map((key) => ({ key, label: tr(`travel.tab.${key}`) }))}
            selected={tab}
            onSelect={setTab}
            testID="travel-tabs"
          />
        );
      case 'loading':
        return (
          <View style={{ marginTop: t.space[4] }}>
            <TravelSkeleton kind={tab} width={listWidth} />
          </View>
        );
      case 'error':
        return (
          <ErrorState
            body={online ? tr('travel.error') : undefined}
            offline={!online}
            onRetry={() => void trips.refetch()}
            retrying={trips.isFetching}
            testID="travel-error"
            style={{ marginTop: t.space[2] }}
          />
        );
      case 'empty':
        return tab === 'completed' ? (
          <EmptyState
            icon="images"
            title={tr('travel.emptyCompleted')}
            body={tr('travel.emptyCompletedBody')}
            // Only when there is something to see there.
            action={hasUpcoming ? { label: tr('travel.seeUpcoming'), onPress: () => setTab('upcoming'), variant: 'secondary', testID: 'travel-see-upcoming' } : undefined}
            testID="travel-empty"
            style={{ marginTop: t.space[2] }}
          />
        ) : (
          <EmptyState
            icon="plane"
            title={tr('travel.emptyUpcoming')}
            body={tr('travel.emptyBody')}
            action={generalWa ? { label: tr('travel.messageUs'), onPress: () => void openLink(generalWa, router), variant: 'secondary', testID: 'travel-message-us' } : undefined}
            testID="travel-empty"
            style={{ marginTop: t.space[2] }}
          />
        );
      case 'carousel':
        return (
          <View style={{ marginTop: t.space[4] }}>
            <TripCarousel
              items={items}
              keyOf={(trip) => trip.slug}
              renderCard={(trip, { index, width, details }) => (
                <TripCard
                  trip={trip}
                  width={width}
                  locale={locale}
                  onPress={() => open(trip)}
                  onPressIn={() => warm(trip)}
                  favourite={favourite(trip)}
                  priority={index === 0 ? 'high' : 'normal'}
                  detailsMinHeight={details.minHeight}
                  onDetailsLayout={details.onLayout}
                />
              )}
            />
          </View>
        );
      case 'memory':
        return (
          <View style={{ marginTop: t.space[4] }}>
            <TripMemoryCard
              trip={row.trip}
              width={listWidth}
              locale={locale}
              onPress={() => open(row.trip)}
              onPressIn={() => warm(row.trip)}
              priority={row.index === 0 ? 'high' : 'normal'}
            />
          </View>
        );
      case 'private':
        return (
          <View style={{ marginTop: t.space[6] }}>
            <PrivateTripCard onRequest={() => router.push('/private-trips' as never)} onWhatsApp={privateWa ? () => void openLink(privateWa, router) : undefined} />
          </View>
        );
    }
  };

  return (
    <FlatList
      testID="travel-list"
      data={rows}
      keyExtractor={(row) => row.key}
      renderItem={renderRow}
      refreshControl={refreshControl}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: t.space[2], paddingBottom: t.space[10] }}
    />
  );
}
