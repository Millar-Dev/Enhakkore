import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Badge, HRail, Icon, ImageWithFallback, PressableScale, Text, useTheme } from '@/ui';
import type { Showcase } from '@enhakkore/api-client';
import { slugOf, youTubeThumb, type PlaceCard } from './data';
import { localWhere } from './layout';

/** One card in the visits row: a video the team made, or a place the team visited. */
export interface ReelItem {
  key: string;
  slug: string;
  image: string | null;
  /** The video's title, or the place's name. */
  title: string;
  /** The place's name under a video; where the place is under a visit. */
  caption: string;
  video: boolean;
  sponsored: boolean;
}

/** The reel's width on a phone: two cards and a peek of the third at 360 points. */
export const REEL_WIDTH = 168;
/** Photo shape in the reel: 16:10. */
const REEL_RATIO = 1.6;

/**
 * The visits row: the team's latest videos first, then places they visited
 * that are not already featured above, at most twelve. A card with no place
 * page to open is left out rather than shown dead.
 */
export function reelItems(show: Pick<Showcase, 'videos' | 'visits'> | undefined, featured: PlaceCard[], countryName?: string | null): ReelItem[] {
  if (!show) return [];
  const featuredIds = new Set(featured.map((p) => p.id));
  return [
    ...(show.videos ?? []).map((v) => ({
      key: v.url,
      slug: slugOf(v.place.href),
      image: v.poster || youTubeThumb(v.url),
      title: v.title,
      caption: v.place.name,
      video: true,
      sponsored: !!v.place.sponsored,
    })),
    ...(show.visits ?? [])
      .filter((p) => !featuredIds.has(p.id))
      .map((p) => ({ key: p.id, slug: p.slug, image: p.image, title: p.name, caption: localWhere(p.where, countryName), video: false, sponsored: !!p.sponsored })),
  ]
    .filter((r): r is ReelItem => !!r.slug)
    .slice(0, 12);
}

/** What a screen reader says for a reel card. */
export function reelLabel(item: ReelItem, tr: (key: string) => string): string {
  return [item.video ? tr('xp.playVideo') : null, item.title, item.caption, item.sponsored ? tr('xp.paid') : null].filter(Boolean).join('. ');
}

/** The sideways row of videos and visits under the featured places. */
export function VisitsReel({ items, onOpen }: { items: ReelItem[]; onOpen: (item: ReelItem) => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <HRail gap={t.layout.cardGap} testID="xp-videos" contentContainerStyle={{ alignItems: 'stretch' }}>
      {items.map((item) => (
        <PressableScale
          key={item.key}
          testID="xp-reel-card"
          onPress={() => onOpen(item)}
          accessibilityRole="link"
          accessibilityLabel={reelLabel(item, tr)}
          scaleTo={t.motion.scale.card}
          containerStyle={{ width: REEL_WIDTH }}
          style={{ flex: 1, backgroundColor: t.colors.surface, borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, overflow: 'hidden' }}
        >
          <ImageWithFallback
            uri={item.image}
            width={REEL_WIDTH}
            ratio={REEL_RATIO}
            radius={0}
            fallbackIcon={item.video ? 'video' : 'map-pin'}
            recyclingKey={item.key}
            style={{ width: '100%' }}
            contentStyle={{ justifyContent: 'space-between', alignItems: 'flex-start', padding: t.space[2] }}
          >
            {item.video ? (
              <View testID="xp-reel-play" style={{ alignSelf: 'flex-end', width: 32, height: 32, borderRadius: t.radius.pill, backgroundColor: t.colors.scrim, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="play" size={t.layout.icon.sm} color={t.colors.onImage} />
              </View>
            ) : (
              <View />
            )}
            {item.sponsored ? <Badge label={tr('xp.paid')} size="sm" /> : null}
          </ImageWithFallback>
          <View style={{ padding: t.space[3], gap: 2 }}>
            <Text variant="label" weight="semibold" numberOfLines={2}>
              {item.title}
            </Text>
            {item.caption ? (
              <Text variant="caption" tone="muted" numberOfLines={2}>
                {item.caption}
              </Text>
            ) : null}
          </View>
        </PressableScale>
      ))}
    </HRail>
  );
}
