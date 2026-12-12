import type { PredictionMatch, PredictionPick } from '@enhakkore/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { AccountButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { Segmented } from '../explore/Chips';
import { ClubsView } from './ClubsView';
import { PREDICTION_TABS, kickoff, useCommunity, useFeed, type PredictionsTab } from './data';
import { StatusPill, Teams } from './parts';

/**
 * Predictions (store-safe): the team's football predictions by match, with
 * Today, Upcoming, Live and Results, the team's record, and the predictions
 * chat. Odds, bookmakers and booking codes stay on the website only.
 * Teams & Clubs (live scores, fixtures and results, league tables) sits
 * beside it behind the section switch.
 */
export function PredictionsScreen() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const [section, setSection] = useState<'predictions' | 'clubs'>('predictions');
  const [tab, setTab] = useState<PredictionsTab>('today');
  const feed = useFeed(tab);
  const pull = usePullRefresh(feed.refetch);
  const openChat = usePredictionsChat();
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const record = feed.data?.record;

  // Title and the Predictions | Teams & Clubs switch, the same in both sections.
  const top = (
    <View style={{ gap: t.space[3] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <Text variant="title" accessibilityRole="header">{tr('tabs.predictions')}</Text>
          <Text tone="muted">{section === 'clubs' ? tr('clubs.subtitle') : tr('predictions.subtitle')}</Text>
        </View>
        <AccountButton />
      </View>
      <Segmented
        items={[['predictions', tr('predictions.section')], ['clubs', tr('clubs.title')]]}
        selected={section}
        onSelect={setSection}
        label={tr('tabs.predictions')}
      />
    </View>
  );

  if (section === 'clubs')
    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
        <OfflineBanner />
        <ClubsView header={top} />
      </SafeAreaView>
    );

  const header = (
    <View style={{ gap: t.space[3], marginBottom: t.space[2] }}>
      {top}
      <View style={{ borderRadius: 12, padding: t.space[3], backgroundColor: 'rgba(217,180,106,0.16)' }}>
        <Text variant="caption">{tr('predictions.disclaimer')}</Text>
      </View>
      {record && record.won + record.lost > 0 ? (
        <View style={{ flexDirection: 'row', gap: t.space[2] }} accessibilityLabel={tr('predictions.recordLabel', { won: record.won, lost: record.lost })}>
          <Stat label={tr('predictions.won')} value={String(record.won)} />
          <Stat label={tr('predictions.lost')} value={String(record.lost)} />
          <Stat label={tr('predictions.accuracy')} value={record.accuracy != null ? `${record.accuracy}%` : '–'} />
        </View>
      ) : null}
      <Button label={tr('predictions.openChat')} variant="secondary" loading={openChat.busy} onPress={() => void openChat.open()} testID="predictions-chat" />
      <Segmented items={PREDICTION_TABS.map((k) => [k, tr(`predictions.tab.${k}`)] as [PredictionsTab, string])} selected={tab} onSelect={setTab} label={tr('tabs.predictions')} />
    </View>
  );

  const list = feed.data?.matches ?? [];
  let empty: ReactElement;
  if (feed.isPending) empty = <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />;
  else if (feed.isError && !feed.data)
    empty = (
      <Card>
        <Text>{errorMessage(feed.error)}</Text>
        <Button label={tr('common.retry')} variant="secondary" onPress={() => void feed.refetch()} />
      </Card>
    );
  else
    empty = (
      <Card>
        <Text weight="semibold">{tr(`predictions.empty.${tab}`)}</Text>
        <Text tone="muted">{tr('predictions.emptyBody')}</Text>
      </Card>
    );

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <OfflineBanner />
      <FlatList
        data={list}
        keyExtractor={(g) => g.match.id}
        contentContainerStyle={{ padding: t.space[4], gap: t.space[3] }}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        renderItem={({ item }) => <MatchCard match={item.match} picks={item.selections} locale={locale} />}
        refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />}
        testID="predictions-list"
      />
    </SafeAreaView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center', borderRadius: 12, paddingVertical: t.space[2], borderWidth: 1, borderColor: t.colors.border }}>
      <Text variant="heading" weight="bold">{value}</Text>
      <Text variant="caption" tone="muted">{label}</Text>
    </View>
  );
}

function MatchCard({ match, picks, locale }: { match: PredictionMatch; picks: PredictionPick[]; locale: string }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={() => router.push(`/predictions/match/${encodeURIComponent(match.id)}`)}
      accessibilityRole="link"
      accessibilityLabel={`${match.home.name} – ${match.away.name}`}
      testID="prediction-card"
      style={({ pressed }) => ({ borderRadius: 16, padding: t.space[4], gap: t.space[3], borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, opacity: pressed ? 0.9 : 1 })}
    >
      <Text variant="caption" tone="muted" numberOfLines={1}>{[match.league.name, kickoff(match.kickoffAt, locale)].filter(Boolean).join(' · ')}</Text>
      <Teams match={match} />
      <View style={{ gap: t.space[2], borderTopWidth: 1, borderTopColor: t.colors.border, paddingTop: t.space[3] }}>
        {picks.map((p) => (
          <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
            <View style={{ flex: 1 }}>
              <Text variant="caption" tone="muted">{p.marketLabel}</Text>
              <Text weight="bold">{p.label}</Text>
            </View>
            <StatusPill status={p.status} />
          </View>
        ))}
      </View>
    </Pressable>
  );
}

/** Opens the Predictions Community chat, joining it first when needed (as the website's Open chat). */
export function usePredictionsChat() {
  const { t: tr } = useTranslation();
  const community = useCommunity();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      const info = community.data ?? (await community.refetch()).data;
      const c = info?.community;
      if (!c) {
        Alert.alert(tr('predictions.openChat'), tr('predictions.noChat'));
        return;
      }
      if (!info?.joined) {
        await api.predictions.join(c.slug);
        void client.invalidateQueries({ queryKey: ['predictions', 'community'] });
      }
      const { id } = await api.chats.openGroup('COMMUNITY', c.id);
      router.push(`/chats/group/${id}`);
    } catch (error) {
      Alert.alert(tr('predictions.openChat'), errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  return { open, busy };
}
