import type { ReactNode } from 'react';
import { StyleSheet, View, type GestureResponderEvent, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { PressableScale } from './PressableScale';
import { useTheme, type Theme } from './theme';

export type CardVariant = 'surface' | 'raised' | 'outline' | 'ghost' | 'gold';
export type CardPadding = 'none' | 'sm' | 'md' | 'lg';

export interface CardProps extends ViewProps {
  children?: ReactNode;
  /**
   * 'surface' (default): midnight with a hairline. 'raised': slate with a soft shadow, for a card
   * over a photo or another card. 'outline': only the hairline. 'ghost': no fill and no line.
   * 'gold': a soft gold card with a gold line, for the one thing to notice.
   */
  variant?: CardVariant;
  /** Inner padding: none 0, sm 12, md 16 (default), lg 24. 'none' also clips the content to the corners (edge-to-edge photos). */
  padding?: CardPadding;
  /** Makes the whole card one button that gives a little under the finger. Use accessibilityRole="link" when it opens a page. */
  onPress?: (event: GestureResponderEvent) => void;
  onLongPress?: (event: GestureResponderEvent) => void;
  /** Only with onPress: announced as disabled and does nothing. */
  disabled?: boolean;
}

/** The fill, line and shadow of each variant (all theme roles). */
export function cardLook(t: Theme, variant: CardVariant): ViewStyle {
  const c = t.colors;
  switch (variant) {
    case 'raised':
      return { backgroundColor: c.surfaceRaised, borderColor: c.border, ...t.elevation.raised };
    case 'outline':
      return { backgroundColor: 'transparent', borderColor: c.border };
    case 'ghost':
      return { backgroundColor: 'transparent', borderColor: 'transparent' };
    case 'gold':
      return { backgroundColor: c.goldSoft, borderColor: c.highlightText };
    default:
      return { backgroundColor: c.surface, borderColor: c.border };
  }
}

/** Padding and the gap between children for each padding size. */
function spacingOf(t: Theme, padding: CardPadding): ViewStyle {
  if (padding === 'none') return { padding: 0, gap: 0, overflow: 'hidden' };
  if (padding === 'sm') return { padding: t.space[3], gap: t.space[2] };
  if (padding === 'lg') return { padding: t.space[6], gap: t.space[4] };
  return { padding: t.space[4], gap: t.space[3] };
}

/**
 * Style keys that place a pressable card among its neighbours. They go on the touch area,
 * which never moves; everything else dresses the card that gives under the finger.
 * (Opacity and transform stay outside too: the press animation owns them on the card.)
 */
const PLACEMENT = new Set([
  'margin', 'marginTop', 'marginBottom', 'marginLeft', 'marginRight', 'marginHorizontal', 'marginVertical', 'marginStart', 'marginEnd',
  'flex', 'flexGrow', 'flexShrink', 'flexBasis', 'alignSelf',
  'position', 'top', 'bottom', 'left', 'right', 'start', 'end', 'zIndex',
  'width', 'minWidth', 'maxWidth', 'height', 'minHeight', 'maxHeight', 'aspectRatio',
  'opacity', 'transform', 'display',
]);

function splitPlacement(style: StyleProp<ViewStyle>): { outer: ViewStyle; inner: ViewStyle } {
  const outer: Record<string, unknown> = {};
  const inner: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(StyleSheet.flatten(style) ?? {})) (PLACEMENT.has(key) ? outer : inner)[key] = value;
  return { outer: outer as ViewStyle, inner: inner as ViewStyle };
}

/**
 * A container for one piece of content: midnight, a hairline, 20-point corners, 16 points
 * of padding and 12 between children. With onPress the whole card is a button (role
 * 'button' unless another role is given) that shrinks to 0.98 under the finger.
 */
export function Card({ children, variant = 'surface', padding = 'md', onPress, onLongPress, disabled, style, ...rest }: CardProps) {
  const t = useTheme();
  const look: ViewStyle = { borderRadius: t.radius.card, borderWidth: 1, ...cardLook(t, variant), ...spacingOf(t, padding) };

  if (!onPress && !onLongPress) {
    return (
      <View style={[look, style]} {...rest}>
        {children}
      </View>
    );
  }

  const { outer, inner } = splitPlacement(style);
  return (
    <PressableScale
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      scaleTo={t.motion.scale.card}
      containerStyle={outer}
      // Fills the touch area when that is given a height or stretched by its row.
      style={[look, { flexGrow: 1 }, inner]}
      {...rest}
    >
      {children}
    </PressableScale>
  );
}
