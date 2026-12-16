import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { HRail, Icon, ImageWithFallback, PressableScale, Text, useTheme } from '@/ui';
import { GALLERY_SHOWN } from './display';

/** A gallery tile: 4:5, about two and a half to a phone's width. */
export const GALLERY_TILE = 136;

export interface ProjectGalleryProps {
  /** The project's title, for screen readers. */
  title: string;
  /** Its photographs beyond the cover, in the order stored. */
  photos: string[];
  /** All its photographs, cover included (the count the project page shows). */
  total: number;
  /** Opens the project, where every photograph can be swiped through. */
  onOpen: () => void;
}

/**
 * A project's own photographs in a row that runs to the screen edges. Each
 * opens the project; after the first few, one tile says how many there are
 * in all. No captions: the records do not store any.
 */
export function ProjectGallery({ title, photos, total, onOpen }: ProjectGalleryProps) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const shown = photos.slice(0, GALLERY_SHOWN);
  const rest = total > shown.length + 1;
  return (
    <HRail gap={t.space[2]} testID="impact-gallery">
      {shown.map((src, i) => (
        <PressableScale
          key={src}
          onPress={onOpen}
          accessibilityRole="link"
          // The cover is photo 1 on the project page; these follow it.
          accessibilityLabel={tr('impact.photoOf', { title, n: i + 2, total })}
          scaleTo={t.motion.scale.card}
          testID="impact-gallery-photo"
        >
          <ImageWithFallback uri={src} width={GALLERY_TILE} ratio="poster" recyclingKey={src} priority={i < 3 ? 'normal' : 'low'} />
        </PressableScale>
      ))}
      {rest ? (
        <PressableScale
          onPress={onOpen}
          accessibilityRole="link"
          accessibilityLabel={tr('impact.allPhotos', { count: total })}
          scaleTo={t.motion.scale.card}
          testID="impact-gallery-all"
          style={{
            width: GALLERY_TILE,
            aspectRatio: t.layout.ratio.poster,
            borderRadius: t.radius.image,
            borderWidth: 1,
            borderColor: t.colors.border,
            backgroundColor: t.colors.surface,
            alignItems: 'center',
            justifyContent: 'center',
            gap: t.space[2],
            padding: t.space[3],
          }}
        >
          <View style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.goldSoft }}>
            <Icon name="images" size={t.layout.icon.md} color={t.colors.gold} />
          </View>
          <Text variant="label" weight="semibold" center>
            {tr('impact.allPhotos', { count: total })}
          </Text>
        </PressableScale>
      ) : null}
    </HRail>
  );
}
