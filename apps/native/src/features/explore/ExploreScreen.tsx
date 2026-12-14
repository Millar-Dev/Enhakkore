import Ionicons from '@expo/vector-icons/Ionicons';
import type { ExploreCard, ExploreTab } from '@enhakkore/api-client';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { openAppPath } from './appPath';
import { useSession } from '@/core/session/SessionProvider';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { AccountButton } from '@/ui/AccountButton';
import { Chips, Segmented } from './Chips';
import { ExploreCardView } from './ExploreCardView';
import { CountrySheet, FiltersSheet, type FilterValues } from './Sheets';
import { SAVE_TYPE, flag, rememberCountry, savedCountry, useCountries, useExplore, usePrefetchTabs, useSavedIds, useToggleSaved, type ExploreFilters } from './data';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { RecapFeed } from '../recaps/RecapFeed';
import { HostBanner } from '../host/HostBanner';
import { VotingList } from '../voting/VotingList';

/**
 * Explore — the app's first screen, matching the website's Explore:
 * Activities, Communities and Events by country (Tanzania until the member
 * picks another), with category chips, search, city/date filters and hearts.
 */
export function ExploreScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { status } = useSession();
  const [tab, setTab] = useState<ExploreTab>('activities');
  const [view, setView] = useState<'discover' | 'upcoming' | 'recaps'>('discover');
  const [eventsView, setEventsView] = useState<'all' | 'voting'>('all');
  const [country, setCountry] = useState(savedCountry);
  const [cat, setCat] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState<FilterValues>({ city: '', from: '', past: false });
  const [sheet, setSheet] = useState<'country' | 'filters' | null>(null);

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
  const countries = useCountries();
  const saved = useSavedIds();
  const toggle = useToggleSaved();

  const first = explore.data?.pages[0];
  const items = useMemo(() => {
    // Pages can overlap if something is published between two loads; show each card once.
    const seen = new Set<string>();
    return (explore.data?.pages ?? []).flatMap((p) => p?.items ?? []).filter((c) => (seen.has(`${c.type}:${c.id}`) ? false : (seen.add(`${c.type}:${c.id}`), true)));
  }, [explore.data]);
  const countryName = country ? countries.data?.find((c) => c.code === country)?.name ?? country : tr('explore.allCountries');
  const noun = tr(`explore.noun.${tab}`, { count: first?.total ?? 0 });
  const filterCount = [filters.city, tab !== 'communities' ? filters.from : '', tab === 'events' && filters.past ? 'x' : ''].filter(Boolean).length;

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
  // Activities, events and communities all have app screens; nothing here opens the website.
  const open = (card: ExploreCard) => void openAppPath(card.href, router);
  const heart = (card: ExploreCard) => {
    const type = SAVE_TYPE[card.type];
    if (!type) return undefined;
    if (status !== 'signedIn') return undefined;
    return () => toggle.mutate({ type, id: card.id });
  };

  const header = (
    <View style={{ gap: t.space[3], paddingBottom: t.space[3] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.space[3] }}>
        <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>
          {tr('tabs.explore')}
        </Text>
        <Pressable
          onPress={() => setSheet('country')}
          accessibilityRole="button"
          accessibilityLabel={tr('explore.countryButton', { country: countryName })}
          testID="explore-country"
          style={{ minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: t.space[3], borderRadius: t.radius.pill, borderWidth: 1, borderColor: t.colors.highlight, backgroundColor: t.colors.surface, maxWidth: '55%' }}
        >
          <Text>{country ? flag(country) : '🌍'}</Text>
          <Text variant="label" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
            {countryName}
          </Text>
          <Ionicons name="chevron-down" size={14} color={t.colors.text} />
        </Pressable>
        <AccountButton />
      </View>

      <View style={{ flexDirection: 'row', gap: t.space[2] }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', borderRadius: t.radius.pill, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, paddingHorizontal: t.space[4] }}>
          <Ionicons name="search" size={18} color={t.colors.textMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            onSubmitEditing={() => setQ(search.trim())}
            returnKeyType="search"
            placeholder={tr('explore.searchPlaceholder', { what: tr(`explore.noun.${tab}`, { count: 2 }) })}
            placeholderTextColor={t.colors.textFaint}
            accessibilityLabel={tr('explore.searchPlaceholder', { what: tr(`explore.noun.${tab}`, { count: 2 }) })}
            testID="explore-search"
            style={{ flex: 1, minHeight: 48, marginLeft: t.space[2], color: t.colors.text, fontFamily: t.fonts.body, fontSize: 16 }}
          />
          {search ? (
            <Pressable onPress={() => { setSearch(''); setQ(''); }} accessibilityRole="button" accessibilityLabel={tr('explore.clearSearch')} hitSlop={10}>
              <Ionicons name="close-circle" size={18} color={t.colors.textFaint} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          onPress={() => setSheet('filters')}
          accessibilityRole="button"
          accessibilityLabel={filterCount ? tr('explore.filtersOn', { count: filterCount }) : tr('explore.filters')}
          testID="explore-filters"
          style={{ width: 50, height: 50, alignItems: 'center', justifyContent: 'center', borderRadius: t.radius.pill, borderWidth: 1, borderColor: filterCount ? t.colors.highlight : t.colors.border, backgroundColor: filterCount ? t.colors.highlight : t.colors.surface }}
        >
          <Ionicons name="options-outline" size={20} color={filterCount ? t.colors.onHighlight : t.colors.text} />
        </Pressable>
      </View>

      <Segmented
        label={tr('tabs.explore')}
        selected={tab}
        onSelect={chooseTab}
        items={[
          ['activities', tr('explore.tabs.activities')],
          ['communities', tr('explore.tabs.communities')],
          ['events', tr('explore.tabs.events')],
        ]}
      />

      {tab === 'activities' ? (
        <Chips label={tr('explore.tabs.activities')} selected={view} onSelect={(v) => setView(v as 'discover' | 'upcoming' | 'recaps')} items={[{ key: 'discover', label: tr('explore.discover') }, { key: 'upcoming', label: tr('explore.upcoming') }, { key: 'recaps', label: tr('recaps.title') }]} />
      ) : null}
      {tab === 'events' ? (
        <Chips label={tr('explore.tabs.events')} selected={eventsView} onSelect={(v) => setEventsView(v as 'all' | 'voting')} items={[{ key: 'all', label: tr('voting.allEvents') }, { key: 'voting', label: tr('voting.tab') }]} />
      ) : null}
      {tab !== 'communities' && !showVoting && !showRecaps ? <HostBanner kind={tab === 'events' ? 'event' : 'activity'} /> : null}

      {showRecaps || showVoting ? null : (
      <Chips
        label={tr('explore.category')}
        selected={cat}
        onSelect={setCat}
        items={[{ key: '', label: tr('explore.all'), count: first?.all }, ...(first?.chips ?? []).filter((c) => c.count > 0 || c.key === cat || tab !== 'events').map((c) => ({ key: c.key, label: c.label, count: c.count }))]}
      />
      )}

      {q || filters.city ? (
        <Text variant="caption" tone="muted">
          {[q ? tr('explore.resultsFor', { q }) : '', filters.city ? tr('explore.inCity', { city: filters.city }) : ''].filter(Boolean).join(' · ')}
        </Text>
      ) : null}
      {first && items.length && !showRecaps && !showVoting ? (
        <Text variant="caption" weight="semibold" tone="muted" testID="explore-count">
          {`${first.total} ${noun} · ${countryName}`}
        </Text>
      ) : null}
    </View>
  );

  const empty = explore.isError && !first ? (
    <Card>
      <Text>{tr('explore.error')}</Text>
      <Button label={tr('common.retry')} variant="secondary" onPress={() => void explore.refetch()} />
    </Card>
  ) : !first ? (
    <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
  ) : (
    <Card testID="explore-empty">
      <Text weight="bold">{filters.city || country
          ? tr('explore.emptyTitleIn', { what: tr(`explore.noun.${tab}`, { count: 2 }), where: filters.city || countryName })
          : tr('explore.emptyTitle', { what: tr(`explore.noun.${tab}`, { count: 2 }) })}</Text>
      <Text tone="muted">{country ? tr('explore.emptyBodyCountry') : tr('explore.emptyBody')}</Text>
      {country ? <Button label={tr('explore.seeAllCountries')} variant="secondary" onPress={() => chooseCountry('')} /> : null}
    </Card>
  );

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <OfflineBanner />
      {showRecaps ? (
        <RecapFeed header={header} />
      ) : showVoting ? (
        <VotingList header={header} q={q} country={country} />
      ) : (
      <FlatList
        data={items}
        keyExtractor={(c) => `${c.type}:${c.id}`}
        contentContainerStyle={{ padding: t.space[4], gap: t.space[2] }}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        renderItem={({ item }) => <ExploreCardView card={item} saved={(saved.data ?? []).includes(`${SAVE_TYPE[item.type]}:${item.id}`)} onPress={() => open(item)} onSave={heart(item)} />}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (explore.hasNextPage && !explore.isFetchingNextPage) void explore.fetchNextPage();
        }}
        ListFooterComponent={explore.isFetchingNextPage ? <ActivityIndicator style={{ margin: t.space[4] }} color={t.colors.primary} /> : undefined}
        refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />}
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
    </SafeAreaView>
  );
}
