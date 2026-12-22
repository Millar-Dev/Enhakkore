import Ionicons from '@expo/vector-icons/Ionicons';
import type { PlaceSection } from '@enhakkore/api-client';
import { Image } from 'expo-image';
import { sized } from '@/core/images';
import { router } from 'expo-router';
import { useMemo, useRef, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card, OfflineBanner, Text, useTheme, type Theme } from '@/ui';
import { AccountButton } from '@/ui/AccountButton';
import { flag, rememberCountry, savedCountry, useCountries } from '@/features/explore/data';
import { CountrySheet } from '@/features/explore/Sheets';
import { SECTIONS, slugOf, toCard, usePlaces, useShowcase, youTubeThumb, type PlaceCard } from './data';
import { usePullRefresh } from '@/ui/usePullRefresh';

/**
 * Experiences — the website's showcase of places: restaurants, stays, venues
 * and attractions, the places Enhakkore genuinely visited, and its latest
 * videos. No booking and no maps, as on the website. Same country choice as
 * Explore (remembered on this phone).
 */

const ICON: Record<PlaceSection, { name: ComponentProps<typeof Ionicons>['name']; key: keyof Theme['category'] }> = {
  FOOD: { name: 'restaurant', key: 'food' },
  STAYS: { name: 'bed', key: 'stays' },
  VENUES: { name: 'calendar', key: 'venues' },
  ATTRACTIONS: { name: 'image', key: 'attractions' },
};

export const openPlace = (slug: string, tab?: 'media') => router.push({ pathname: '/experiences/places/[slug]', params: tab ? { slug, tab } : { slug } });

