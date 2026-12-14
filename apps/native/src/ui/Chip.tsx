import type { CategoryKey } from '@enhakkore/design-tokens';
import { View, type GestureResponderEvent, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { Icon, type IconName } from './Icon';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { useTheme, type Theme } from './theme';

/** The selected fill: champagne gold (default), warm ivory, or a category's own colour. */
export type ChipTone = 'gold' | 'ivory' | CategoryKey;
export type ChipSize = 'md' | 'sm';

export interface ChipProps {
  /** The words, translated by the caller. Also the chip's name for screen readers. */
  label: string;
  selected?: boolean;
  /** A number after the label (how many results); read to screen readers after the label. */
  count?: number;
  icon?: IconName;
  /** The selected fill; a category tone also colours the icon while unselected. Default 'gold'. */
  tone?: ChipTone;
  /** 'md' (36 high, default) or 'sm' (32 high). Either way the touch area is at least 44. */
  size?: ChipSize;
  /** Without it the chip is a plain label, not a control. */
  onPress?: (event: GestureResponderEvent) => void;
  /**
   * 'button' (default); 'tab' for one choice in a row (FilterChips); 'checkbox' when several
   * can be on; 'radio' for one choice in a group. Checkbox and radio report checked, the others selected.
   */
  accessibilityRole?: 'button' | 'tab' | 'checkbox' | 'radio';
  disabled?: boolean;
  /** Tap back from the phone when the press lands. Off by default (FilterChips does its own). */
  haptic?: 'selection' | 'light' | false;
  /** Where the chip sits in its row (FilterChips uses it to keep the chosen chip in view). */
  onLayout?: (event: LayoutChangeEvent) => void;
  testID?: string;
  /** Where the chip sits (margins). It never moves. */
  style?: StyleProp<ViewStyle>;
}

const HEIGHT: Record<ChipSize, number> = { md: 36, sm: 32 };
/** The smallest touch area across; the height reaches it with hitSlop. */
const MIN_TOUCH = 44;

export interface ChipLook {
  fill: string;
  ring: string;
  ink: string;
  icon: string;
  count: string;
}

/**
 * A chip's colours. Unselected: midnight with a hairline and ivory words.
 * Selected: a solid fill with the text colour made for it (onGold, onPrimary or the category's `on`).
 */
export function chipLook(t: Theme, tone: ChipTone, selected: boolean, disabled?: boolean): ChipLook {
  const c = t.colors;
  if (disabled) return { fill: c.surface, ring: c.border, ink: c.textFaint, icon: c.textFaint, count: c.textFaint };
  const cat = tone === 'gold' || tone === 'ivory' ? null : t.category[tone];
  if (!selected) return { fill: c.surface, ring: c.border, ink: c.text, icon: cat ? cat.color : c.text, count: c.textMuted };
  const [fill, on] = cat ? [cat.color, cat.on] : tone === 'ivory' ? [c.primary, c.onPrimary] : [c.gold, c.onGold];
  return { fill, ring: fill, ink: on, icon: on, count: on };
}

/** A fully rounded choice: a filter, a category, an interest. */
export function Chip({
  label,
  selected,
  count,
  icon,
  tone = 'gold',
  size = 'md',
  onPress,
  accessibilityRole = 'button',
  disabled,
  haptic = false,
  onLayout,
  testID,
  style,
}: ChipProps) {
  const t = useTheme();
  const look = chipLook(t, tone, !!selected, disabled);
  const height = HEIGHT[size];
  const box: ViewStyle = {
    minHeight: height,
    minWidth: MIN_TOUCH,
    paddingHorizontal: size === 'sm' ? t.space[3] : t.space[4],
    borderRadius: t.radius.chip,
    borderWidth: 1,
    borderColor: look.ring,
    backgroundColor: look.fill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  };
  const body = (
    <>
      {icon ? <Icon name={icon} size={t.layout.icon.sm} color={look.icon} /> : null}
      <Text variant={size === 'sm' ? 'caption' : 'label'} weight="semibold" numberOfLines={1} style={{ color: look.ink, flexShrink: 1 }}>
        {label}
      </Text>
      {count != null ? (
        <Text variant="micro" tabular style={{ color: look.count }}>
          {count}
        </Text>
      ) : null}
    </>
  );

  // Hugs its words: a chip never stretches across its row or column.
  const place: StyleProp<ViewStyle> = [{ alignSelf: 'flex-start' }, style];
  if (!onPress) {
    return (
      <View testID={testID} onLayout={onLayout} style={[place, box]}>
        {body}
      </View>
    );
  }

  const checks = accessibilityRole === 'checkbox' || accessibilityRole === 'radio';
  const state = selected === undefined ? undefined : checks ? { checked: selected } : { selected };
  const slop = Math.max(0, (MIN_TOUCH - height) / 2);
  return (
    <PressableScale
      testID={testID}
      onLayout={onLayout}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={label}
      accessibilityValue={count != null ? { text: String(count) } : undefined}
      accessibilityState={state}
      disabled={disabled}
      onPress={onPress}
      haptic={haptic}
      hitSlop={{ top: slop, bottom: slop }}
      scaleTo={t.motion.scale.tab}
      containerStyle={place}
      style={box}
    >
      {body}
    </PressableScale>
  );
}
