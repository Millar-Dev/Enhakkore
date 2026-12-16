import type { PlaceSection } from '@enhakkore/api-client';
import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { useOnline } from '@/core/net/useOnline';
import { useSession } from '@/core/session/SessionProvider';
import {
  EmptyState,
  ErrorState,
  Screen,
  ScreenHeader,
  SearchField,
  SectionHeader,
  SkeletonMedia,
  Text,
  gutterFor,
  usePullRefresh,
  useReducedMotion,
  useRefreshControl,
  useTheme,
  type StateAction,
} from '@/ui';
import { rememberCountry, savedCountry, useCountries, useSavedIds, useToggleSaved } from '@/features/explore/data';
import { CountrySheet } from '@/features/explore/Sheets';
import { CategoryTiles } from './CategoryTiles';
import { CountryPill, CountryPillFace } from './CountryPill';
import { toCard, usePlaces, useShowcase, type PlaceCard } from './data';
import { FeaturedCarousel } from './FeaturedCarousel';
import { featuredWidth, gridColumns, localWhere, pillShowsName, tileWidth } from './layout';
import { PlaceTile, PlaceTileSkeleton } from './PlaceTile';
import { VisitsReel, reelItems } from './VisitsReel';

/** The legacy badge stays importable from here for the screens that use it (now drawn by the design system). */
export { Badge } from './LegacyBadge';

/**
 * Experiences — the website's showcase of places: restaurants, stays, venues
 * and attractions, the places Enhakkore genuinely visited, and its latest
 * videos. Photo-led: four category tiles, the featured places in a carousel,
 * then every place in a photo grid (two columns on phones, more on wide
 * screens). No booking and no maps here, as on the website; a place's page has
 * its contact and WhatsApp. Same country choice as Explore (remembered on this
 * phone). Saved places show at once from the phone's cache and refresh behind.
 */

export const openPlace = (slug: string, tab?: 'media') => router.push({ pathname: '/experiences/places/[slug]', params: tab ? { slug, tab } : { slug } });

