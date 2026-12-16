import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList } from 'react-native';
import { useOnline } from '@/core/net/useOnline';
import { EmptyState, ErrorState, useGutter, usePullRefresh, useRefreshControl, useTheme } from '@/ui';
import { exploreListStyle } from '../explore/listStyle';
import { RecapCard, RecapCardSkeleton } from './RecapCard';
import { flattenRecaps, useRecaps } from './data';

/**
 * The recap feed under Explore → Activities → Recaps, newest first. Saved recaps
 * show at once and refresh in the background; the skeleton only shows when there
 * is nothing saved yet.
 */
export function RecapFeed({ header }: { header: ReactElement }) {
  const t = useTheme();
  const gutter = useGutter();
  const online = useOnline();
  const { t: tr } = useTranslation();
  const feed = useRecaps({});
  const pull = usePullRefresh(feed.refetch);
  const refreshControl = useRefreshControl(pull);
  const items = flattenRecaps(feed.data?.pages);
  return (
    <FlatList
      data={items}
      keyExtractor={(r) => r.id}
      // The same padding as Discover, so the shared Explore header does not move when Recaps opens.
      contentContainerStyle={exploreListStyle(t, gutter)}
      ListHeaderComponent={header}
      renderItem={({ item }) => <RecapCard recap={item} />}
      ListEmptyComponent={
        feed.isError && !feed.data ? (
          <ErrorState
            testID="recaps-error"
            offline={!online}
            body={online ? tr('recaps.error') : undefined}
            onRetry={() => void feed.refetch()}
            retrying={feed.isFetching}
            style={{ marginTop: t.space[4] }}
          />
        ) : !feed.data ? (
          <RecapCardSkeleton count={2} testID="recaps-loading" />
        ) : (
          <EmptyState testID="recaps-empty" icon="images" title={tr('recaps.emptyTitle')} body={tr('recaps.emptyBody')} style={{ marginTop: t.space[2] }} />
        )
      }
      onEndReachedThreshold={0.5}
      onEndReached={() => {
        if (feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage();
      }}
      ListFooterComponent={feed.isFetchingNextPage ? <RecapCardSkeleton count={1} testID="recaps-more" /> : undefined}
      refreshControl={refreshControl}
      testID="recap-feed"
    />
  );
}
