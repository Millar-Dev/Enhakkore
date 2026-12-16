import { useState } from 'react';
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { Icon } from './Icon';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { useTheme, type Theme } from './theme';

/** The pill's height; its touch area reaches 48 with hitSlop. */
const PILL = 40;
/** How wide the hidden copy used for measuring may grow: far more than any country name needs. */
const MEASURE_ROOM = 480;

export interface CountryPillProps {
  /** The country's flag (an emoji, from the caller). Empty or null: a globe, for all countries. */
  flag?: string | null;
  /** The country's name, shown when it fits. Screen readers hear `label` either way. */
  name: string;
  /** What screen readers say ("Country: Tanzania. Change"), translated by the caller. */
  label: string;
  onPress: () => void;
  /**
   * true: flag and chevron only. false: always the name too. Left out: the pill
   * measures itself at the member's text size and shows the name only when the
   * whole pill fits the room it is given (put it where it can take the leftover
   * width, as TopBar's `leading` slot does); otherwise flag and chevron only.
   */
  compact?: boolean;
  /** On the button; the name gets `${testID}-name`. */
  testID?: string;
}

/** The pill's own box: midnight with a control outline, fully rounded. */
function pillStyle(t: Theme): ViewStyle {
  return {
    minHeight: PILL,
    minWidth: PILL,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: t.space[1],
    paddingLeft: 10,
    paddingRight: t.space[2],
    borderRadius: t.radius.pill,
    borderWidth: 1,
    borderColor: t.colors.borderControl,
    backgroundColor: t.colors.surface,
  };
}

/** Flag (a globe for all countries), the name unless compact, and the chevron. */
function PillContent({ flag, name, compact, nameTestID }: { flag?: string | null; name: string; compact: boolean; nameTestID?: string }) {
  const t = useTheme();
  return (
    <>
      {flag ? (
        <Text variant="label" accessible={false}>
          {flag}
        </Text>
      ) : (
        <Icon name="globe" size={t.layout.icon.sm} color={t.colors.textMuted} />
      )}
      {compact ? null : (
        <Text variant="label" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }} testID={nameTestID}>
          {name}
        </Text>
      )}
      <Icon name="chevron-down" size={t.layout.icon.sm} color={t.colors.textMuted} />
    </>
  );
}

/**
 * The country choice in a page header: the country's flag (a globe for all
 * countries), its name and a chevron, in a 40-point pill (48 to the finger).
 * When the name does not fit beside the header's other controls, only the flag
 * and the chevron show, so nothing is cut with "…"; screen readers always hear
 * the country.
 */
export function CountryPill({ flag, name, label, onPress, compact, testID }: CountryPillProps) {
  const t = useTheme();
  const [room, setRoom] = useState(0);
  const [need, setNeed] = useState(0);
  const auto = compact === undefined;
  // Until both are measured the name shows (a test renderer never measures).
  const hideName = auto ? room > 0 && need > 0 && need > room : compact;

  const pill = (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      hitSlop={(t.touchTarget - PILL) / 2}
      scaleTo={t.motion.scale.press}
      style={pillStyle(t)}
    >
      <PillContent flag={flag} name={name} compact={hideName} nameTestID={testID ? `${testID}-name` : undefined} />
    </PressableScale>
  );
  if (!auto) return pill;

  return (
    <View onLayout={(e: LayoutChangeEvent) => setRoom(e.nativeEvent.layout.width)} style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' }}>
      {/* The whole pill drawn out of sight and out of reach, only to measure it at the member's text size. */}
      <View
        aria-hidden
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ position: 'absolute', left: 0, top: 0, width: 0, height: 0, overflow: 'hidden', opacity: 0, pointerEvents: 'none' }}
      >
        <View style={{ position: 'absolute', left: 0, top: 0, width: MEASURE_ROOM, flexDirection: 'row', alignItems: 'flex-start' }}>
          <CountryPillFace flag={flag} name={name} onLayout={setNeed} />
        </View>
      </View>
      {pill}
    </View>
  );
}

/**
 * The full pill (with the name) drawn as a plain box, for measuring how wide it
 * would be at the member's text size. Not a button; the caller hides it.
 */
export function CountryPillFace({ flag, name, onLayout, style }: { flag?: string | null; name: string; onLayout: (width: number) => void; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <View style={[pillStyle(t), { alignSelf: 'flex-start' }, style]} onLayout={(e) => onLayout(e.nativeEvent.layout.width)}>
      <PillContent flag={flag} name={name} compact={false} />
    </View>
  );
}
