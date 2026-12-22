import { View, type StyleProp, type ViewStyle } from 'react-native';
import { Icon } from './Icon';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { useTheme } from './theme';

export interface SectionHeaderAction {
  /** The words on the link ("See all"), translated by the caller. */
  label: string;
  onPress: () => void;
  /** What screen readers say. Default: the label and the section title ("See all, Featured activities"). */
  accessibilityLabel?: string;
}

export interface SectionHeaderProps {
  title: string;
  /** A gold link on the right with a chevron ("See all ›"). */
  action?: SectionHeaderAction;
  /** A short muted note on the right ("83 places · All countries"), only from real data. */
  meta?: string;
  /** On the row; the title gets `${testID}-title`, the link `${testID}-action`. */
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** The height of the row and of the link: a comfortable touch target (hitSlop takes it to 48). */
const ROW = 44;

/** The top of a section in a feed: its title, and optionally a link to see everything in it. */
export function SectionHeader({ title, action, meta, testID, style }: SectionHeaderProps) {
  const t = useTheme();
  return (
    <View testID={testID} style={[{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], minHeight: ROW }, style]}>
      <Text variant="section" accessibilityRole="header" numberOfLines={2} testID={testID ? `${testID}-title` : undefined} style={{ flex: 1, minWidth: 0 }}>
        {title}
      </Text>
      {meta ? (
        <Text variant="caption" tone="muted" numberOfLines={1} style={{ flexShrink: 1, maxWidth: '50%' }}>
          {meta}
        </Text>
      ) : null}
      {action ? (
        <PressableScale
          testID={testID ? `${testID}-action` : undefined}
          accessibilityLabel={action.accessibilityLabel ?? `${action.label}, ${title}`}
          onPress={action.onPress}
          // A small text link: a deeper press than a card, and room to 48 points high for the finger.
          scaleTo={t.motion.scale.tab}
          hitSlop={(t.touchTarget - ROW) / 2}
          containerStyle={{ flexShrink: 0 }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: ROW, paddingLeft: t.space[2] }}
        >
          <Text variant="label" tone="gold">
            {action.label}
          </Text>
          <Icon name="chevron-right" size={t.layout.icon.sm} color={t.colors.highlightText} />
        </PressableScale>
      ) : null}
    </View>
  );
}
