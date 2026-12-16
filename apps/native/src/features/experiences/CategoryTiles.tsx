import type { PlaceSection } from '@enhakkore/api-client';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { CATEGORY_ICON, Icon, PressableScale, Text, useTheme } from '@/ui';
import { SECTIONS } from './data';
import { SECTION_TONE } from './layout';

/** The tinted square behind each icon. */
const SQUARE = 56;
/** The gold ring around the chosen square, and the gap between them. */
const RING = 2;
const RING_GAP = 2;

/**
 * Restaurants, Hotels, Venues and Attractions as four tinted icon squares with
 * their names: one tab list, one choice at a time (pressing the chosen one shows
 * every section again). Each square takes its section's colour from the design
 * tokens; the chosen one fills with that colour and gets the gold ring.
 *
 * The row reaches half a gutter past the content on each side, so on a
 * 360-point phone every name ("Restaurants" too) fits on one line at 13 points.
 */
export function CategoryTiles({ selected, onSelect }: { selected: PlaceSection | ''; onSelect: (key: PlaceSection) => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const outer = SQUARE + (RING + RING_GAP) * 2;
  return (
    <View accessibilityRole="tablist" accessibilityLabel={tr('xp.categories')} testID="xp-categories" style={{ flexDirection: 'row', marginHorizontal: -t.space[2] }}>
      {SECTIONS.map((key) => {
        const on = selected === key;
        const tone = t.category[SECTION_TONE[key]];
        return (
          <PressableScale
            key={key}
            onPress={() => onSelect(key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={tr(`xp.short.${key}`)}
            testID={`xp-chip-${key}`}
            haptic="selection"
            scaleTo={t.motion.scale.tab}
            containerStyle={{ flex: 1, minWidth: 0 }}
            style={{ alignItems: 'center', gap: t.space[1], paddingVertical: t.space[1] }}
          >
            <View
              style={{
                width: outer,
                height: outer,
                borderRadius: t.radius.card + RING + RING_GAP,
                borderWidth: RING,
                // Unchosen, the ring is the page's own colour: invisible, and nothing moves when it turns gold.
                borderColor: on ? t.colors.gold : t.colors.background,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <View
                testID={`xp-chip-${key}-square`}
                style={{ width: SQUARE, height: SQUARE, borderRadius: t.radius.card - 2, backgroundColor: on ? tone.color : tone.soft, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon name={CATEGORY_ICON[SECTION_TONE[key]]} size={t.layout.icon.lg} color={on ? tone.on : tone.color} strokeWidth={on ? t.layout.icon.strokeActive : t.layout.icon.stroke} />
              </View>
            </View>
            <Text
              variant="caption"
              weight="semibold"
              tone={on ? 'gold' : 'default'}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              maxFontSizeMultiplier={1.3}
              style={{ maxWidth: '100%', paddingHorizontal: 2 }}
            >
              {tr(`xp.short.${key}`)}
            </Text>
          </PressableScale>
        );
      })}
    </View>
  );
}
