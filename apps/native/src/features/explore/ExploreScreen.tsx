import type { ExploreCard, ExploreTab } from '@enhakkore/api-client';
import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, useWindowDimensions, View } from 'react-native';
import { useOnline } from '@/core/net/useOnline';
import { useSession } from '@/core/session/SessionProvider';
import {
  CountryPill,
  EmptyState,
  ErrorState,
  FilterChips,
  Icon,
  IconButton,
  PressableScale,
  Screen,
  SearchField,
  SegmentedTabs,
  Text,
  TopBar,
  gutterFor,
  usePullRefresh,
  useRefreshControl,
  useTheme,
  type StateAction,
} from '@/ui';
import { openAppPath } from './appPath';
import { TAB_ICON, categoryIcon } from './categoryIcons';
import { ExploreCardSkeleton, ExploreCardView } from './ExploreCardView';
import { exploreListStyle } from './listStyle';
import { CountrySheet, FiltersSheet, type FilterValues } from './Sheets';
import { SAVE_TYPE, flag, rememberCountry, savedCountry, useCountries, useExplore, usePrefetchTabs, useSavedIds, useToggleSaved, type ExploreFilters } from './data';
import { RecapFeed } from '../recaps/RecapFeed';
import { HostAction } from '../host/HostAction';
import { VotingList } from '../voting/VotingList';

/**
 * Explore — the app's first screen, matching the website's Explore:
 * Activities, Communities and Events by country (Tanzania until the member
 * picks another), with category chips, search, city/date filters and hearts.
 *
 * Content first: no large title (the tab bar already says Explore; screen
 * readers hear it from the top bar). One 48-point bar holds the brand mark,
 * the country, search, filters and the account; under it the three tabs, the
 * views with Create & Host, the categories and a one-line count, then the feed.
 * The header rows sit at the same place in every view, so nothing jumps.
 */