export function ExperiencesScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { width } = useWindowDimensions();
  const list = useRef<FlatList<PlaceCard>>(null);
  const [country, setCountry] = useState(savedCountry);
  const [section, setSection] = useState<PlaceSection | ''>('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [countrySheet, setCountrySheet] = useState(false);

  const countries = useCountries();
  const show = useShowcase(country);
  const places = usePlaces({ country, section, q });
  const pull = usePullRefresh(() => Promise.all([places.refetch(), show.refetch()]));

  const first = places.data?.pages[0];
  const total = first?.total ?? 0;
  const items = useMemo(() => {
    const seen = new Set<string>();
    return (places.data?.pages ?? []).flatMap((p) => p?.items ?? []).filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true))).map(toCard);
  }, [places.data]);

  const countryName = country ? countries.data?.find((c) => c.code === country)?.name ?? country : tr('explore.allCountries');
  const browsing = !section && !q;
  const featured = show.data?.featured ?? [];
  const featuredIds = new Set(featured.map((p) => p.id));
  const reel = [
    ...(show.data?.videos ?? []).map((v) => ({ key: v.url, slug: slugOf(v.place.href), image: v.poster || youTubeThumb(v.url), label: `${v.title} — ${v.place.name}`, video: true, sponsored: v.place.sponsored })),
    ...(show.data?.visits ?? []).filter((p) => !featuredIds.has(p.id)).map((p) => ({ key: p.id, slug: p.slug, image: p.image, label: `${p.name}${p.where ? `, ${p.where}` : ''}`, video: false, sponsored: p.sponsored })),
  ].slice(0, 12);

  const chooseCountry = (code: string) => {
    rememberCountry(code);
    setCountry(code);
    setCountrySheet(false);
  };
  const toList = () => list.current?.scrollToOffset({ offset: 0, animated: true });
  const tileWidth = (Math.min(width, 640) - t.space[4] * 2 - t.space[3]) / 2;
  // 320pt phones: smaller title and category names, so nothing wraps mid-word or is cut off.
  const narrow = width < 360;

  const sectionHead = (title: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.space[3] }}>
      <Text variant="heading" accessibilityRole="header" numberOfLines={1} style={{ flex: 1 }}>{title}</Text>
      <Pressable onPress={() => list.current?.scrollToIndex({ index: 0, animated: true, viewOffset: 0 })} accessibilityRole="button" hitSlop={8} disabled={!items.length}>
        <Text weight="bold" style={{ color: t.colors.highlightText }}>{tr('xp.seeAll')}</Text>
      </Pressable>
    </View>
  );

  const header = (
    <View style={{ gap: t.space[4], paddingBottom: t.space[3] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
        <View style={{ flex: 1 }}>
          <Text variant="title" accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit style={narrow ? { fontSize: 24, lineHeight: 30 } : undefined}>{tr('tabs.experiences')}</Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>{tr('xp.tagline')}</Text>
        </View>
        <Pressable
          onPress={() => setCountrySheet(true)}
          accessibilityRole="button"
          accessibilityLabel={tr('explore.countryButton', { country: countryName })}
          testID="xp-country"
          style={{ minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: t.space[3], borderRadius: t.radius.pill, borderWidth: 1, borderColor: t.colors.highlight, backgroundColor: t.colors.surface, maxWidth: narrow ? '42%' : '45%' }}
        >
          <Text>{country ? flag(country) : '🌍'}</Text>
          {narrow ? null : <Text variant="label" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>{countryName}</Text>}
          <Ionicons name="chevron-down" size={14} color={t.colors.text} />
        </Pressable>
        <AccountButton />
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: t.radius.pill, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, paddingHorizontal: t.space[4] }}>
        <Ionicons name="search" size={18} color={t.colors.textMuted} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          onSubmitEditing={() => setQ(search.trim())}
          returnKeyType="search"
          placeholder={tr('xp.searchPlaceholder')}
          placeholderTextColor={t.colors.textFaint}
          accessibilityLabel={tr('xp.searchPlaceholder')}
          testID="xp-search"
          style={{ flex: 1, minHeight: 48, marginLeft: t.space[2], color: t.colors.text, fontFamily: t.fonts.body, fontSize: 16 }}
        />
        {search ? (
          <Pressable onPress={() => { setSearch(''); setQ(''); }} accessibilityRole="button" accessibilityLabel={tr('explore.clearSearch')} hitSlop={10}>
            <Ionicons name="close-circle" size={18} color={t.colors.textFaint} />
          </Pressable>
        ) : null}
      </View>

      <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: t.colors.border }} accessibilityRole="tablist">
        {SECTIONS.map((key) => {
          const on = section === key;
          return (
            <Pressable key={key} onPress={() => setSection(on ? '' : key)} accessibilityRole="tab" accessibilityState={{ selected: on }} testID={`xp-chip-${key}`} style={{ flex: 1, alignItems: 'center', gap: 4, paddingTop: 4 }}>
              <Ionicons name={ICON[key].name} size={28} color={t.category[ICON[key].key].color} />
              <Text variant="label" weight="bold" numberOfLines={1} adjustsFontSizeToFit style={narrow ? { fontSize: 11, letterSpacing: -0.2 } : undefined}>{tr(`xp.short.${key}`)}</Text>
              <View style={{ marginTop: 6, height: 3, width: 48, borderRadius: 2, backgroundColor: on ? t.colors.highlight : 'transparent' }} />
            </Pressable>
          );
        })}
      </View>

      {browsing && featured.length > 0 ? (
        <View style={{ gap: t.space[3] }} testID="xp-featured">
          {sectionHead(tr('xp.featured'))}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space[3] }} snapToInterval={width * 0.82 + t.space[3]} decelerationRate="fast">
            {featured.map((p) => <FeaturedCard key={p.id} place={p} width={Math.min(width * 0.82, 430)} />)}
          </ScrollView>
        </View>
      ) : null}

      {browsing && reel.length > 0 ? (
        <View style={{ gap: t.space[3] }} testID="xp-videos">
          {sectionHead(tr('xp.visits'))}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space[2] }}>
            {reel.map((r) => (
              <Pressable key={r.key} onPress={() => r.slug && openPlace(r.slug, r.video ? 'media' : undefined)} disabled={!r.slug} accessibilityRole="link" accessibilityLabel={r.label} style={{ width: 150, aspectRatio: 16 / 10.5, borderRadius: 16, overflow: 'hidden', backgroundColor: t.colors.surfaceRaised }}>
                {r.image ? <Image source={{ uri: sized(r.image, 150) }} style={{ width: '100%', height: '100%' }} contentFit="cover" transition={150} /> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Text>📍</Text></View>}
                {r.video ? (
                  <View style={{ position: 'absolute', right: 8, top: 8, width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(0,0,0,0.6)', borderWidth: 2, borderColor: 'white', alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="play" size={13} color="white" />
                  </View>
                ) : null}
                {r.sponsored ? <Badge label={tr('xp.paid')} gold style={{ position: 'absolute', left: 6, bottom: 6 }} /> : null}
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: t.space[2], marginTop: t.space[2] }}>
        <Text variant="heading" accessibilityRole="header" style={{ flexShrink: 1 }}>
          {q ? tr('xp.resultsFor', { q }) : section ? tr(`xp.long.${section}`) : tr('xp.allPlaces')}
        </Text>
        {first ? <Text variant="caption" tone="muted" testID="xp-count">{`${tr('xp.places', { count: total })} · ${countryName}`}</Text> : null}
      </View>
    </View>
  );

  const empty = places.isError && !first ? (
    <Card>
      <Text>{tr('xp.error')}</Text>
      <Button label={tr('common.retry')} variant="secondary" onPress={() => void places.refetch()} />
    </Card>
  ) : !first ? (
    <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
  ) : (
    <Card testID="xp-empty">
      <Text weight="bold">{country ? tr('xp.emptyIn', { where: countryName }) : tr('xp.empty')}</Text>
      {country ? <Button label={tr('explore.seeAllCountries')} variant="secondary" onPress={() => chooseCountry('')} /> : null}
    </Card>
  );

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <OfflineBanner />
      <FlatList
        ref={list}
        data={items}
        keyExtractor={(p) => p.id}
        numColumns={2}
        columnWrapperStyle={{ gap: t.space[3] }}
        contentContainerStyle={{ padding: t.space[4], gap: t.space[3] }}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        renderItem={({ item }) => <Tile place={item} width={tileWidth} />}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (places.hasNextPage && !places.isFetchingNextPage) void places.fetchNextPage();
        }}
        onScrollToIndexFailed={toList}
        ListFooterComponent={places.isFetchingNextPage ? <ActivityIndicator style={{ margin: t.space[4] }} color={t.colors.primary} /> : undefined}
        refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />}
        keyboardShouldPersistTaps="handled"
        testID="xp-list"
      />
      <CountrySheet visible={countrySheet} countries={countries.data ?? []} selected={country} onPick={chooseCountry} onClose={() => setCountrySheet(false)} />
    </SafeAreaView>
  );
}

