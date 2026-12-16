import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { Badge, HRail, MediaCard, MediaMeta, useTheme } from '@/ui';
import type { PlaceCard } from './data';
import { SECTION_TONE, localWhere, sectionOf } from './layout';
import { placeLabel } from './PlaceTile';

export interface FeaturedCarouselProps {
  /** The places the team featured (the showcase's `featured` list): never padded out with others. */
  places: PlaceCard[];
  /** The chosen country's name, left out of each location; missing with all countries. */
  countryName?: string | null;
  /** One card's width: the content width on a phone, half of it on a wide screen. */
  cardWidth: number;
  isSaved: (id: string) => boolean;
  /** Missing when saving is not possible (signed out): no hearts. */
  onSave?: (place: PlaceCard) => void;
  onOpen: (place: PlaceCard) => void;
}

/** Which card a scroll position shows: the nearest snap point, and the last card once the row is at its end. */
export function pageAt(x: number, interval: number, maxScroll: number, count: number): number {
  if (count <= 1 || interval <= 0) return 0;
  if (maxScroll > 0 && x >= maxScroll - 1) return count - 1;
  return Math.max(0, Math.min(count - 1, Math.round(x / interval)));
}

/**
 * The featured places: large photo cards that snap one at a time, with the
 * name and where it is on a dark veil, a gold "Featured" label, "Paid
 * promotion" when the business paid, and page dots under them. No rating:
 * the showcase does not carry one.
 */
export function FeaturedCarousel({ places, countryName, cardWidth, isSaved, onSave, onOpen }: FeaturedCarouselProps) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const gap = t.layout.cardGap;
  const interval = cardWidth + gap;
  const [page, setPage] = useState(0);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const next = pageAt(contentOffset.x, interval, contentSize.width - layoutMeasurement.width, places.length);
    if (next !== page) setPage(next);
  };

  return (
    <View style={{ gap: t.space[3] }}>
      <HRail gap={gap} snapToInterval={interval} snapToAlignment="start" decelerationRate="fast" disableIntervalMomentum onScroll={onScroll} testID="xp-featured-rail">
        {places.map((place, i) => {
          const section = sectionOf(place);
          const saved = isSaved(place.id);
          const where = localWhere(place.where, countryName);
          return (
            <MediaCard
              key={place.id}
              layout="overlay"
              ratio="card"
              width={cardWidth}
              image={place.image}
              category={section ? SECTION_TONE[section] : undefined}
              eyebrow={place.category}
              title={place.name}
              titleLines={2}
              meta={where ? <MediaMeta icon="map-pin">{where}</MediaMeta> : null}
              badges={
                <>
                  <Badge label={tr('xp.featuredBadge')} tone="gold" variant="solid" icon="star" size="sm" testID="xp-card-featured" />
                  {place.sponsored ? <Badge label={tr('xp.paid')} size="sm" testID="xp-card-paid" /> : null}
                </>
              }
              favourite={
                onSave
                  ? {
                      saved,
                      onToggle: () => onSave(place),
                      label: saved ? tr('explore.unsave', { title: place.name }) : tr('explore.save', { title: place.name }),
                      testID: 'xp-save',
                    }
                  : undefined
              }
              onPress={() => onOpen(place)}
              accessibilityLabel={`${tr('xp.featuredBadge')}. ${placeLabel(place, tr)}`}
              imagePriority={i === 0 ? 'high' : 'normal'}
              recyclingKey={place.id}
              testID="xp-card"
            />
          );
        })}
      </HRail>
      {places.length > 1 ? <PageDots count={places.length} active={page} /> : null}
    </View>
  );
}

/** Where the carousel is: a gold bar for the card in view, small dots for the rest. For the eye only; each card is read out on its own. */
function PageDots({ count, active }: { count: number; active: number }) {
  const t = useTheme();
  return (
    <View testID="xp-featured-dots" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 }}>
      {Array.from({ length: count }, (_, i) => (
        <View
          key={i}
          testID={i === active ? 'xp-featured-dot-active' : undefined}
          style={{ height: 6, width: i === active ? 18 : 6, borderRadius: t.radius.pill, backgroundColor: i === active ? t.colors.gold : t.colors.borderControl }}
        />
      ))}
    </View>
  );
}
