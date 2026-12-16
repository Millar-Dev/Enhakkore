import type { StyleProp, ViewStyle } from 'react-native';
import { View } from 'react-native';
import { Icon, PressableScale, Text, useTheme, type Theme } from '@/ui';
import { flag } from '@/features/explore/data';

/** The pill's height; its touch area reaches 48 with hitSlop. */
const PILL = 40;

/** The pill's own box, the same as Explore's country pill. */
function pillStyle(t: Theme): StyleProp<ViewStyle> {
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
function PillContent({ code, name, compact, nameTestID }: { code: string; name: string; compact: boolean; nameTestID?: string }) {
  const t = useTheme();
  return (
    <>
      {code ? (
        <Text variant="label" accessible={false}>
          {flag(code)}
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
 * The country choice in the page header, the same pill as Explore's: the
 * country's flag (a globe for all countries), its name and a chevron. With
 * `compact` the name is left out, so a long page title keeps its full size on
 * a narrow phone; screen readers always hear the country.
 */
export function CountryPill({ code, name, compact, label, onPress, testID }: { code: string; name: string; compact: boolean; label: string; onPress: () => void; testID?: string }) {
  const t = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      hitSlop={(t.touchTarget - PILL) / 2}
      scaleTo={t.motion.scale.press}
      style={pillStyle(t)}
    >
      <PillContent code={code} name={name} compact={compact} nameTestID={testID ? `${testID}-name` : undefined} />
    </PressableScale>
  );
}

/**
 * The full pill (with the name) drawn as a plain box, for measuring how wide it
 * would be at the member's text size. Not a button; the caller hides it.
 */
export function CountryPillFace({ code, name, onLayout }: { code: string; name: string; onLayout: (width: number) => void }) {
  const t = useTheme();
  return (
    <View style={[pillStyle(t), { alignSelf: 'flex-start' }]} onLayout={(e) => onLayout(e.nativeEvent.layout.width)}>
      <PillContent code={code} name={name} compact={false} />
    </View>
  );
}
