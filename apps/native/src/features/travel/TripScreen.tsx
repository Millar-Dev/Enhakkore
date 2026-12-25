import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, Share, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WEBSITE_URL } from '@/core/config/env';
import { resolveImage } from '@/core/images';
import { openLink } from '@/core/links';
import { Button, Card, OfflineBanner, Text, useTheme, StatusShade } from '@/ui';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { Badge } from '../experiences/ExperiencesScreen';
import { extraDescription, tripLength, leadPrice, money, stageLabel, tripDates, tripWhatsApp, upcomingDepartures, useSite, useTrip } from './data';
import { TripCover } from './TripCover';

/**
 * One trip, as on the website's trip page: photos, the key facts, then
 * Overview, Itinerary, Package and Dates. "Join Trip" opens the in-app
 * application form; paying and sending the receipt follow on the booking page.
 */

type Tab = 'overview' | 'itinerary' | 'package' | 'dates';
const TABS: Tab[] = ['overview', 'itinerary', 'package', 'dates'];

export function TripScreen({ slug }: { slug: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<Tab>('overview');
  const [photoIndex, setPhotoIndex] = useState(0);
  const query = useTrip(slug);
  const site = useSite();
  const pull = usePullRefresh(query.refetch);
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const webUrl = `${WEBSITE_URL}/travel/${encodeURIComponent(slug)}`;

  const circle = (icon: 'chevron-back' | 'share-outline', label: string, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.92)' }}>
      <Ionicons name={icon} size={icon === 'chevron-back' ? 22 : 20} color="#17212b" />
    </Pressable>
  );
  const back = circle('chevron-back', tr('common.back'), () => (router.canGoBack() ? router.back() : router.replace('/travel')));

  const trip = query.data;
  if (!trip) {
    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
        <OfflineBanner />
        <View style={{ padding: t.space[4] }}>{back}</View>
        {query.isError ? (
          <Card style={{ margin: t.space[4] }}>
            <Text>{tr('travel.tripError')}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
          </Card>
        ) : (
          <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        )}
      </SafeAreaView>
    );
  }

  const upcoming = upcomingDepartures(trip.departures);
  const next = upcoming[0];
  const photos = [trip.heroImage, ...trip.galleryItems.map((g) => g.src)].map(resolveImage).filter((src, i, all): src is string => !!src && all.indexOf(src) === i);
  const wa = tripWhatsApp(site.data, trip.title);
  // A trip that has taken place shows "Past trip" only: a stage staff set before it ran ("Registration open") would contradict it.
  const stage = trip.isPast ? null : stageLabel(trip.stage);
  const length = tripLength(tr, trip.durationDays, trip.durationNights);
  const share = () => void Share.share({ message: `${trip.title}\n${webUrl}`, url: webUrl, title: trip.title });
  const join = () => router.push(`/travel/${encodeURIComponent(slug)}/apply` as never);
  const extra = extraDescription(trip.summary, trip.description);
  const facts = ([
    [tr('travel.fact.departsFrom'), trip.departureCity],
    [tr('travel.fact.meetingPoint'), trip.meetingPoint],
    [tr('travel.fact.group'), next ? tr('travel.places', { count: next.capacity }) : null],
    [tr('travel.fact.minimum'), trip.minParticipants ? tr('travel.travellers', { count: trip.minParticipants }) : null],
    [tr('travel.fact.maximum'), trip.maxParticipants ? tr('travel.travellers', { count: trip.maxParticipants }) : null],
    [tr('travel.fact.accommodation'), trip.accommodation],
    [tr('travel.fact.transport'), trip.transport],
  ] as [string, string | null][]).filter((f): f is [string, string] => !!f[1]);

  const heading = (text: string) => <Text variant="heading" weight="bold">{text}</Text>;
  const box = (children: ReactNode, tone: 'plain' | 'cream' | 'warn' = 'plain') => (
    <View style={{ borderRadius: 14, padding: t.space[4], gap: t.space[2], borderWidth: tone === 'plain' ? 1 : 0, borderColor: t.colors.border, backgroundColor: tone === 'cream' ? t.colors.surfaceRaised : tone === 'warn' ? t.colors.goldSoft : 'transparent' }}>{children}</View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }} testID="trip-page">
      <ScrollView stickyHeaderIndices={[2]} refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />} contentContainerStyle={{ paddingBottom: 96 }}>
        {/* Photos */}
        <View style={{ width, height: width * 0.66, backgroundColor: t.colors.surfaceRaised }}>
          {photos.length ? (
            <FlatList
              data={photos}
              keyExtractor={(src, i) => `${i}:${src}`}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(e) => setPhotoIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
              renderItem={({ item }) => (
                <View style={{ width, height: width * 0.66 }}>
                  <TripCover uri={item} slug={trip.slug} label={trip.destinationLabel} accessibilityLabel={trip.title} />
                </View>
              )}
            />
          ) : null}
          <SafeAreaView edges={['top']} style={{ position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: t.space[4], paddingTop: t.space[2] }}>
            {back}
            {circle('share-outline', tr('xp.share'), share)}
          </SafeAreaView>
          {photos.length > 1 ? (
            <View style={{ position: 'absolute', right: 12, bottom: 28, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, backgroundColor: 'rgba(0,0,0,0.6)' }}>
              <Text variant="caption" weight="semibold" style={{ color: 'white' }}>{`${photoIndex + 1} / ${photos.length}`}</Text>
            </View>
          ) : null}
        </View>

        {/* Key facts */}
        <View style={{ marginTop: -16, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: t.colors.background, paddingHorizontal: t.space[4], paddingTop: t.space[5], gap: t.space[2] }}>
          <OfflineBanner />
          <Text variant="title" accessibilityRole="header">{trip.title}</Text>
          {trip.subtitle ? <Text tone="muted">{trip.subtitle}</Text> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
            <Badge label={trip.isPast ? tr('travel.pastTrip') : tr('travel.groupTrip')} />
            {stage ? <Badge label={stage} gold /> : null}
          </View>
          {next ? <Text tone="muted">{`📅 ${tripDates(next.startDate, next.endDate, locale)} · ${length}`}</Text> : <Text tone="muted">{`🕒 ${length}`}</Text>}
          {trip.destinationLabel ? <Text tone="muted">{`📍 ${trip.destinationLabel}`}</Text> : null}
          {next ? <Text tone="muted">{`👥 ${tr('travel.seatsOf', { left: next.seatsLeft, total: next.capacity })}`}</Text> : null}
          {!trip.isPast ? (
            <Text variant="heading" weight="bold">
              {`💳 ${leadPrice(trip, next)}`}
              <Text variant="caption" tone="muted">{` ${tr('travel.perPerson')}`}</Text>
            </Text>
          ) : null}
        </View>

        {/* Tabs (sticky) */}
        <View style={{ flexDirection: 'row', backgroundColor: t.colors.background, borderBottomWidth: 1, borderBottomColor: t.colors.border, paddingHorizontal: t.space[2], marginTop: t.space[3] }} accessibilityRole="tablist">
          {TABS.map((key) => (
            <Pressable key={key} onPress={() => setTab(key)} accessibilityRole="tab" accessibilityState={{ selected: tab === key }} testID={`trip-tab-${key}`} style={{ flex: 1, alignItems: 'center', paddingVertical: t.space[3], borderBottomWidth: 2, borderBottomColor: tab === key ? t.colors.focus : 'transparent' }}>
              <Text variant="label" weight="semibold" tone={tab === key ? 'default' : 'muted'} numberOfLines={1} adjustsFontSizeToFit>{tr(`travel.tab.${key}`)}</Text>
            </Pressable>
          ))}
        </View>

        <View style={{ padding: t.space[4], gap: t.space[6] }}>
          {tab === 'overview' ? (
            <>
              <Text variant="heading" weight="regular">{trip.summary}</Text>
              {extra ? <Text>{extra}</Text> : null}
              {facts.length ? (
                <View style={{ borderRadius: 14, borderWidth: 1, borderColor: t.colors.border }}>
                  {facts.map(([label, value], i) => (
                    <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.space[3], paddingHorizontal: t.space[4], paddingVertical: t.space[3], borderTopWidth: i ? 1 : 0, borderTopColor: t.colors.border }}>
                      <Text tone="muted">{label}</Text>
                      <Text weight="semibold" style={{ flexShrink: 1, textAlign: 'right' }}>{value}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
              {trip.videoUrl ? <Button label={tr('travel.watchVideo')} variant="secondary" onPress={() => void openLink(trip.videoUrl!, router)} /> : null}
              {box(
                <>
                  <Text weight="bold">{`🔒 ${tr('travel.groupTitle')}`}</Text>
                  <Text tone="muted">{tr('travel.groupBody')}</Text>
                  <Button label={tr('travel.myTripGroups')} variant="secondary" full={false} onPress={() => router.push('/chats')} />
                </>,
                'cream',
              )}
            </>
          ) : null}

          {tab === 'itinerary' ? (
            trip.itinerary.length ? (
              trip.itinerary.map((day) => (
                <View key={day.dayNumber}>
                  {box(
                    <>
                      <Text variant="caption" weight="bold" style={{ color: t.colors.highlightText, letterSpacing: 1 }}>{`${tr('travel.day', { n: day.dayNumber })}${day.label ? ` · ${day.label}` : ''}`.toUpperCase()}</Text>
                      <Text variant="heading" weight="bold">{day.title}</Text>
                      {day.summary ? <Text tone="muted">{day.summary}</Text> : null}
                      {day.stops.map((stop) => (
                        <View key={stop.name} style={{ borderLeftWidth: 2, borderLeftColor: t.colors.border, paddingLeft: t.space[3], gap: 2 }}>
                          <Text weight="semibold">
                            {stop.name}
                            {stop.provisional ? <Text variant="caption" style={{ color: t.colors.highlightText }}>{`  ${tr('travel.toBeConfirmed')}`}</Text> : null}
                          </Text>
                          {stop.detail ? <Text variant="caption" tone="muted">{stop.detail}</Text> : null}
                        </View>
                      ))}
                      {day.accommodation ? <Text variant="caption" tone="muted">{tr('travel.overnight', { place: day.accommodation })}</Text> : null}
                    </>,
                  )}
                </View>
              ))
            ) : (
              <Text tone="muted">{tr('travel.noItinerary')}</Text>
            )
          ) : null}

          {tab === 'package' ? (
            <>
              {trip.includes.length ? box(<>{heading(tr('travel.included'))}{trip.includes.map((line) => <Text key={line}><Text style={{ color: t.colors.success }}>✓ </Text>{line}</Text>)}</>, 'cream') : null}
              {box(
                <>
                  {heading(tr('travel.notIncluded'))}
                  {trip.excludes.length ? trip.excludes.map((line) => <Text key={line}>{`— ${line}`}</Text>) : <Text tone="muted">{tr('travel.notIncludedEmpty')}</Text>}
                </>,
              )}
              {trip.toConfirm.length ? box(<><Text weight="bold" style={{ color: t.colors.highlightText }}>{tr('travel.stillConfirming')}</Text>{trip.toConfirm.map((line) => <Text key={line}>{line}</Text>)}</>, 'warn') : null}
              {trip.requirements.length ? <View style={{ gap: t.space[2] }}>{heading(tr('travel.whatToBring'))}{trip.requirements.map((line) => <Text key={line}>{`• ${line}`}</Text>)}</View> : null}
              {trip.cancellationPolicy ? <View style={{ gap: t.space[2] }}>{heading(tr('travel.cancellation'))}<Text>{trip.cancellationPolicy}</Text></View> : null}
            </>
          ) : null}

          {tab === 'dates' ? (
            <>
              {trip.isPast ? <Text tone="muted">{tr('travel.pastBody')}</Text> : null}
              {upcoming.map((d) => (
                <View key={d.id}>
                  {box(
                    <>
                      <Text weight="bold">{tripDates(d.startDate, d.endDate, locale)}</Text>
                      <Text tone="muted">{tr('travel.seatsOf', { left: d.seatsLeft, total: d.capacity })}</Text>
                      <Text weight="semibold">{`${money(d.price, trip.currency)} ${tr('travel.perPerson')}`}</Text>
                      {d.bookingDeadline ? <Text variant="caption" tone="muted">{tr('travel.applyBy', { date: new Date(d.bookingDeadline).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' }) })}</Text> : null}
                      {!d.bookable ? <Badge label={d.seatsLeft === 0 ? tr('travel.full') : tr('travel.closed')} /> : null}
                    </>,
                  )}
                </View>
              ))}
              {!trip.isPast ? (
                <View style={{ gap: t.space[1] }}>
                  {trip.priceTiers.filter((tier) => tier.currency !== trip.currency).map((tier) => (
                    <Text key={tier.label} tone="muted">{`${tier.label}: ${money(tier.amount, tier.currency)}`}</Text>
                  ))}
                  <Text variant="caption" tone="muted">{tr('travel.priceNote')}</Text>
                  {trip.depositAmount ? (
                    box(
                      <>
                        <Text weight="semibold">{tr('travel.deposit', { amount: money(trip.depositAmount, trip.currency) })}</Text>
                        <Text tone="muted">{tr('travel.balance', { amount: money(Math.max(0, (next?.price ?? trip.basePrice) - trip.depositAmount), trip.currency) })}</Text>
                      </>,
                      'warn',
                    )
                  ) : null}
                  {trip.paymentInstructions ? <Text tone="muted">{trip.paymentInstructions}</Text> : null}
                  <Text variant="caption" tone="muted">{tr('travel.paymentNote')}</Text>
                </View>
              ) : null}
            </>
          ) : null}
        </View>
      </ScrollView>

      {/* The two actions always within reach, as on the website. */}
      <SafeAreaView edges={['bottom']} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: t.space[2], paddingHorizontal: t.space[4], paddingTop: t.space[3], paddingBottom: t.space[3], borderTopWidth: 1, borderTopColor: t.colors.border, backgroundColor: t.colors.background }}>
        {!trip.isPast ? (
          <View style={{ flex: 1 }}>
            <Button label={tr('travel.joinTrip')} onPress={join} />
          </View>
        ) : null}
        {wa ? (
          <View style={{ flex: trip.isPast ? 1 : undefined }}>
            <Pressable onPress={() => void openLink(wa, router)} accessibilityRole="link" accessibilityLabel={tr('travel.whatsapp')} style={{ height: 48, paddingHorizontal: t.space[5], borderRadius: 999, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1f9d55' }}>
              <Ionicons name="logo-whatsapp" size={18} color="white" />
              <Text weight="bold" style={{ color: 'white' }}>{trip.isPast ? tr('travel.askWhatsApp') : tr('travel.whatsapp')}</Text>
            </Pressable>
          </View>
        ) : null}
      </SafeAreaView>
      <StatusShade />
    </View>
  );
}
