import type { RecapFilter } from '@enhakkore/api-client';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, View } from 'react-native';
import { api } from '@/core/api';
import { Button, Text, useTheme } from '@/ui';
import { RecapCard } from './RecapCard';
import { flattenRecaps, useRecaps } from './data';

/**
 * Recaps for one activity, member or community, a few at a time. Renders
 * nothing while there are none, unless `empty` is given.
 */
export function RecapsSection({ filter, title, showActivity = true, empty, action }: { filter: RecapFilter; title: string; showActivity?: boolean; empty?: string; action?: React.ReactNode }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const recaps = useRecaps(filter, 3);
  const items = flattenRecaps(recaps.data?.pages);
  if (!recaps.data && !action && !empty) return null;
  if (recaps.data && !items.length && !empty && !action) return null;
  return (
    <View style={{ gap: t.space[3] }} testID="recaps-section">
      <Text variant="heading" weight="bold" accessibilityRole="header">{title}</Text>
      {action}
      {!recaps.data ? <ActivityIndicator color={t.colors.primary} /> : null}
      {recaps.data && !items.length && empty ? <Text tone="muted">{empty}</Text> : null}
      {items.map((r) => (
        <RecapCard key={r.id} recap={r} showActivity={showActivity} />
      ))}
      {recaps.hasNextPage ? <Button label={tr('recaps.more')} variant="secondary" loading={recaps.isFetchingNextPage} onPress={() => void recaps.fetchNextPage()} /> : null}
    </View>
  );
}

/**
 * Recaps on an activity's page. People the server says may post (approved
 * participants, checked-in pass holders, the organiser) get "Share a recap",
 * which opens the composer in the app.
 */
export function ActivityRecaps({ activityId, title, empty }: { activityId: string; title?: string; empty?: string }) {
  const { t: tr } = useTranslation();
  const can = useQuery({ queryKey: ['recaps', 'eligibility', activityId], queryFn: () => api.recaps.eligibility(activityId) });
  const action = can.data?.canPost ? (
    <Button
      label={`📸 ${tr('recaps.share')}`}
      onPress={() => router.push(`/recaps/new?activity=${encodeURIComponent(activityId)}${title ? `&title=${encodeURIComponent(title)}` : ''}` as never)}
      testID="recap-start"
    />
  ) : undefined;
  return <RecapsSection filter={{ activity: activityId }} title={tr('recaps.title')} showActivity={false} action={action} empty={empty} />;
}
