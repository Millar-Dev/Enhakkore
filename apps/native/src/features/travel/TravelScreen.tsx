import type { TripListing } from '@enhakkore/api-client';
import { Image } from 'expo-image';
import { sized } from '@/core/images';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WEBSITE_URL } from '@/core/config/env';
import { openLink } from '@/core/links';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { AccountButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { Segmented } from '../explore/Chips';
import { Badge } from '../experiences/ExperiencesScreen';
import { TRAVEL_TABS, cardDates, tripLength, leadPrice, tripWhatsApp, useSite, useTrips, type TravelTab } from './data';

/**
 * Travel, as on the website: Upcoming and Completed group trips, and a way to
 * plan a private trip. Every figure (dates, seats, prices) comes from the trip
 * itself; nothing is estimated here.
 */
export function TravelScreen() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const [tab, setTab] = useState<TravelTab>('upcoming');
  const trips = useTrips(tab);
  const site = useSite();
  const pull = usePullRefresh(trips.refetch);
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const privateWa = tripWhatsApp(site.data, null, 'privateTrip');
  const generalWa = tripWhatsApp(site.data, null, 'general');

  const header = (
    <View style={{ gap: t.space[4], marginBottom: t.space[2] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <Text variant="title" accessibilityRole="header">{tr('tabs.travel')}</Text>
          <Text tone="muted">{tr('travel.subtitle')}</Text>
        </View>
        <AccountButton />
      </View>
      <Segmented items={TRAVEL_TABS.map((k) => [k, tr(`travel.tab.${k}`)] as [TravelTab, string])} selected={tab} onSelect={setTab} label={tr('tabs.travel')} />
    </View>
  );

  const footer = (
    <View style={{ marginTop: t.space[4], borderRadius: 22, padding: t.space[5], gap: t.space[3], backgroundColor: t.colors.header }}>
      <Text variant="caption" weight="bold" style={{ color: t.colors.gradientStart, letterSpacing: 1.2 }}>{tr('travel.privateKicker').toUpperCase()}</Text>
      <Text variant="heading" weight="bold" style={{ color: 'white' }}>{tr('travel.privateTitle')}</Text>
      <Text style={{ color: 'rgba(255,255,255,0.8)' }}>{tr('travel.privateBody')}</Text>
      {privateWa ? <Button label={tr('travel.planOnWhatsApp')} onPress={() => void openLink(privateWa, router)} /> : null}
      <Button label={tr('travel.sendRequest')} variant="secondary" onPress={() => void WebBrowser.openBrowserAsync(`${WEBSITE_URL}/private-trips`)} />
    </View>
  );

  const list = trips.data?.items ?? [];
  let empty: ReactElement;
  if (trips.isPending) empty = <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />;
  else if (trips.isError && !trips.data)
    empty = (
      <Card>
        <Text>{tr('travel.error')}</Text>
        <Button label={tr('common.retry')} variant="secondary" onPress={() => void trips.refetch()} />
      </Card>
    );
  else
    empty = (
      <Card>
        <Text variant="heading">{tab === 'completed' ? tr('travel.emptyCompleted') : tr('travel.emptyUpcoming')}</Text>
        <Text tone="muted">{tr('travel.emptyBody')}</Text>
        {generalWa ? <Button label={tr('travel.messageUs')} variant="secondary" onPress={() => void openLink(generalWa, router)} /> : null}
      </Card>
    );

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <OfflineBanner />
      <FlatList
        data={list}
        keyExtractor={(trip) => trip.slug}
        contentContainerStyle={{ padding: t.space[4], gap: t.space[4] }}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={footer}
        renderItem={({ item }) => <TripCard trip={item} locale={locale} />}
        refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />}
        testID="travel-list"
      />
    </SafeAreaView>
  );
}

function TripCard({ trip, locale }: { trip: TripListing; locale: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const next = trip.nextDeparture;
  const dates = cardDates(trip, locale);
  const length = tripLength(tr, trip.durationDays, trip.durationNights);
  return (
    <Pressable
      onPress={() => router.push(`/travel/${encodeURIComponent(trip.slug)}`)}
      accessibilityRole="link"
      accessibilityLabel={[trip.title, dates, trip.destinationLabel].filter(Boolean).join('. ')}
      testID="trip-card"
      style={({ pressed }) => ({ borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, opacity: pressed ? 0.9 : 1 })}
    >
      <View style={{ width: '100%', aspectRatio: 16 / 9, backgroundColor: t.colors.surfaceRaised }}>
        {trip.heroImage ? <Image source={{ uri: sized(trip.heroImage, 430) }} style={{ width: '100%', height: '100%' }} contentFit="cover" transition={150} /> : null}
        <Badge label={trip.isPast ? tr('travel.completedTrip') : tr('travel.groupTrip')} style={{ position: 'absolute', left: 12, top: 12 }} />
      </View>
      <View style={{ padding: t.space[4], gap: 6 }}>
        <Text variant="heading" weight="bold">{trip.title}</Text>
        {dates ? <Text tone="muted">{`📅 ${dates} · ${length}`}</Text> : null}
        {trip.destinationLabel ? <Text tone="muted">{`📍 ${trip.destinationLabel}`}</Text> : null}
        {next ? <Text tone="muted">{`👥 ${tr('travel.seatsLeft', { count: next.seatsLeft })}`}</Text> : null}
        {!trip.isPast ? (
          <Text weight="bold">
            {`💳 ${leadPrice(trip, next)}`}
            <Text variant="caption" tone="muted">{` ${tr('travel.perPerson')}`}</Text>
          </Text>
        ) : null}
        <View style={{ marginTop: t.space[2], height: 44, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: trip.isPast ? 'transparent' : t.colors.highlight, borderWidth: trip.isPast ? 1 : 0, borderColor: t.colors.border }}>
          <Text weight="bold" style={{ color: trip.isPast ? t.colors.text : t.colors.onHighlight }}>{trip.isPast ? tr('travel.seeTrip') : tr('travel.viewPackage')}</Text>
        </View>
      </View>
    </Pressable>
  );
}
