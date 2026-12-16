import { View, type StyleProp, type ViewStyle } from 'react-native';
import type { IconName } from './icons/names';
import { REGISTRY } from './icons/registry';
import { useTheme } from './theme';

export { ICON_NAMES, type IconName } from './icons/names';

export interface IconProps {
  name: IconName;
  /** Points. Default 20; 24 in the tab bar and headers (layout.icon). */
  size?: number;
  /** Default: the theme's text colour. */
  color?: string;
  /** Default 1.75; 2 for an active tab (layout.icon.stroke / strokeActive). */
  strokeWidth?: number;
  /** Fills the shape: a saved heart, a given star. */
  filled?: boolean;
  /** Only for an icon that means something on its own. Without it the icon is hidden from screen readers. */
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** One icon from the app's set, at a consistent size and stroke. */
export function Icon({ name, size, color, strokeWidth, filled, accessibilityLabel, testID, style }: IconProps) {
  const t = useTheme();
  const Glyph = REGISTRY[name];
  const box = size ?? t.layout.icon.md;
  const ink = color ?? t.colors.text;
  const labelled = !!accessibilityLabel;
  return (
    <View
      testID={testID}
      accessible={labelled}
      accessibilityRole={labelled ? 'image' : undefined}
      accessibilityLabel={accessibilityLabel}
      aria-hidden={!labelled}
      style={[{ width: box, height: box, alignItems: 'center', justifyContent: 'center' }, style]}
    >
      <Glyph size={box} color={ink} strokeWidth={strokeWidth ?? t.layout.icon.stroke} fill={filled ? ink : 'none'} />
    </View>
  );
}
