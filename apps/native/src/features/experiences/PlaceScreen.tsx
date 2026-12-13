import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import * as WebBrowser from 'expo-web-browser';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, Share, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WEBSITE_URL } from '@/core/config/env';
import { openLink } from '@/core/links';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { Badge } from './ExperiencesScreen';
import { hoursOf, mediaOf, offersOf, socialsOf, usePlace, whereOf, youTubeThumb } from './data';
import { usePullRefresh } from '@/ui/usePullRefresh';

/**
 * One place, as on the website's place page: photos, then Overview, Media,
 * Our Visit and Contact. Only what the place's own record says is shown.
 * Writing a review and reporting a place open the website page.
 */

type Tab = 'overview' | 'media' | 'visit' | 'contact';
const TABS: Tab[] = ['overview', 'media', 'visit', 'contact'];

const str = (x: unknown): string => (typeof x === 'string' ? x : typeof x === 'number' ? String(x) : '');

export function PlaceScreen({ slug, initialTab }: { slug: string; initialTab?: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<Tab>(TABS.find((x) => x === initialTab) ?? 'overview');
  const [photoIndex, setPhotoIndex] = useState(0);
  const query = usePlace(slug);
  const pull = usePullRefresh(query.refetch);
  const webUrl = `${WEBSITE_URL}/experiences/places/${encodeURIComponent(slug)}`;
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';

  const back = (
    <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/experiences'))} accessibilityRole="button" accessibilityLabel={tr('common.back')} hitSlop={8} style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.92)' }}>
      <Ionicons name="chevron-back" size={22} color="#17212b" />
    </Pressable>
  );

  if (!query.data) {
    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
        <OfflineBanner />
        <View style={{ padding: t.space[4] }}>{back}</View>
        {query.isError ? (
          <Card style={{ margin: t.space[4] }}>
            <Text>{tr('xp.placeError')}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
          </Card>
        ) : (
          <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        )}
      </SafeAreaView>
    );
  }

  const data = query.data;
  const place = data.place;
  const name = place.name;
  const { photos, videos } = mediaOf(data);
  const offers = offersOf(place);
  const hours = hoursOf(place);
  const socials = socialsOf(place);
  const where = whereOf(place);
  const category = place.category && typeof place.category === 'object' ? str((place.category as { name?: unknown }).name) : '';
  const details = (place.details && typeof place.details === 'object' ? place.details : {}) as Record<string, unknown>;
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((v) => typeof v === 'string' && v).join(', ') : '');
  const facts = [
    [tr('xp.fact.price'), str(place.priceRange)],
    [tr('xp.fact.cuisine'), list(details.cuisines)],
    [tr('xp.fact.meals'), list(details.meals)],
    [tr('xp.fact.music'), str(details.music)],
    [tr('xp.fact.entry'), str(details.entryFee)],
    [tr('xp.fact.age'), str(details.ageLimit)],
    [tr('xp.fact.dress'), str(details.dressCode)],
    [tr('xp.fact.events'), list(details.eventTypes)],
    [tr('xp.fact.bestTime'), str(details.bestTime)],
  ].filter(([, v]) => v);
  const visitedAt = str(place.visitedAt);
  const day = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  };
  const share = () => void Share.share({ message: `${name} — ${webUrl}`, url: webUrl, title: name });

  const heading = (text: string) => <Text variant="heading" accessibilityRole="header">{text}</Text>;
  const row = (icon: ReactNode, label: string, onPress: () => void, testID?: string) => (
    <Pressable onPress={onPress} accessibilityRole="link" testID={testID} style={({ pressed }) => ({ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingHorizontal: t.space[4], borderRadius: 14, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, opacity: pressed ? 0.8 : 1 })}>
      {icon}
      <Text weight="semibold" style={{ flex: 1 }} numberOfLines={2}>{label}</Text>
    </Pressable>
  );
  const external = (url: string) => void openLink(url, router);
  // The website's own page (review form, report): always the browser, never this screen again.
  const onWebsite = (url: string) => void WebBrowser.openBrowserAsync(url);

  const phone = str(place.phone);
  const whatsapp = str(place.whatsapp);
  const email = str(place.email);
  const website = str(place.website);
  const address = str(place.address);
  const hasContact = !!(phone || whatsapp || email || website || socials.length || address);

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }} testID="place-profile">
      <ScrollView stickyHeaderIndices={[2]} refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />}>
        {/* Photos */}
        <View style={{ width, height: width * 0.78, backgroundColor: t.colors.surfaceRaised }}>
          {photos.length ? (
            <FlatList
              data={photos}
              keyExtractor={(src, i) => `${i}:${src}`}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(e) => setPhotoIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
              renderItem={({ item }) => <Image source={{ uri: item }} style={{ width, height: width * 0.78 }} contentFit="cover" transition={150} accessibilityLabel={name} />}
            />
          ) : (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Text variant="display">📍</Text></View>
          )}
          <SafeAreaView edges={['top']} style={{ position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: t.space[4], paddingTop: t.space[2] }}>
            {back}
            <Pressable onPress={share} accessibilityRole="button" accessibilityLabel={tr('xp.share')} hitSlop={8} style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.92)' }}>
              <Ionicons name="share-outline" size={20} color="#17212b" />
            </Pressable>
          </SafeAreaView>
          {photos.length > 1 ? (
            <View style={{ position: 'absolute', right: 12, bottom: 28, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, backgroundColor: 'rgba(0,0,0,0.6)' }}>
              <Text variant="caption" weight="semibold" style={{ color: 'white' }}>{`${photoIndex + 1} / ${photos.length}`}</Text>
            </View>
          ) : null}
        </View>

        {/* Title */}
        <View style={{ marginTop: -16, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: t.colors.background, paddingHorizontal: t.space[4], paddingTop: t.space[5], gap: t.space[2] }}>
          <OfflineBanner />
          {data.photoSource === 'GOOGLE' ? <Text variant="caption" tone="muted">{`${tr('xp.photosGoogle')}${data.photoCredits?.length ? ` · ${data.photoCredits.slice(0, 4).map((c) => c.name).join(', ')}` : ''}`}</Text> : null}
          <Text variant="title" accessibilityRole="header">{name}</Text>
          {category || where ? <Text tone="muted">{[category, where].filter(Boolean).join(' · ')}</Text> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
            {visitedAt ? <Badge label={`★ ${tr('xp.visitedBy')}`} /> : null}
            {place.sponsored ? <Badge label={tr('xp.paid')} gold /> : null}
            {place.infoSource === 'VERIFIED' ? <Badge label={`✓ ${tr('xp.verified')}`} /> : null}
            {data.rating ? <Text variant="label" weight="bold">{`★ ${data.rating.average} · ${tr('xp.reviews', { count: data.rating.count })}`}</Text> : null}
          </View>
          {place.sponsored ? <Text variant="caption" tone="muted">{tr('xp.sponsoredNote')}</Text> : null}
        </View>

        {/* Tabs (sticky) */}
        <View style={{ flexDirection: 'row', backgroundColor: t.colors.background, borderBottomWidth: 1, borderBottomColor: t.colors.border, paddingHorizontal: t.space[2], marginTop: t.space[3] }} accessibilityRole="tablist">
          {TABS.map((key) => (
            <Pressable key={key} onPress={() => setTab(key)} accessibilityRole="tab" accessibilityState={{ selected: tab === key }} testID={`place-tab-${key}`} style={{ flex: 1, alignItems: 'center', paddingVertical: t.space[3], borderBottomWidth: 2, borderBottomColor: tab === key ? '#b8862b' : 'transparent' }}>
              <Text variant="label" weight="semibold" tone={tab === key ? 'default' : 'muted'} numberOfLines={1} adjustsFontSizeToFit>
                {tr(`xp.tab.${key}`)}{key === 'media' && photos.length + videos.length ? ` ${photos.length + videos.length}` : ''}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={{ padding: t.space[4], gap: t.space[6], paddingBottom: t.space[10] }}>
          {tab === 'overview' ? (
            <>
              {str(place.summary) ? <Text variant="heading" weight="regular">{str(place.summary)}</Text> : null}
              {str(place.description) ? <Text>{str(place.description)}</Text> : null}
              {place.infoSource !== 'VERIFIED' ? (
                <View style={{ borderRadius: 14, padding: t.space[4], backgroundColor: t.colors.surfaceRaised }}>
                  <Text variant="label" tone="muted">{place.infoSource === 'BUSINESS_SUBMITTED' ? tr('xp.byBusiness') : tr('xp.unverified')}</Text>
                </View>
              ) : null}
              {offers.length ? (
                <View style={{ gap: t.space[2] }}>
                  {heading(tr('xp.offers'))}
                  {offers.map((o) => <Text key={o}><Text style={{ color: t.colors.highlightText }}>✓ </Text>{o}</Text>)}
                </View>
              ) : null}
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
              {hours.length ? (
                <View style={{ gap: t.space[2] }}>
                  {heading(tr('xp.hours'))}
                  <View style={{ borderRadius: 14, borderWidth: 1, borderColor: t.colors.border }}>
                    {hours.map((h, i) => (
                      <View key={`${h.days}${i}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.space[3], paddingHorizontal: t.space[4], paddingVertical: t.space[3], borderTopWidth: i ? 1 : 0, borderTopColor: t.colors.border }}>
                        <Text tone="muted">{h.days}</Text>
                        <Text weight="semibold">{h.hours}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}
              {str(place.menu) || str(place.menuUrl) ? (
                <View style={{ gap: t.space[2] }}>
                  {heading(tr('xp.menu'))}
                  {str(place.menu) ? <Text>{str(place.menu)}</Text> : null}
                  {/^https?:\/\//i.test(str(place.menuUrl)) ? <Button label={tr('xp.openMenu')} variant="secondary" onPress={() => external(str(place.menuUrl))} /> : null}
                </View>
              ) : null}
              {str(place.offers) ? (
                <View style={{ borderRadius: 14, padding: t.space[4], backgroundColor: t.colors.accent, borderWidth: 1, borderColor: t.colors.border }}>
                  <Text weight="bold" style={{ color: t.colors.highlightText }}>{tr('xp.currentOffer')}</Text>
                  <Text style={{ color: t.colors.text }}>{str(place.offers)}</Text>
                </View>
              ) : null}
              {data.deals.map((deal) => (
                <View key={deal.id} style={{ borderRadius: 14, padding: t.space[4], backgroundColor: t.colors.accent, borderWidth: 1, borderColor: t.colors.border }}>
                  <Text weight="bold" style={{ color: t.colors.highlightText }}>{str(deal.title)}</Text>
                  {str(deal.description) ? <Text style={{ color: t.colors.text }}>{str(deal.description)}</Text> : null}
                </View>
              ))}
              <View style={{ gap: t.space[3] }} testID="place-reviews">
                {heading(tr('xp.memberReviews'))}
                {data.reviews.length === 0 ? <Text tone="muted">{tr('xp.noReviews')}</Text> : null}
                {data.reviews.map((r) => (
                  <View key={r.id} style={{ borderRadius: 14, borderWidth: 1, borderColor: t.colors.border, padding: t.space[4], gap: t.space[2] }}>
                    <Text weight="bold" style={{ color: t.colors.highlightText }} accessibilityLabel={tr('xp.stars', { count: r.rating })}>{'★'.repeat(r.rating)}<Text style={{ color: t.colors.border }}>{'★'.repeat(Math.max(0, 5 - r.rating))}</Text></Text>
                    <Text>{r.body}</Text>
                    <Text variant="caption" tone="muted">{`${r.author.name}${r.author.country ? `, ${r.author.country}` : ''} · ${new Date(r.createdAt).toLocaleDateString(locale, { month: 'short', year: 'numeric' })}`}</Text>
                  </View>
                ))}
                <Button label={tr('xp.writeReview')} variant="secondary" onPress={() => onWebsite(webUrl)} />
              </View>
            </>
          ) : null}

          {tab === 'media' ? (
            <View style={{ gap: t.space[4] }} testID="place-media">
              {videos.length ? (
                <View style={{ gap: t.space[2] }}>
                  {heading(tr('xp.videos'))}
                  {videos.map((v) => <VideoRow key={v.url} url={v.url} title={v.title ?? null} poster={v.poster ?? null} />)}
                </View>
              ) : null}
              {photos.length ? (
                <View style={{ gap: t.space[2] }}>
                  {heading(tr('xp.photos'))}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {photos.map((src, i) => (
                      <Image key={`${i}:${src}`} source={{ uri: src }} style={{ width: (width - t.space[4] * 2 - 6) / 2, aspectRatio: 1, borderRadius: 10 }} contentFit="cover" transition={150} />
                    ))}
                  </View>
                  {str(place.imageCredit) ? <Text variant="caption" tone="muted">{str(place.imageCredit)}</Text> : null}
                </View>
              ) : null}
              {photos.length + videos.length === 0 ? <Text tone="muted">{tr('xp.noMedia')}</Text> : null}
            </View>
          ) : null}

          {tab === 'visit' ? (
            <View style={{ gap: t.space[4] }} testID="place-visit">
              {visitedAt ? (
                <>
                  <Badge label={`★ ${tr('xp.visitedOn', { date: day(visitedAt) })}`} />
                  <Text tone={str(place.visitNotes) ? 'default' : 'muted'}>{str(place.visitNotes) || tr('xp.noWriteUp')}</Text>
                  {videos.slice(0, 2).map((v) => <VideoRow key={v.url} url={v.url} title={v.title ?? null} poster={v.poster ?? null} />)}
                </>
              ) : (
                <Card>
                  <Text weight="bold">{tr('xp.notVisitedTitle')}</Text>
                  <Text tone="muted">{tr('xp.notVisitedBody')}</Text>
                </Card>
              )}
            </View>
          ) : null}

          {tab === 'contact' ? (
            <View style={{ gap: t.space[3] }} testID="place-contact">
              {phone ? row(<Ionicons name="call-outline" size={20} color={t.colors.text} />, phone, () => external(`tel:${phone.replace(/\s/g, '')}`)) : null}
              {whatsapp ? row(<Ionicons name="logo-whatsapp" size={20} color="#25d366" />, `WhatsApp ${whatsapp}`, () => external(`https://wa.me/${whatsapp.replace(/\D/g, '')}`)) : null}
              {email ? row(<Ionicons name="mail-outline" size={20} color={t.colors.text} />, email, () => external(`mailto:${email}`)) : null}
              {/^https?:\/\//i.test(website) ? row(<Ionicons name="globe-outline" size={20} color={t.colors.text} />, tr('xp.website'), () => external(website)) : null}
              {socials.length ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
                  {socials.map((s) => (
                    <Pressable key={s.url} onPress={() => external(s.url)} accessibilityRole="link" style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: t.space[4], borderRadius: 999, borderWidth: 1, borderColor: t.colors.border }}>
                      <Text weight="semibold">{s.label}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {address ? <View style={{ borderRadius: 14, padding: t.space[4], backgroundColor: t.colors.surfaceRaised }}><Text>📍 {address}</Text></View> : null}
              {!hasContact ? <Text tone="muted">{tr('xp.noContact')}</Text> : null}
              <Pressable onPress={() => onWebsite(`${webUrl}?tab=contact`)} accessibilityRole="link" style={{ paddingVertical: t.space[3] }}>
                <Text variant="label" tone="muted" style={{ textDecorationLine: 'underline' }}>{tr('xp.report')}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

/** A video opens where it lives (YouTube, the place's own page…), outside the app. */
function VideoRow({ url, title, poster }: { url: string; title: string | null; poster: string | null }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const image = poster || youTubeThumb(url);
  return (
    <Pressable onPress={() => void openLink(url, router)} accessibilityRole="link" accessibilityLabel={title ?? tr('xp.playVideo')} style={{ gap: 6 }}>
      <View style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: 14, overflow: 'hidden', backgroundColor: '#07090f', alignItems: 'center', justifyContent: 'center' }}>
        {image ? <Image source={{ uri: image }} style={{ position: 'absolute', width: '100%', height: '100%' }} contentFit="cover" /> : null}
        <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(0,0,0,0.6)', borderWidth: 2, borderColor: 'white', alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="play" size={22} color="white" />
        </View>
      </View>
      {title ? <Text weight="semibold">{title}</Text> : null}
      <Text variant="caption" tone="muted">{tr('xp.opensOutside')}</Text>
    </Pressable>
  );
}
