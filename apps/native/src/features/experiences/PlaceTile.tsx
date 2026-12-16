import type { PlaceSection } from '@enhakkore/api-client';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Badge, CATEGORY_ICON, FavouriteButton, ImageWithFallback, MediaMeta, PressableScale, Skeleton, Text, useTheme, type Theme } from '@/ui';
import type { PlaceCard } from './data';
import { SECTION_TONE } from './layout';

/** The grid photo's shape: 4:5 portrait, the same for every place. */
export const TILE_RATIO = 'poster' as const;
/** The save heart over the photo: a 32-point circle, 48 points to the finger. */
const HEART = 32;
/** How far the heart sits in from the photo's top and right edges. */
const HEART_INSET = 8;

/**
 * Where the heart sits on a tile, and where its 48-point touch area ends. The
 * touch area stays inside the tile (Android cuts a touch area off at its
 * parent's edge) and over the photo only, so a tap on the name always opens the
 * place and never saves it.
 */
export function tileHeart(t: Pick<Theme, 'touchTarget'>, width: number) {
  const slop = (t.touchTarget - HEART) / 2;
  const photoHeight = Math.round((width * 5) / 4);
  return {
    top: HEART_INSET,
    right: HEART_INSET,
    slop,
    /** The touch area: from the tile's top-right corner, `touch` points wide and high. */
    touch: HEART + slop * 2,
    insideTile: HEART_INSET - slop >= 0,
    overPhotoOnly: HEART_INSET + HEART + slop <= photoHeight,
  };
}

/** What a screen reader says for a place: its name, category, where it is and its labels. */
export function placeLabel(place: PlaceCard, tr: TFunction): string {
  return [place.name, place.category, place.where, place.visitedAt ? tr('xp.visitedBy') : null, place.sponsored ? tr('xp.paid') : null].filter(Boolean).join('. ');
}

export interface PlaceTileProps {
  place: PlaceCard;
  /** Where it is, as shown (the country left out when the screen names it); screen readers hear the full `place.where`. */
  location: string;
  width: number;
  /** The section, when known: picks the icon shown when the photo is missing or fails. */
  section?: PlaceSection | null;
  saved: boolean;
  /** Missing when saving is not possible (signed out): no heart. */
  onSave?: () => void;
  onPress: () => void;
  priority?: 'low' | 'normal' | 'high';
}

/**
 * One place in the photo grid: a 4:5 photo that fades in (a tinted icon when
 * there is none), the Visited and Paid promotion labels on it, the heart, then
 * the category, the name (up to three lines, never cut at one) and where it is.
 * No rating or price: the list does not carry them.
 */
export function PlaceTile({ place, location, width, section, saved, onSave, onPress, priority }: PlaceTileProps) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const heart = tileHeart(t, width);
  return (
    <View style={{ width }}>
      <PressableScale
        testID="xp-card"
        onPress={onPress}
        accessibilityRole="link"
        accessibilityLabel={placeLabel(place, tr)}
        scaleTo={t.motion.scale.card}
        containerStyle={{ flex: 1 }}
        style={{ flex: 1, backgroundColor: t.colors.surface, borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, overflow: 'hidden' }}
      >
        <ImageWithFallback
          uri={place.image}
          width={width}
          ratio={TILE_RATIO}
          radius={0}
          fallbackIcon={section ? CATEGORY_ICON[SECTION_TONE[section]] : 'image'}
          recyclingKey={place.id}
          priority={priority}
          style={{ width: '100%' }}
          contentStyle={{ justifyContent: 'flex-end', alignItems: 'flex-start', padding: t.space[2], gap: t.space[1] }}
        >
          {place.visitedAt ? <Badge label={tr('xp.visited')} tone="gold" icon="badge-check" size="sm" testID="xp-card-visited" /> : null}
          {place.sponsored ? <Badge label={tr('xp.paid')} size="sm" testID="xp-card-paid" /> : null}
        </ImageWithFallback>
        <View style={{ paddingHorizontal: t.space[3], paddingTop: t.space[3], paddingBottom: t.space[4], gap: t.space[1] }}>
          {place.category ? (
            <Text variant="micro" weight="semibold" tone="gold" numberOfLines={2} style={{ textTransform: 'uppercase', letterSpacing: 0.6 }}>
              {place.category}
            </Text>
          ) : null}
          <Text variant="heading" numberOfLines={3} style={{ fontSize: 16, lineHeight: 21 }}>
            {place.name}
          </Text>
          {location ? (
            <MediaMeta icon="map-pin" numberOfLines={3}>
              {location}
            </MediaMeta>
          ) : null}
        </View>
      </PressableScale>
      {onSave ? (
        <FavouriteButton
          saved={saved}
          onToggle={onSave}
          label={saved ? tr('explore.unsave', { title: place.name }) : tr('explore.save', { title: place.name })}
          size="sm"
          variant="overlay"
          testID="xp-save"
          style={{ position: 'absolute', top: heart.top, right: heart.right }}
        />
      ) : null}
    </View>
  );
}

/** Stand-ins for the first load only (never over saved places), shaped like the tiles. */
export function PlaceTileSkeleton({ width, columns, rows = 2, testID }: { width: number; columns: number; rows?: number; testID?: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const photo = Math.round((width * 5) / 4);
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={tr('common.loading')}
      accessibilityState={{ busy: true }}
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.layout.cardGap }}
    >
      {Array.from({ length: columns * rows }, (_, i) => (
        <View key={i} style={{ width, borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, overflow: 'hidden' }}>
          <Skeleton width="100%" height={photo} radius={0} />
          <View style={{ padding: t.space[3], gap: t.space[2] }}>
            <Skeleton width="45%" height={12} />
            <Skeleton width="85%" height={16} />
            <Skeleton width="60%" height={12} />
          </View>
        </View>
      ))}
    </View>
  );
}
