import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { GradientFill, Icon, Text, useReducedMotion, useTheme, type IconName } from '@/ui';

export interface TripCoverProps {
  /** The photo's full address (pass it through `sized`), or null when the trip has none. */
  uri: string | null;
  /** The trip, named in the development warning when the photo cannot be loaded. */
  slug: string;
  /** The destination, written on the panel that stands in for a missing photo. */
  label?: string | null;
  /** What the photo shows, for screen readers. Leave it out for a decorative cover. */
  accessibilityLabel?: string;
  /** Keeps a recycled row from flashing the previous trip's photo. Default: the address. */
  recyclingKey?: string;
  /** Load before other photos (the first card on screen: 'high'). */
  priority?: 'low' | 'normal' | 'high';
  /** The stand-in panel's icon. Default 'plane'. */
  fallbackIcon?: IconName;
  /** Lays out the stand-in panel's icon and label (to keep them clear of text drawn over the cover). */
  fallbackStyle?: StyleProp<ViewStyle>;
}

/**
 * A trip photo filling its frame or, when there is no photo or it cannot be
 * loaded, a designed panel (a slate gradient, a plane and the destination):
 * never a blank box and never an unrelated photograph. The photo is kept in
 * memory and on disk and fades in over the frame's placeholder (at once with
 * reduced motion or from the cache). A failed address is reported in
 * development so the file can be fixed where it is stored.
 */
export function TripCover({ uri, slug, label, accessibilityLabel, recyclingKey, priority, fallbackIcon = 'plane', fallbackStyle }: TripCoverProps) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  if (uri && failedUri !== uri) {
    return (
      <Image
        source={{ uri }}
        style={{ width: '100%', height: '100%' }}
        contentFit="cover"
        cachePolicy="memory-disk"
        recyclingKey={recyclingKey ?? uri}
        priority={priority}
        transition={reduce ? null : { duration: t.motion.duration.card, effect: 'cross-dissolve', timing: 'ease-out', skipOnCacheHit: 'all' }}
        accessible={!!accessibilityLabel}
        accessibilityLabel={accessibilityLabel}
        accessibilityIgnoresInvertColors
        testID="trip-cover"
        onError={(event) => {
          setFailedUri(uri);
          if (__DEV__) console.warn(`[travel] photo for "${slug}" did not load: ${uri}`, event.error);
        }}
      />
    );
  }
  return (
    <View testID="trip-cover-fallback" style={[styles.fill, { alignItems: 'center', justifyContent: 'center', gap: t.space[2], padding: t.space[4] }, fallbackStyle]}>
      <GradientFill
        direction="diagonal"
        stops={[
          { offset: 0, color: t.colors.skeletonHighlight },
          { offset: 1, color: t.colors.surface },
        ]}
      />
      <View style={{ width: t.space[12], height: t.space[12], borderRadius: t.space[6], alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.goldSoft }}>
        <Icon name={fallbackIcon} size={t.layout.icon.lg} color={t.colors.gold} />
      </View>
      {label ? (
        <Text variant="caption" weight="medium" tone="muted" center>
          {label}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, width: '100%', height: '100%' },
});
