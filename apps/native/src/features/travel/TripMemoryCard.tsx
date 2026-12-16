import type { TripListing } from '@enhakkore/api-client';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { sized } from '@/core/images';
import { Icon, PressableScale, StatusPill, Text, useTheme } from '@/ui';
import { CoverCaption, Fact, coverHeight } from './cardParts';
import { cardRange, titleSize, typeKey } from './format';
import { tripCardLabel } from './TripCard';
import { TripCover } from './TripCover';

export interface TripMemoryCardProps {
  trip: TripListing;
  /** The card's width in points: the cover is downloaded at this size. */
  width: number;
  locale: string;
  onPress: () => void;
  onPressIn?: () => void;
  priority?: 'high' | 'normal';
}

/**
 * A trip that has taken place, remembered rather than sold: the photo leads,
 * with a "Completed" mark, the trip's kind and its name in serif; under it the
 * dates it ran and where it went. No price and no places: it opens the trip's
 * page for the story and the itinerary.
 */
export function TripMemoryCard({ trip, width, locale, onPress, onPressIn, priority = 'normal' }: TripMemoryCardProps) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const range = cardRange(trip, locale);
  const kind = typeKey(trip.type);
  const cancelled = trip.stage === 'CANCELLED';
  return (
    <PressableScale
      testID="trip-card"
      accessibilityRole="link"
      accessibilityLabel={tripCardLabel(trip.title, range, trip.destinationLabel)}
      accessibilityHint={tr('travel.seeTrip')}
      onPress={onPress}
      onPressIn={onPressIn}
      scaleTo={t.motion.scale.card}
      style={{ width, backgroundColor: t.colors.surface, borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, overflow: 'hidden' }}
    >
      <View style={{ height: coverHeight(width, 3 / 2), backgroundColor: t.colors.skeleton }}>
        <TripCover
          uri={sized(trip.heroImage, width)}
          slug={trip.slug}
          label={trip.destinationLabel}
          recyclingKey={trip.slug}
          priority={priority}
          fallbackIcon="images"
          fallbackStyle={{ justifyContent: 'flex-start', paddingTop: t.space[10] }}
        />
        <StatusPill
          status={cancelled ? 'cancelled' : 'completed'}
          label={tr(cancelled ? 'travel.stage.CANCELLED' : 'travel.stage.COMPLETED')}
          variant="solid"
          size="sm"
          testID="trip-completed"
          style={{ position: 'absolute', top: t.space[4], left: t.space[4] }}
        />
        <CoverCaption>
          {kind ? (
            <Text variant="micro" weight="bold" tone="gold" numberOfLines={1} style={{ textTransform: 'uppercase', letterSpacing: 0.6 }}>
              {tr(kind)}
            </Text>
          ) : null}
          <Text variant="title" numberOfLines={4} style={titleSize(trip.title, t.type.title)}>
            {trip.title}
          </Text>
        </CoverCaption>
      </View>
      <View style={{ paddingHorizontal: t.space[4], paddingTop: t.space[2], paddingBottom: t.space[4], gap: t.space[2] }}>
        {range ? (
          <Fact icon="calendar-days" testID="trip-dates">
            <Text weight="medium">{range}</Text>
          </Fact>
        ) : null}
        {trip.destinationLabel ? (
          <Fact icon="map-pin" testID="trip-destination">
            <Text>{trip.destinationLabel}</Text>
          </Fact>
        ) : null}
        <View aria-hidden style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: t.space[1], marginTop: t.space[1] }}>
          <Text variant="label" weight="semibold" tone="gold">
            {tr('travel.seeTrip')}
          </Text>
          <Icon name="arrow-right" size={t.layout.icon.sm} color={t.colors.gold} strokeWidth={t.layout.icon.strokeActive} />
        </View>
      </View>
    </PressableScale>
  );
}