/** `gold` marks what is paid for; `verified` is green in every theme. */
export function Badge({ label, gold, verified, style }: { label: string; gold?: boolean; verified?: boolean; style?: object }) {
  const t = useTheme();
  return (
    <View style={[{ alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: gold ? t.colors.highlight : verified ? t.colors.successSurface : t.colors.header }, style]}>
      <Text variant="caption" weight="bold" style={{ fontSize: 10.5, color: gold ? t.colors.onHighlight : verified ? t.colors.success : t.colors.headerAccent }}>{label}</Text>
    </View>
  );
}

/** A wide card for a place the team featured. The tick means Enhakkore really visited it. */
function FeaturedCard({ place, width }: { place: PlaceCard; width: number }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <Pressable onPress={() => openPlace(place.slug)} accessibilityRole="link" accessibilityLabel={[place.name, place.category, place.where].filter(Boolean).join('. ')} testID="xp-card" style={{ width, aspectRatio: 16 / 8.4, borderRadius: 22, overflow: 'hidden', backgroundColor: '#1b1b22' }}>
      {place.image ? <Image source={{ uri: sized(place.image, width) }} style={{ position: 'absolute', width: '100%', height: '100%' }} contentFit="cover" transition={150} /> : null}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, top: '35%', backgroundColor: 'rgba(0,0,0,0.45)' }} />
      {place.sponsored ? <Badge label={tr('xp.paid')} gold style={{ position: 'absolute', left: 12, top: 12 }} /> : null}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: t.space[4], gap: 4 }}>
        {place.category ? (
          <View style={{ alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, backgroundColor: t.category.food.color }}>
            <Text variant="caption" weight="bold" style={{ color: t.category.food.on }}>{place.category}</Text>
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text variant="heading" weight="bold" numberOfLines={1} style={{ color: 'white', flexShrink: 1 }}>{place.name}</Text>
          {place.visitedAt ? (
            <View accessibilityLabel={tr('xp.visitedBy')} style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: t.colors.success, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="checkmark" size={14} color={t.colors.onStatus} />
            </View>
          ) : null}
        </View>
        {place.where ? <Text variant="caption" numberOfLines={1} style={{ color: 'rgba(255,255,255,0.9)' }}>📍 {place.where}</Text> : null}
      </View>
    </Pressable>
  );
}

function Tile({ place, width }: { place: PlaceCard; width: number }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <Pressable onPress={() => openPlace(place.slug)} accessibilityRole="link" accessibilityLabel={[place.name, place.category, place.where].filter(Boolean).join('. ')} testID="xp-card" style={({ pressed }) => ({ width, opacity: pressed ? 0.85 : 1 })}>
      <View style={{ width: '100%', aspectRatio: 4 / 5, borderRadius: 12, overflow: 'hidden', backgroundColor: t.colors.surfaceRaised }}>
        {place.image ? <Image source={{ uri: sized(place.image, width) }} style={{ width: '100%', height: '100%' }} contentFit="cover" transition={150} /> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Text variant="title">📍</Text></View>}
        <View style={{ position: 'absolute', left: 6, top: 6, gap: 4 }}>
          {place.visitedAt ? <Badge label={`★ ${tr('xp.visited')}`} /> : null}
          {place.sponsored ? <Badge label={tr('xp.paid')} gold /> : null}
        </View>
      </View>
      <Text weight="bold" numberOfLines={1} style={{ marginTop: 6 }}>{place.name}</Text>
      <Text variant="caption" tone="muted" numberOfLines={1}>{[place.category, place.where].filter(Boolean).join(' · ')}</Text>
    </Pressable>
  );
}
