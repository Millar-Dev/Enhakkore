import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage } from '@/core/errors';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { kickoff, useMatch } from './data';
import { StatusPill, Teams } from './parts';
import { usePredictionsChat } from './PredictionsScreen';

/**
 * One match: the score (live while it is played), and each of the team's
 * predictions on it with the reasoning and the result. No odds, bookmakers or
 * booking codes (see data.ts).
 */
export function MatchScreen({ id }: { id: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const query = useMatch(id);
  const pull = usePullRefresh(query.refetch);
  const chat = usePredictionsChat();
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const back = () => (router.canGoBack() ? router.back() : router.replace('/predictions'));
  const data = query.data;

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="prediction-match">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingHorizontal: t.space[4], paddingVertical: t.space[2] }}>
        <Pressable onPress={back} accessibilityRole="button" accessibilityLabel={tr('common.back')} hitSlop={10}>
          <Ionicons name="chevron-back" size={26} color={t.colors.text} />
        </Pressable>
        <Text variant="heading" weight="bold" style={{ flex: 1 }} numberOfLines={1}>
          {data ? `${data.match.home.name} – ${data.match.away.name}` : tr('tabs.predictions')}
        </Text>
      </View>
      {!data ? (
        query.isError ? (
          <Card style={{ margin: t.space[4] }}>
            <Text>{errorMessage(query.error)}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
          </Card>
        ) : (
          <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        )
      ) : (
        <ScrollView contentContainerStyle={{ padding: t.space[4], gap: t.space[4] }} refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />}>
          <Card>
            <Text variant="caption" tone="muted">{[data.match.league.name, data.match.league.round].filter(Boolean).join(' · ')}</Text>
            <Teams match={data.match} large />
            <Text tone="muted">{`🕒 ${kickoff(data.match.kickoffAt, locale)}`}</Text>
            {data.match.venue ? <Text tone="muted">{`🏟️ ${data.match.venue}`}</Text> : null}
          </Card>

          <Text variant="heading" weight="bold" accessibilityRole="header">{tr('predictions.ourPredictions')}</Text>
          {data.selections.map((s) => (
            <Card key={s.id}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: t.space[2] }}>
                <View style={{ flex: 1 }}>
                  <Text variant="caption" tone="muted">{s.marketLabel}</Text>
                  <Text variant="heading" weight="bold">{s.label}</Text>
                </View>
                <StatusPill status={s.status} />
              </View>
              {s.analysis ? <Text style={{ lineHeight: 21 }}>{s.analysis}</Text> : null}
            </Card>
          ))}

          <Text variant="caption" tone="muted">{tr('predictions.disclaimer')}</Text>
          <Button label={tr('predictions.discuss')} variant="secondary" loading={chat.busy} onPress={() => void chat.open()} />
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
