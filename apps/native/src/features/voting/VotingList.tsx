import { router } from 'expo-router';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { useOnline } from '@/core/net/useOnline';
import {
  Badge,
  EmptyState,
  ErrorState,
  FilterChips,
  Icon,
  MediaCard,
  MediaMeta,
  SectionHeader,
  Skeleton,
  StatusPill,
  Text,
  useGutter,
  usePullRefresh,
  useRefreshControl,
  useTheme,
  type PillStatus,
} from '@/ui';
import { exploreListStyle } from '../explore/listStyle';
import { FILTERS, sectionsFor, shortDate, useVotingList, type CampaignCard, type FilterKey, type Phase } from './data';

/** Each campaign phase as the app's one status colour: open green, paused amber, upcoming blue, closed grey. */
export const PHASE_STATUS: Record<Phase, PillStatus> = { OPEN: 'open', PAUSED: 'pending', UPCOMING: 'upcoming', CLOSED: 'closed' };

/**
 * A phase's pill colours from the theme (the same pairs StatusPill uses): the
 * status colour on its own soft tint, slate and mist when closed. Kept for the
 * campaign page, which draws its own pill.
 */
export function usePhaseColors() {
  const t = useTheme();
  return (phase: Phase) =>
    phase === 'OPEN'
      ? { bg: t.colors.successSurface, fg: t.colors.success }
      : phase === 'PAUSED'
        ? { bg: t.colors.warningSurface, fg: t.colors.warning }
        : phase === 'UPCOMING'
          ? { bg: t.colors.infoSurface, fg: t.colors.info }
          : { bg: t.colors.surfaceRaised, fg: t.colors.textMuted };
}

/** A campaign's cover: 2:1, as on Explore's cards. */
const COVER_RATIO = 2;

/**
 * Explore → Events → Voting. Shows the saved copy at once and refreshes in
 * the background. No vote counts or rankings here: only campaign facts.
 */
export function VotingList({ header, q, country }: { header: ReactElement; q: string; country: string }) {
  const t = useTheme();
  const gutter = useGutter();
  const online = useOnline();
  const { t: tr } = useTranslation();
  const [filter, setFilter] = useState<FilterKey>('all');
  const [category, setCategory] = useState('');
  const list = useVotingList(q, country, category);
  const pull = usePullRefresh(list.refetch);
  const refreshControl = useRefreshControl(pull);
  const data = list.data;
  const sections = sectionsFor(data, filter);

  return (
    <ScrollView
      // The same padding as Discover, so the shared Explore header does not move when Voting opens.
      contentContainerStyle={exploreListStyle(t, gutter)}
      refreshControl={refreshControl}
      keyboardShouldPersistTaps="handled"
      testID="voting-list"
    >
      {header}
      {/* Flush under the header, where Discover's category chips sit, so the chip row does not move between All events and Voting. */}
      <View style={{ marginTop: -t.layout.cardGap }}>
        <FilterChips label={tr('voting.status')} size="sm" selected={filter} onSelect={setFilter} items={FILTERS.map((k) => ({ key: k, label: tr(`voting.filters.${k}`) }))} testID="voting-status" />
        {data && data.categories.length > 1 ? (
          <FilterChips
            label={tr('explore.category')}
            size="sm"
            selected={category}
            onSelect={setCategory}
            items={[{ key: '', label: tr('voting.allCategories') }, ...data.categories.map((c) => ({ key: c.key, label: c.key, count: c.count > 0 ? c.count : undefined }))]}
            testID="voting-cats"
          />
        ) : null}
      </View>

      {list.isError && !data ? (
        <ErrorState testID="voting-error" offline={!online} body={online ? tr('voting.loadError') : undefined} onRetry={() => void list.refetch()} retrying={list.isFetching} style={{ marginTop: t.space[4] }} />
      ) : !data ? (
        <Skeleton.Card ratio={COVER_RATIO} count={2} testID="voting-loading" />
      ) : sections.length === 0 ? (
        <EmptyState testID="voting-empty" icon="trophy" title={tr('voting.emptyTitle')} body={tr('voting.emptyBody')} style={{ marginTop: t.space[2] }} />
      ) : (
        sections.map(([key, items]) => (
          <View key={key} style={{ gap: t.space[2] }}>
            <SectionHeader title={tr(`voting.sections.${key}`)} testID={`voting-section-${key}`} />
            <View style={{ gap: t.layout.cardGap }}>
              {items.map((c) => (
                <CampaignRow key={`${key}-${c.id}`} c={c} />
              ))}
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
}

/**
 * One campaign, drawn like Explore's cards: the cover with its category top-left
 * and its phase bottom-left, then the title, when it closes (or opens), where,
 * who organises it, how many candidates, and Vote or View.
 */
function CampaignRow({ c }: { c: CampaignCard }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const when = c.phase === 'UPCOMING' ? tr('voting.opens', { when: shortDate(c.opensAt) }) : c.phase === 'CLOSED' ? tr('voting.closed', { when: shortDate(c.closesAt) }) : tr('voting.closes', { when: shortDate(c.closesAt) });
  const action = c.phase === 'OPEN' ? tr('voting.vote') : tr('voting.view');
  const phase = tr(`voting.phase.${c.phase}`);
  const by = tr('voting.by', { name: c.organiserName });
  const candidates = tr('voting.candidates', { count: c.candidates });
  return (
    <MediaCard
      image={c.coverImage}
      ratio={COVER_RATIO}
      fallbackIcon="trophy"
      title={c.title}
      badges={c.category ? <Badge label={c.category} tone="gold" size="sm" testID="voting-card-category" /> : undefined}
      bottomBadges={<StatusPill status={PHASE_STATUS[c.phase]} label={phase} size="sm" testID="voting-card-phase" />}
      meta={
        <>
          <MediaMeta icon="clock" tone="default">
            {when}
          </MediaMeta>
          {c.country ? <MediaMeta icon="map-pin">{c.country.name}</MediaMeta> : null}
          <MediaMeta icon="user">{by}</MediaMeta>
          <MediaMeta icon="users">{candidates}</MediaMeta>
        </>
      }
      footer={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
          <Text variant="label" weight="semibold" tone="gold">
            {action}
          </Text>
          <Icon name="chevron-right" size={t.layout.icon.sm} color={t.colors.gold} />
        </View>
      }
      onPress={() => router.push(`/voting/${c.slug}` as never)}
      // One sentence for screen readers, as Explore's cards have.
      accessibilityLabel={[c.title, phase, c.category, when, c.country?.name, by, candidates].filter(Boolean).join('. ')}
      recyclingKey={c.id}
      testID={`voting-card-${c.slug}`}
    />
  );
}
