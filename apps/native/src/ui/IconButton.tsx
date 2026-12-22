import { View, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native';
import { Icon, type IconName } from './Icon';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { useTheme, type Theme } from './theme';

export type IconButtonVariant = 'plain' | 'filled' | 'overlay' | 'gold';
export type IconButtonSize = 'sm' | 'md' | 'lg';

export interface IconButtonProps {
  icon: IconName;
  /** What the button does, for screen readers ("Back", "Share", "Filters"). Required: the button has no words of its own. */
  label: string;
  onPress: (event: GestureResponderEvent) => void;
  /**
   * 'plain' (default): only the icon. 'filled': a midnight circle with a hairline ring.
   * 'overlay': an obsidian scrim circle with an ivory icon, for buttons over photos.
   * 'gold': a gold circle for a main action.
   */
  variant?: IconButtonVariant;
  /** The circle: sm 36, md 40 (default), lg 48. The touch area is at least 48 at every size. */
  size?: IconButtonSize;
  /**
   * A count (99+ past 99) or a dot (true) on the corner; 0 and false show nothing.
   * Screen readers hear the count after the label, so the label should not repeat it.
   * A dot has no words: say what it means in the label.
   */
  badge?: number | boolean;
  /** A toggle that is on (gold). Leave it out for a plain action. */
  selected?: boolean;
  disabled?: boolean;
  /** Tap back from the phone when the press lands. Off by default. */
  haptic?: 'selection' | 'light' | false;
  accessibilityHint?: string;
  /** On the touch area; the badge gets `${testID}-badge`. */
  testID?: string;
  /** Where the button sits (margins, an absolute place on a photo). It never moves. */
  style?: StyleProp<ViewStyle>;
}

/** The circle's diameter for each size. */
const BOX: Record<IconButtonSize, number> = { sm: 36, md: 40, lg: 48 };

export interface IconButtonLook {
  /** The circle (none for 'plain'). */
  fill?: string;
  /** A 1-point ring around the circle. */
  ring?: string;
  /** The icon. */
  ink: string;
}

/** The circle, ring and icon colours of a variant in a state (all theme roles). */
export function iconButtonLook(t: Theme, variant: IconButtonVariant, selected?: boolean, disabled?: boolean): IconButtonLook {
  const c = t.colors;
  if (disabled) {
    if (variant === 'gold') return { fill: c.surfaceRaised, ink: c.textFaint };
    if (variant === 'filled') return { fill: c.surface, ring: c.border, ink: c.textFaint };
    if (variant === 'overlay') return { fill: c.scrim, ink: c.textFaint };
    return { ink: c.textFaint };
  }
  if (variant === 'gold') return { fill: c.gold, ink: c.onGold };
  if (variant === 'overlay') return { fill: c.scrim, ink: selected ? c.headerAccent : c.onImage };
  if (variant === 'filled') return selected ? { fill: c.goldSoft, ring: c.highlightText, ink: c.highlightText } : { fill: c.surface, ring: c.border, ink: c.text };
  return { ink: selected ? c.highlightText : c.text };
}

/** An icon-only button: back, share, filters, more. Gives under the finger; the touch area is always at least 48. */
export function IconButton({
  icon,
  label,
  onPress,
  variant = 'plain',
  size = 'md',
  badge,
  selected,
  disabled,
  haptic = false,
  accessibilityHint,
  testID,
  style,
}: IconButtonProps) {
  const t = useTheme();
  const box = BOX[size];
  // The glyph is half the circle: 18, 20 (icon.md) or 24 (icon.lg, as in headers).
  const glyph = size === 'lg' ? t.layout.icon.lg : size === 'md' ? t.layout.icon.md : 18;
  const look = iconButtonLook(t, variant, selected, disabled);
  const count = badgeText(badge);
  const slop = Math.max(0, (t.touchTarget - box) / 2);
  // A count sits a little over the corner; a dot just inside it.
  const corner = count ? -4 : 0;
  return (
    <PressableScale
      testID={testID}
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={selected === undefined ? undefined : { selected }}
      accessibilityValue={count ? { text: count } : undefined}
      disabled={disabled}
      onPress={onPress}
      haptic={haptic}
      hitSlop={slop || undefined}
      // Small round targets need a deeper press than cards to be seen.
      scaleTo={t.motion.scale.tab}
      containerStyle={[{ width: box, height: box }, style]}
      style={{
        width: box,
        height: box,
        borderRadius: box / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: look.fill,
        borderWidth: look.ring ? 1 : 0,
        borderColor: look.ring,
      }}
    >
      <Icon name={icon} size={glyph} color={look.ink} strokeWidth={selected ? t.layout.icon.strokeActive : undefined} />
      <CountBadge badge={badge} ring={t.colors.background} testID={testID ? `${testID}-badge` : undefined} style={{ position: 'absolute', top: corner, right: corner }} />
    </PressableScale>
  );
}

/** What a count badge shows: the number, or 99+ past 99. Null for 0, false, true (a dot) or nothing. */
export function badgeText(badge: number | boolean | undefined): string | null {
  if (typeof badge !== 'number' || !(badge > 0)) return null;
  return badge > 99 ? '99+' : String(badge);
}

export interface CountBadgeProps {
  /** A count (99+ past 99) or a dot (true); 0, false and undefined draw nothing. */
  badge: number | boolean | undefined;
  /** Default gold. */
  fill?: string;
  /** The number's colour. Default obsidian (onGold). */
  ink?: string;
  /** A 2-point ring in the colour behind, so the badge stands off what it overlaps. */
  ring?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** The dot's diameter. */
const DOT = 10;
/** The smallest a count badge gets (12-point digits with a little room). */
const COUNT = 20;

/**
 * A small count or dot (unread messages, active filters). Visual only: the control
 * that owns it says the count to screen readers (IconButton and SegmentedTabs do).
 */
export function CountBadge({ badge, fill, ink, ring, testID, style }: CountBadgeProps) {
  const t = useTheme();
  const text = badgeText(badge);
  if (!text && badge !== true) return null;
  const edge = ring ? 2 : 0;
  const shape: ViewStyle = { backgroundColor: fill ?? t.colors.gold, borderWidth: edge, borderColor: ring, borderRadius: t.radius.pill, pointerEvents: 'none' };
  if (!text) return <View testID={testID} style={[shape, { width: DOT + edge * 2, height: DOT + edge * 2 }, style]} />;
  return (
    <View
      testID={testID}
      style={[shape, { minWidth: COUNT + edge * 2, minHeight: COUNT + edge * 2, paddingHorizontal: t.space[1], alignItems: 'center', justifyContent: 'center' }, style]}
    >
      {/* Grows a little with the phone's text size, never enough to burst the control it sits on. */}
      <Text variant="micro" weight="bold" tabular maxFontSizeMultiplier={1.2} style={{ color: ink ?? t.colors.onGold }}>
        {text}
      </Text>
    </View>
  );
}
