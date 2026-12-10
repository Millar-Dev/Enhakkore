import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, RefreshControl } from 'react-native';
import { Button, Card, Text, useTheme } from '@/ui';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { RecapCard } from './RecapCard';
import { flattenRecaps, useRecaps } from './data';

/** The recap feed under Explore → Activities → Recaps, newest first. */
export function RecapFeed({ header }: { header: ReactElement }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const feed = useRecaps({});
  const pull = usePullRefresh(feed.refetch);
  const items = flattenRecaps(feed.data?.pages);
  return (
    <FlatList
      data={items}
      keyExtractor={(r) => r.id}
      contentContainerStyle={{ padding: t.space[4], gap: t.space[3] }}
      ListHeaderComponent={header}
      renderItem={({ item }) => <RecapCard recap={item} />}
      ListEmptyComponent={
        feed.isError ? (
          <Card>
            <Text>{tr('recaps.error')}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void feed.refetch()} />
          </Card>
        ) : !feed.data ? (
          <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        ) : (
          <Card testID="recaps-empty">
            <Text weight="bold">{tr('recaps.emptyTitle')}</Text>
            <Text tone="muted">{tr('recaps.emptyBody')}</Text>
          </Card>
        )
      }
      onEndReachedThreshold={0.5}
      onEndReached={() => {
        if (feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage();
      }}
      ListFooterComponent={feed.isFetchingNextPage ? <ActivityIndicator style={{ margin: t.space[4] }} color={t.colors.primary} /> : undefined}
      refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />}
      testID="recap-feed"
    />
  );
}
