import { View, type StyleProp, type ViewStyle } from 'react-native';
import { Avatar } from './Avatar';
import { Text } from './Text';
import { useTheme } from './theme';

export interface AvatarStackPerson {
  id: string;
  name: string;
  uri?: string | null;
}

export interface AvatarStackProps {
  /** The people to draw, in order. */
  people: AvatarStackPerson[];
  /** At most this many avatars; the rest become "+N". Default 3. */
  max?: number;
  /** Points. Default 24. */
  size?: 24 | 32;
  /** How many there are in all, when the list holds only some of them (a member count from the server). */
  total?: number;
  /**
   * The colour behind the stack: each avatar gets a ring of it, so neighbours
   * stand apart. Default the page background (obsidian); pass t.colors.surface on a card.
   */
  backdrop?: string;
  /** What a screen reader says ("Amina, Juma and 10 others"), from the caller. Without it the stack is decorative. */
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * How many avatars to draw and the "+N" after them. N only ever comes from
 * `total` or the list itself (whichever is larger), so no count is made up,
 * and "+N" shows only when there really are people beyond the avatars drawn.
 */
export function stackCounts(people: number, max: number, total?: number): { shown: number; more: number } {
  const cap = Number.isNaN(max) ? 0 : Math.max(0, Math.floor(max));
  const shown = Math.min(people, cap);
  const all = Math.max(people, total !== undefined && Number.isFinite(total) ? Math.floor(total) : 0);
  return { shown, more: Math.max(0, all - shown) };
}

/** Overlap between neighbours, and the ring that separates them. */
const OVERLAP = 8;
const RING = 2;

/** A row of overlapping avatars ("who's going"), with "+N" for the rest. */
export function AvatarStack({ people, max = 3, size = 24, total, backdrop, accessibilityLabel, testID, style }: AvatarStackProps) {
  const t = useTheme();
  const { shown, more } = stackCounts(people.length, max, total);
  if (shown === 0 && more === 0) return null;
  const ring = backdrop ?? t.colors.background;
  const outer = size + 2 * RING;
  const labelled = !!accessibilityLabel;
  return (
    <View
      testID={testID}
      accessible={labelled}
      accessibilityRole={labelled ? 'image' : undefined}
      accessibilityLabel={accessibilityLabel}
      aria-hidden={!labelled}
      style={[{ flexDirection: 'row', alignItems: 'center' }, style]}
    >
      {people.slice(0, shown).map((person, i) => (
        <View key={person.id} style={{ marginStart: i === 0 ? 0 : -OVERLAP, padding: RING, borderRadius: outer / 2, backgroundColor: ring }}>
          <Avatar testID={testID ? `${testID}-avatar` : undefined} uri={person.uri} name={person.name} size={size} backdrop={ring} />
        </View>
      ))}
      {more > 0 ? (
        <View testID={testID ? `${testID}-more` : undefined} style={{ marginStart: shown === 0 ? 0 : -OVERLAP, padding: RING, borderRadius: outer / 2, backgroundColor: ring }}>
          <View style={{ minWidth: size, height: size, paddingHorizontal: t.space[1], borderRadius: size / 2, backgroundColor: t.colors.surfaceRaised, alignItems: 'center', justifyContent: 'center' }}>
            <Text variant="micro" weight="semibold" tabular maxFontSizeMultiplier={1.2}>{`+${more}`}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}
