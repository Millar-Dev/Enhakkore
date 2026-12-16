import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Skeleton, SkeletonCard, useTheme } from '@/ui';
import { coverHeight } from './cardParts';

/**
 * The first visit with nothing saved yet: the shape of what is coming, read
 * once as "Loading…". Upcoming shows a package card (cover, four facts, the
 * button); Completed shows two photo cards.
 */
export function TravelSkeleton({ kind, width }: { kind: 'upcoming' | 'completed'; width: number }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  if (kind === 'completed') return <SkeletonCard ratio={3 / 2} count={2} testID="travel-skeleton" />;
  return (
    <View
      testID="travel-skeleton"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={tr('common.loading')}
      accessibilityState={{ busy: true }}
      style={{ borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, overflow: 'hidden' }}
    >
      <Skeleton height={coverHeight(width)} radius={0} />
      <View style={{ padding: t.space[4], gap: t.space[3] }}>
        <Skeleton width="72%" height={16} />
        <Skeleton width="48%" height={14} />
        <Skeleton width="40%" height={14} />
        <Skeleton width="56%" height={20} />
        <Skeleton height={t.touchTarget} radius={t.radius.pill} style={{ marginTop: t.space[1] }} />
      </View>
    </View>
  );
}
