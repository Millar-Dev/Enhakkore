import { Pressable, ScrollView, useWindowDimensions } from 'react-native';
import { Text, useTheme } from '@/ui';
import { lightTap } from '@/ui/motion';

export interface ChipItem {
  key: string;
  label: string;
  count?: number;
}

/** A row of choices, the selected one in champagne. */
export function Chips({ items, selected, onSelect, label }: { items: ChipItem[]; selected: string; onSelect: (key: string) => void; label: string }) {
  const t = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 2 }} accessibilityRole="tablist" accessibilityLabel={label}>
      {items.map((item) => {
        const on = item.key === selected;
        return (
          <Pressable
            key={item.key || 'all'}
            onPress={() => {
              if (!on) lightTap();
              onSelect(item.key);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={{
              minHeight: 36,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: t.space[3],
              borderRadius: t.radius.pill,
              borderWidth: 1,
              borderColor: on ? t.colors.highlight : t.colors.border,
              backgroundColor: on ? t.colors.highlight : t.colors.surface,
            }}
          >
            <Text variant="caption" weight="semibold" style={{ color: on ? t.colors.onHighlight : t.colors.text }}>
              {item.label}
            </Text>
            {item.count != null ? (
              <Text variant="caption" style={{ color: on ? t.colors.onHighlight : t.colors.textFaint, fontSize: 11 }}>
                {item.count}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** Two or three equal choices in a pill (Activities | Communities | Events). */
export function Segmented<K extends string>({ items, selected, onSelect, label }: { items: [K, string][]; selected: K; onSelect: (key: K) => void; label: string }) {
  const t = useTheme();
  // Small phones (320–359 points wide): a smaller label so three words fit without touching.
  const narrow = useWindowDimensions().width < 360;
  return (
    <ScrollView horizontal={false} scrollEnabled={false} contentContainerStyle={{ flexDirection: 'row', backgroundColor: t.colors.surfaceRaised, borderRadius: t.radius.pill, padding: 4, borderWidth: 1, borderColor: t.colors.border }} accessibilityRole="tablist" accessibilityLabel={label}>
      {items.map(([key, text]) => {
        const on = key === selected;
        return (
          <Pressable
            key={key}
            onPress={() => {
              if (!on) lightTap();
              onSelect(key);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={{ flex: 1, minHeight: 40, paddingHorizontal: narrow ? 4 : 8, alignItems: 'center', justifyContent: 'center', borderRadius: t.radius.pill, backgroundColor: on ? t.colors.primary : 'transparent' }}
          >
            <Text variant="label" weight="bold" style={[{ color: on ? t.colors.onPrimary : t.colors.textMuted }, narrow ? { fontSize: 12.5, letterSpacing: -0.2 } : null]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
              {text}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