export function ExperiencesScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { status } = useSession();
  const online = useOnline();
  const reduce = useReducedMotion();
  const { width } = useWindowDimensions();
  const gutter = gutterFor(width);
  const contentWidth = Math.max(0, Math.min(width - gutter * 2, t.layout.maxContent));
  const gap = t.layout.cardGap;
  const columns = gridColumns(contentWidth);
  const tile = tileWidth(contentWidth, columns, gap);
  const list = useRef<FlatList<PlaceCard>>(null);
  const [country, setCountry] = useState(savedCountry);
  const [section, setSection] = useState<PlaceSection | ''>('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [countrySheet, setCountrySheet] = useState(false);
  // The header row, the title and the full country pill as drawn: decides whether the pill has room for the name.
  const [fit, setFit] = useState({ row: 0, title: 0, pill: 0 });
  // Where "All Places" starts in the list, for "See all".
  const [allY, setAllY] = useState(0);

  const countries = useCountries();
  const show = useShowcase(country);
  const places = usePlaces({ country, section, q });
  const saved = useSavedIds();
  const toggle = useToggleSaved();
  const pull = usePullRefresh(() => Promise.all([places.refetch(), show.refetch()]));
  const refreshControl = useRefreshControl(pull);

  const first = places.data?.pages[0];
  const total = first?.total ?? 0;
  const items = useMemo(() => {
    // Pages can overlap if something is published between two loads; show each place once.
    const seen = new Set<string>();
    return (places.data?.pages ?? []).flatMap((p) => p?.items ?? []).filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true))).map(toCard);
  }, [places.data]);

  const countryName = country ? (countries.data?.find((c) => c.code === country)?.name ?? country) : tr('explore.allCountries');
  const browsing = !section && !q;
  const narrowed = !!(section || q);
  const featured = show.data?.featured ?? [];
  // With one country chosen its name is in the header line, so cards leave it out of the location.
  const shownCountry = country ? countryName : null;
  const reel = reelItems(show.data, featured, shownCountry);
  const savedIds = saved.data ?? [];
  const isSaved = (id: string) => savedIds.includes(`PLACE:${id}`);
  const onSave = status === 'signedIn' ? (place: PlaceCard) => toggle.mutate({ type: 'PLACE', id: place.id }) : undefined;
  const showName = pillShowsName(fit);

  const chooseCountry = (code: string) => {
    rememberCountry(code);
    setCountry(code);
    setCountrySheet(false);
  };
  const chooseSection = (key: PlaceSection) => setSection((now) => (now === key ? '' : key));
  const clearAll = () => {
    setSection('');
    setSearch('');
    setQ('');
  };
  const toAllPlaces = () => list.current?.scrollToOffset({ offset: allY, animated: !reduce });
  const remember = (key: keyof typeof fit) => (width: number) => {
    const size = Math.ceil(width);
    setFit((now) => (now[key] === size ? now : { ...now, [key]: size }));
  };
  const measure = (key: keyof typeof fit) => (e: LayoutChangeEvent) => remember(key)(e.nativeEvent.layout.width);

  const pill = (
    <CountryPill
      code={country}
      name={countryName}
      compact={!showName}
      label={tr('explore.countryButton', { country: countryName })}
      onPress={() => setCountrySheet(true)}
      testID="xp-country"
    />
  );

  const heading = q ? tr('xp.resultsFor', { q }) : section ? tr(`xp.long.${section}`) : tr('xp.allPlaces');
  const header = (
    <View style={{ paddingBottom: t.space[2] }}>
      {/* Drawn invisibly to measure the title and the full country pill at the member's text size. */}
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={{ position: 'absolute', top: 0, left: 0, opacity: 0, pointerEvents: 'none' }}>
        <Text variant="title" numberOfLines={1} maxFontSizeMultiplier={1.2} onLayout={measure('title')} style={{ alignSelf: 'flex-start' }}>
          {tr('tabs.experiences')}
        </Text>
        <CountryPillFace code={country} name={countryName} onLayout={remember('pill')} />
      </View>

      <View onLayout={measure('row')}>
        <ScreenHeader variant="large" title={tr('tabs.experiences')} subtitle={tr('xp.tagline')} actions={pill} testID="xp-header" style={{ paddingHorizontal: 0 }} />
      </View>

      <SearchField
        value={search}
        onChangeText={setSearch}
        onSubmit={(text) => setQ(text.trim())}
        onClear={() => setQ('')}
        clearLabel={tr('explore.clearSearch')}
        placeholder={tr('xp.searchPlaces')}
        testID="xp-search"
        style={{ marginTop: t.space[3], minWidth: 0 }}
      />

      <View style={{ marginTop: t.space[4] }}>
        <CategoryTiles selected={section} onSelect={chooseSection} />
      </View>

      {browsing && featured.length > 0 ? (
        <View testID="xp-featured" style={{ marginTop: t.space[5], gap: t.space[2] }}>
          <SectionHeader title={tr('xp.featured')} action={items.length ? { label: tr('xp.seeAll'), onPress: toAllPlaces } : undefined} testID="xp-featured-head" />
          <FeaturedCarousel places={featured} countryName={shownCountry} cardWidth={featuredWidth(contentWidth, gap)} isSaved={isSaved} onSave={onSave} onOpen={(p) => openPlace(p.slug)} />
        </View>
      ) : browsing && !show.data && show.isPending ? (
        // The grid's skeleton below tells screen readers it is loading; this one stays silent.
        <SkeletonMedia ratio="card" width={featuredWidth(contentWidth, gap)} radius={t.radius.card} accessibilityLabel={null} testID="xp-featured-loading" style={{ marginTop: t.space[5] }} />
      ) : null}

      {browsing && reel.length > 0 ? (
        <View style={{ marginTop: t.space[6], gap: t.space[2] }}>
          <SectionHeader title={tr('xp.visits')} testID="xp-visits-head" />
          <VisitsReel items={reel} onOpen={(r) => openPlace(r.slug, r.video ? 'media' : undefined)} />
        </View>
      ) : null}

      <View
        testID="xp-all"
        onLayout={(e) => setAllY(Math.max(0, Math.round(e.nativeEvent.layout.y - t.space[2])))}
        style={{ marginTop: t.space[6], flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: t.space[3], rowGap: 2 }}
      >
        <Text variant="section" accessibilityRole="header" testID="xp-heading" style={{ flexShrink: 1 }}>
          {heading}
        </Text>
        {first ? (
          <Text variant="caption" tone="muted" testID="xp-count">
            {`${tr('xp.places', { count: total })} · ${countryName}`}
          </Text>
        ) : null}
      </View>
    </View>
  );

  const allCountries: StateAction | undefined = country ? { label: tr('explore.seeAllCountries'), onPress: () => chooseCountry(''), testID: 'xp-empty-countries' } : undefined;
  const empty =
    places.isError && !first ? (
      <ErrorState
        testID="xp-error"
        offline={!online}
        body={online ? tr('xp.error') : undefined}
        onRetry={() => void Promise.all([places.refetch(), show.refetch()])}
        retrying={places.isFetching}
        style={{ marginTop: t.space[2] }}
      />
    ) : !first ? (
      <PlaceTileSkeleton width={tile} columns={columns} testID="xp-loading" />
    ) : narrowed ? (
      <EmptyState
        testID="xp-empty"
        icon="search"
        title={tr('xp.emptyFilteredTitle')}
        body={tr('xp.emptyFilteredBody')}
        action={{ label: tr('xp.clearFilters'), onPress: clearAll, testID: 'xp-empty-clear' }}
        secondaryAction={allCountries}
        style={{ marginTop: t.space[2] }}
      />
    ) : (
      <EmptyState
        testID="xp-empty"
        icon="map-pin"
        title={country ? tr('xp.emptyIn', { where: countryName }) : tr('xp.empty')}
        body={country ? tr('xp.emptyCountryBody') : tr('xp.emptyBody')}
        action={allCountries}
        style={{ marginTop: t.space[2] }}
      />
    );

  return (
    <Screen variant="list" tabRoot gutter={gutter}>
      <FlatList
        // A new column count needs a fresh list (React Native cannot change it in place).
        key={`grid-${columns}`}
        ref={list}
        data={items}
        keyExtractor={(p) => p.id}
        numColumns={columns}
        columnWrapperStyle={{ gap }}
        contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: t.space[8], gap }}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        renderItem={({ item, index }) => (
          <PlaceTile
            place={item}
            location={localWhere(item.where, shownCountry)}
            width={tile}
            section={section || null}
            saved={isSaved(item.id)}
            onSave={onSave ? () => onSave(item) : undefined}
            onPress={() => openPlace(item.slug)}
            priority={index < columns ? 'high' : 'normal'}
          />
        )}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (places.hasNextPage && !places.isFetchingNextPage) void places.fetchNextPage();
        }}
        ListFooterComponent={places.isFetchingNextPage ? <PlaceTileSkeleton width={tile} columns={columns} rows={1} testID="xp-more" /> : undefined}
        refreshControl={refreshControl}
        keyboardShouldPersistTaps="handled"
        testID="xp-list"
      />
      <CountrySheet visible={countrySheet} countries={countries.data ?? []} selected={country} onPick={chooseCountry} onClose={() => setCountrySheet(false)} />
    </Screen>
  );
}
