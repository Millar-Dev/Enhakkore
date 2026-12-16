import { useState, type ReactNode } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import { GradientFill, Icon, useTheme, type IconName } from '@/ui';

/** The tallest a cover gets on a wide screen (tablets, the web), so a card never fills the whole window. */
const MAX_COVER = 400;

/** A cover's height for a card this wide: 4:3 on phones, capped on wide screens. */
export function coverHeight(width: number, ratio = 4 / 3): number {
  return Math.round(Math.min(width / ratio, MAX_COVER));
}

/**
 * Text along the bottom of a cover. The photo melts into the card below it: a
 * fade in the card's own colour starts a little above the text and is nearly
 * solid behind it, so every line reads over any photo, however bright, and the
 * cover has no hard edge where the details begin.
 */
export function CoverCaption({ children, testID }: { children: ReactNode; testID?: string }) {
  const t = useTheme();
  const fade = t.space[12];
  const [height, setHeight] = useState(0);
  // The share of the box (from the bottom) behind the text.
  const solid = height > fade ? (height - fade) / height : 0.6;
  const top = 1 - solid;
  const surface = t.colors.surface;
  return (
    <View
      testID={testID}
      onLayout={(e: LayoutChangeEvent) => setHeight(Math.round(e.nativeEvent.layout.height))}
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: fade, paddingHorizontal: t.space[4], paddingBottom: t.space[3], gap: t.space[2], pointerEvents: 'box-none' }}
    >
      <GradientFill
        stops={[
          { offset: 0, color: surface, opacity: 0 },
          { offset: top * 0.45, color: surface, opacity: 0.25 },
          { offset: top * 0.8, color: surface, opacity: 0.7 },
          { offset: top, color: surface, opacity: 0.9 },
          { offset: 1, color: surface, opacity: 1 },
        ]}
      />
      {children}
    </View>
  );
}

/** One fact on a card: a small icon and its words (or a row of words and badges). */
export function Fact({ icon, children, testID }: { icon: IconName; children: ReactNode; testID?: string }) {
  const t = useTheme();
  return (
    <View testID={testID} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: t.space[3] }}>
      {/* The icon sits on the first line's centre, whatever the text size. */}
      <View aria-hidden style={{ height: t.type.body.lineHeight, justifyContent: 'center' }}>
        <Icon name={icon} size={t.layout.icon.sm} color={t.colors.textMuted} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
    </View>
  );
}
