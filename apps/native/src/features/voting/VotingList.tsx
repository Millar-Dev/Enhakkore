import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { sized } from '@/core/images';
import { router } from 'expo-router';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { Button, Card, Text, useTheme } from '@/ui';
import { Chips } from '../explore/Chips';
import { FILTERS, sectionsFor, shortDate, useVotingList, type CampaignCard, type FilterKey, type Phase } from './data';

export function usePhaseColors() {
  const t = useTheme();
  return (phase: Phase) =>
    phase === 'OPEN'
      ? { bg: '#e8f8ee', fg: '#0b6b3a' }
      : phase === 'PAUSED'
        ? { bg: '#fff4dc', fg: '#8a5a00' }
        : phase === 'UPCOMING'
          ? { bg: '#eaf1ff', fg: '#1d4ed8' }
          : { bg: t.colors.surfaceRaised, fg: t.colors.textMuted };
}

/**
 * Explore → Events → Voting. Shows the saved copy at once and refreshes in
 * the background. No vote counts or rankings here: only campaign facts.
 */
export function VotingList({ header, q, country }: { header: ReactElement; q: string; country: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [filter, setFilter] = useState<FilterKey>('all');
  const [category, setCategory] = useState('');
  const list = useVotingList(q, country, category);
  const data = list.data;
  const sections = sectionsFor(data, filter);

  return (
    <ScrollView
      contentContainerStyle={{ padding: t.space[4], gap: t.space[3], paddingBottom: t.space[10] }}
      refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => void list.refetch()} tintColor={t.colors.primary} />}
      keyboardShouldPersistTaps="handled"
      testID="voting-list"
    >
      {header}
      <Chips label={tr('voting.status')} selected={filter} onSelect={(k) => setFilter(k as FilterKey)} items={FILTERS.map((k) => ({ key: k, label: tr(`voting.filters.${k}`) }))} />
      {data && data.categories.length > 1 ? (
        <Chips label={tr('explore.category')} selected={category} onSelect={setCategory} items={[{ key: '', label: tr('voting.allCategories') }, ...data.categories.map((c) => ({ key: c.key, label: c.key, count: c.count }))]} />
      ) : null}

      {list.isError && !data ? (
        <Card>
          <Text>{tr('voting.loadError')}</Text>
          <Button label={tr('common.retry')} variant="secondary" onPress={() => void list.refetch()} />
        </Card>
      ) : !data ? (
        <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
      ) : sections.length === 0 ? (
        <Card testID="voting-empty">
          <Text weight="bold">{tr('voting.emptyTitle')}</Text>
          <Text tone="muted">{tr('voting.emptyBody')}</Text>
        </Card>
      ) : (
        sections.map(([key, items]) => (
          <View key={key} style={{ gap: t.space[2] }}>
            <Text variant="heading">{tr(`voting.sections.${key}`)}</Text>
            {items.map((c) => <CampaignRow key={`${key}-${c.id}`} c={c} />)}
          </View>
        ))
      )}
    </ScrollView>
  );
}

function CampaignRow({ c }: { c: CampaignCard }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const colors = usePhaseColors()(c.phase);
  const when = c.phase === 'UPCOMING' ? tr('voting.opens', { when: shortDate(c.opensAt) }) : c.phase === 'CLOSED' ? tr('voting.closed', { when: shortDate(c.closesAt) }) : tr('voting.closes', { when: shortDate(c.closesAt) });
  return (
    <Pressable onPress={() => router.push(`/voting/${c.slug}` as never)} accessibilityRole="link" accessibilityLabel={c.title} testID={`voting-card-${c.slug}`} style={({ pressed }) => ({ borderRadius: 20, overflow: 'hidden', backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border, opacity: pressed ? 0.9 : 1 })}>
      <View style={{ aspectRatio: 2.2, backgroundColor: '#0b1f3a', alignItems: 'center', justifyContent: 'center' }}>
        {c.coverImage ? <Image source={{ uri: sized(c.coverImage, 430) }} style={{ position: 'absolute', inset: 0 }} contentFit="cover" transition={150} recyclingKey={c.id} accessibilityIgnoresInvertColors /> : <Text style={{ fontSize: 40 }}>🗳️</Text>}
        <View style={{ position: 'absolute', left: 10, top: 10, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: colors.bg }}>
          <Text variant="caption" weight="bold" style={{ color: colors.fg }}>{tr(`voting.phase.${c.phase}`)}</Text>
        </View>
      </View>
      <View style={{ padding: t.space[3], gap: 4 }}>
        <Text variant="caption" weight="bold" tone="muted" style={{ textTransform: 'uppercase', letterSpacing: 0.6 }} numberOfLines={1}>{[c.category, c.country?.name].filter(Boolean).join(' · ')}</Text>
        <Text weight="bold" numberOfLines={2}>{c.title}</Text>
        <Text variant="caption" tone="muted" numberOfLines={1}>{tr('voting.by', { name: c.organiserName })}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
          <Ionicons name="time-outline" size={14} color={t.colors.textMuted} />
          <Text variant="caption" style={{ flex: 1 }} numberOfLines={1}>{when}</Text>
          <Text variant="caption" tone="muted">{tr('voting.candidates', { count: c.candidates })}</Text>
          <Text variant="caption" weight="bold" style={{ color: t.colors.primary }}>{c.phase === 'OPEN' ? tr('voting.vote') : tr('voting.view')}</Text>
        </View>
      </View>
    </Pressable>
  );
}