export function ExploreScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { status } = useSession();
  const online = useOnline();
  const { width } = useWindowDimensions();
  const gutter = gutterFor(width);
  const [tab, setTab] = useState<ExploreTab>('activities');
  const [view, setView] = useState<'discover' | 'upcoming' | 'recaps'>('discover');
  const [eventsView, setEventsView] = useState<'all' | 'voting'>('all');
  const [country, setCountry] = useState(savedCountry);
  const [cat, setCat] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState<FilterValues>({ city: '', from: '', past: false });
  const [sheet, setSheet] = useState<'country' | 'filters' | null>(null);
  // The top bar shows the search field instead of its buttons.
  const [searching, setSearching] = useState(false);

  const query: ExploreFilters = useMemo(
    () => ({
      tab,
      ...(country ? { country } : {}),
      ...(cat ? { cat } : {}),
      ...(filters.city ? { city: filters.city } : {}),
      ...(q ? { q } : {}),
      ...(filters.from && tab !== 'communities' ? { from: filters.from } : {}),
      ...(filters.past && tab === 'events' ? { when: 'all' as const } : {}),
      ...(tab === 'activities' && view === 'upcoming' ? { view: 'upcoming' as const } : {}),
    }),
    [tab, country, cat, filters, q, view],
  );
  const showRecaps = tab === 'activities' && view === 'recaps';
  const showVoting = tab === 'events' && eventsView === 'voting';
  const explore = useExplore(query);
  usePrefetchTabs(country);
  const pull = usePullRefresh(explore.refetch);
  const refreshControl = useRefreshControl(pull);
  const countries = useCountries();
  const saved = useSavedIds();
  const toggle = useToggleSaved();

  const first = explore.data?.pages[0];
  // While a new category, search or city loads, the chip row keeps this tab's last chips,
  // so it does not shrink to "All" and jump back a moment later.
  const lastChips = useRef<{ key: string; all: number; chips: NonNullable<typeof first>['chips'] } | null>(null);
  const chipsKey = `${tab}|${country}`;
  if (first) lastChips.current = { key: chipsKey, all: first.all, chips: first.chips };
  const chipSource = first ?? (lastChips.current?.key === chipsKey ? lastChips.current : null);
  const items = useMemo(() => {
    // Pages can overlap if something is published between two loads; show each card once.
    const seen = new Set<string>();
    return (explore.data?.pages ?? []).flatMap((p) => p?.items ?? []).filter((c) => (seen.has(`${c.type}:${c.id}`) ? false : (seen.add(`${c.type}:${c.id}`), true)));
  }, [explore.data]);
  const countryName = country ? countries.data?.find((c) => c.code === country)?.name ?? country : tr('explore.allCountries');
  const noun = tr(`explore.noun.${tab}`, { count: first?.total ?? 0 });
  const nounPlural = tr(`explore.noun.${tab}`, { count: 2 });
  const filterCount = [filters.city, tab !== 'communities' ? filters.from : '', tab === 'events' && filters.past ? 'x' : ''].filter(Boolean).length;
  // Anything that narrows the list (including past events only widens it, so it does not count).
  const narrowed = !!(cat || q || filters.city || (tab !== 'communities' && filters.from));

  const chooseTab = (next: ExploreTab) => {
    setTab(next);
    setCat('');
    setView('discover');
  };
  const chooseCountry = (code: string) => {
    rememberCountry(code);
    setCountry(code);
    setFilters((f) => ({ ...f, city: '' }));
    setSheet(null);
  };
  const clearAll = () => {
    setCat('');
    setSearch('');
    setQ('');
    setFilters((f) => ({ ...f, city: '', from: '' }));
  };
  // Search: open it with the words in use; submitting applies them (as before, `q`) and closes the
  // field; Cancel closes it and keeps the search in use; the clear button and the token take it off.
  const openSearch = () => {
    setSearch(q);
    setSearching(true);
  };
  const submitSearch = (text: string) => {
    const next = text.trim();
    setQ(next);
    setSearch(next);
    setSearching(false);
  };
  const cancelSearch = () => {
    setSearch(q);
    setSearching(false);
  };
  const clearSearch = () => {
    setSearch('');
    setQ('');
  };
  const host = () => router.push('/host' as never);
  // Activities, events and communities all have app screens; nothing here opens the website.
  const open = (card: ExploreCard) => void openAppPath(card.href, router);
  const heart = (card: ExploreCard) => {
    const type = SAVE_TYPE[card.type];
    if (!type) return undefined;
    if (status !== 'signedIn') return undefined;
    return () => toggle.mutate({ type, id: card.id });
  };

  const searchLabel = tr('explore.searchPlaceholder', { what: nounPlural });
  const showHost = tab !== 'communities' && !showVoting && !showRecaps;

  const searchField = (
    <SearchField
      value={search}
      onChangeText={setSearch}
      onSubmit={submitSearch}
      onClear={() => setQ('')}
      clearLabel={tr('explore.clearSearch')}
      placeholder={searchLabel}
      autoFocus
      testID="explore-search"
      style={{ minWidth: 0 }}
    />
  );

  const topBar = (
    <TopBar
      title={tr('tabs.explore')}
      testID="explore-topbar"
      style={{ paddingHorizontal: 0 }}
      leading={
        <CountryPill
          flag={country ? flag(country) : null}
          name={countryName}
          label={tr('explore.countryButton', { country: countryName })}
          onPress={() => setSheet('country')}
          testID="explore-country"
        />
      }
      actions={
        <>
          <IconButton
            icon="search"
            label={q ? tr('explore.searchActive', { q }) : tr('explore.searchButton')}
            onPress={openSearch}
            variant="filled"
            selected={q ? true : undefined}
            testID="explore-search-open"
          />
          <IconButton
            icon="sliders-horizontal"
            label={filterCount ? tr('explore.filtersOn', { count: filterCount }) : tr('explore.filters')}
            onPress={() => setSheet('filters')}
            variant="filled"
            badge={filterCount}
            selected={filterCount ? true : undefined}
            testID="explore-filters"
          />
        </>
      }
      search={searching ? { field: searchField, onCancel: cancelSearch, cancelTestID: 'explore-search-cancel' } : null}
    />
  );

  const categoryItems = showRecaps || showVoting
    ? []
    : [
        { key: '', label: tr('explore.all'), count: chipSource?.all, icon: categoryIcon(tab, '') },
        // Events list only the categories that have events (and the chosen one).
        ...(chipSource?.chips ?? []).filter((c) => c.count > 0 || c.key === cat || tab !== 'events').map((c) => ({ key: c.key, label: c.label, count: c.count, icon: categoryIcon(tab, c.key) })),
      ].map((c) => ({ ...c, count: c.count && c.count > 0 ? c.count : undefined }));

  const hostSlot = showHost ? <HostAction kind={tab === 'events' ? 'event' : 'activity'} /> : null;
  const views =
    tab === 'activities' ? (
      <SegmentedTabs
        label={tr('explore.tabs.activities')}
        size="sm"
        scrollable
        selected={view}
        onSelect={setView}
        trailing={hostSlot}
        testID="explore-views"
        items={[
          { key: 'discover', label: tr('explore.discover') },
          { key: 'upcoming', label: tr('explore.upcoming') },
          { key: 'recaps', label: tr('recaps.title') },
        ]}
      />
    ) : tab === 'events' ? (
      <SegmentedTabs
        label={tr('explore.tabs.events')}
        size="sm"
        scrollable
        selected={eventsView}
        onSelect={setEventsView}
        trailing={hostSlot}
        testID="explore-views"
        items={[
          { key: 'all', label: tr('voting.allEvents') },
          { key: 'voting', label: tr('voting.tab') },
        ]}
      />
    ) : null;

  // The search and city in use, each with a way to take it off; the city does not apply to Voting.
  const tokens = showRecaps
    ? []
    : [
        q ? { key: 'q', text: tr('explore.resultsFor', { q }), label: tr('explore.removeSearch', { q }), onRemove: clearSearch } : null,
        filters.city && !showVoting ? { key: 'city', text: tr('explore.inCity', { city: filters.city }), label: tr('explore.removeCity', { city: filters.city }), onRemove: () => setFilters((f) => ({ ...f, city: '' })) } : null,
      ].filter((x): x is NonNullable<typeof x> => !!x);
  const showCount = !!(first && items.length && !showRecaps && !showVoting);

  const header = (
    <View style={{ paddingTop: t.space[1] }}>
      {topBar}

      <View style={{ marginTop: t.space[1] }}>
        <SegmentedTabs
          label={tr('tabs.explore')}
          variant="underline"
          selected={tab}
          onSelect={chooseTab}
          testID="explore-tabs"
          items={[
            { key: 'activities', label: tr('explore.tabs.activities') },
            { key: 'communities', label: tr('explore.tabs.communities') },
            { key: 'events', label: tr('explore.tabs.events') },
          ]}
        />
      </View>

      {views ? <View style={{ marginTop: t.space[1] }}>{views}</View> : null}

      {categoryItems.length ? (
        <View style={{ marginTop: views ? 0 : t.space[1] }}>
          <FilterChips label={tr('explore.category')} size="sm" selected={cat} onSelect={setCat} items={categoryItems} testID="explore-cats" />
        </View>
      ) : null}

      {showCount || tokens.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: t.space[2], rowGap: t.space[1], marginTop: t.space[1] }}>
          {showCount && first ? (
            <Text variant="caption" weight="semibold" testID="explore-count">
              {`${first.total} ${noun}`}
              <Text variant="caption" tone="muted">{` · ${countryName}`}</Text>
            </Text>
          ) : null}
          {tokens.map((token) => (
            <RemovableToken key={token.key} text={token.text} label={token.label} onRemove={token.onRemove} testID={`explore-active-${token.key}`} />
          ))}
        </View>
      ) : null}
    </View>
  );

  const hostAction: StateAction | undefined = tab !== 'communities' ? { label: tr('host.banner.title'), onPress: host, testID: 'explore-empty-host' } : undefined;
  const allCountriesAction: StateAction | undefined = country ? { label: tr('explore.seeAllCountries'), onPress: () => chooseCountry(''), testID: 'explore-empty-countries' } : undefined;
  const empty = explore.isError && !first ? (
    <ErrorState
      testID="explore-error"
      offline={!online}
      body={online ? tr('explore.error') : undefined}
      onRetry={() => void explore.refetch()}
      retrying={explore.isFetching}
      style={{ marginTop: t.space[4] }}
    />
  ) : !first ? (
    <ExploreCardSkeleton count={4} testID="explore-loading" />
  ) : narrowed ? (
    <EmptyState
      testID="explore-empty"
      icon="search"
      title={tr('explore.emptyFilteredTitle', { what: nounPlural })}
      body={tr('explore.emptyFilteredBody')}
      action={{ label: tr('explore.clearFilters'), onPress: clearAll, testID: 'explore-empty-clear' }}
      secondaryAction={hostAction}
      style={{ marginTop: t.space[2] }}
    />
  ) : (
    <EmptyState
      testID="explore-empty"
      icon={TAB_ICON[tab]}
      title={country ? tr('explore.emptyTitleIn', { what: nounPlural, where: countryName }) : tr('explore.emptyTitle', { what: nounPlural })}
      body={country ? tr('explore.emptyBodyCountry') : tr('explore.emptyBody')}
      action={allCountriesAction ?? hostAction}
      secondaryAction={allCountriesAction ? hostAction : undefined}
      style={{ marginTop: t.space[2] }}
    />
  );

  return (
    <Screen variant="list" tabRoot gutter={gutter}>
      {showRecaps ? (
        <RecapFeed header={header} />
      ) : showVoting ? (
        <VotingList header={header} q={q} country={country} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(c) => `${c.type}:${c.id}`}
          contentContainerStyle={exploreListStyle(t, gutter)}
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          renderItem={({ item, index }) => (
            <ExploreCardView card={item} index={index} saved={(saved.data ?? []).includes(`${SAVE_TYPE[item.type]}:${item.id}`)} onPress={() => open(item)} onSave={heart(item)} />
          )}
          onEndReachedThreshold={0.5}
          onEndReached={() => {
            if (explore.hasNextPage && !explore.isFetchingNextPage) void explore.fetchNextPage();
          }}
          ListFooterComponent={explore.isFetchingNextPage ? <ExploreCardSkeleton count={1} testID="explore-more" /> : undefined}
          refreshControl={refreshControl}
          keyboardShouldPersistTaps="handled"
          testID="explore-list"
        />
      )}
      <CountrySheet visible={sheet === 'country'} countries={countries.data ?? []} selected={country} onPick={chooseCountry} onClose={() => setSheet(null)} />
      <FiltersSheet
        visible={sheet === 'filters'}
        tab={tab}
        cities={first?.cities ?? []}
        countryChosen={!!country}
        values={filters}
        onApply={(next) => {
          setFilters(next);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
    </Screen>
  );
}

/**
 * A filter in use, shown on the count line with a way to take it off ("Results for “jazz” ×").
 * 32 points high, 48 to the finger; screen readers hear what pressing it does.
 */
function RemovableToken({ text, label, onRemove, testID }: { text: string; label: string; onRemove: () => void; testID?: string }) {
  const t = useTheme();
  const height = 32;
  return (
    <PressableScale
      onPress={onRemove}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={{ top: (t.touchTarget - height) / 2, bottom: (t.touchTarget - height) / 2 }}
      scaleTo={t.motion.scale.tab}
      testID={testID}
      containerStyle={{ maxWidth: '100%' }}
      style={{
        minHeight: height,
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.space[1],
        paddingLeft: t.space[3],
        paddingRight: t.space[2],
        borderRadius: t.radius.chip,
        borderWidth: 1,
        borderColor: t.colors.borderControl,
        backgroundColor: t.colors.surface,
      }}
    >
      <Text variant="caption" weight="semibold" style={{ flexShrink: 1 }}>
        {text}
      </Text>
      <Icon name="x" size={t.layout.icon.sm} color={t.colors.textMuted} />
    </PressableScale>
  );
}
