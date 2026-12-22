import { corner, palettes, themeChoices, type RedesignTheme, type ThemeChoice } from '@enhakkore/design-tokens/redesign';
import { useEffect } from 'react';
import { View, type DimensionValue, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { selection } from '@/ui/haptics';
import { Icon, Press, Text, spring } from './base';
import { useColors } from './theme';
import { chooseTheme, useThemeChoice } from './themeChoice';

/** A small screen drawn in one theme's own colours. */
function Mini({ theme }: { theme: RedesignTheme }) {
  const c = palettes[theme];
  const bar = (width: DimensionValue, height: number, backgroundColor: string, more?: ViewStyle) => <View style={{ width, height, borderRadius: height / 2, backgroundColor, ...more }} />;
  return (
    <View style={{ flex: 1, padding: 12, gap: 8, backgroundColor: c.background }}>
      {bar('62%', 8, c.text)}
      {bar('100%', 44, c.fill, { borderRadius: 8 })}
      {bar('84%', 6, c.textHelper)}
      {bar('100%', 14, c.accent)}
    </View>
  );
}

function Option({ name, word, on }: { name: ThemeChoice; word: string; on: boolean }) {
  const c = useColors();
  const at = useSharedValue(on ? 1 : 0);
  useEffect(() => { at.value = withSpring(on ? 1 : 0, spring.marker); }, [on, at]);
  const tick = useAnimatedStyle(() => ({ transform: [{ scale: at.value }] }));
  const ring = useAnimatedStyle(() => ({ opacity: at.value }));
  return (
    <View style={{ flex: 1 }}>
      <Press testID={`theme-${name}`} accessibilityRole="radio" accessibilityLabel={word} accessibilityState={{ checked: on }} onPress={() => { if (!on) { selection(); chooseTheme(name); } }}>
        <View style={{ flex: 1, alignItems: 'center', gap: 8 }}>
          <View style={{ alignSelf: 'stretch', padding: 6 }}>
            <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: corner.media + 6, borderWidth: 3, borderColor: c.accent }, ring]} />
            <View style={{ height: 128, borderRadius: corner.media, overflow: 'hidden', borderWidth: 1, borderColor: c.control }}>
              <Mini theme={name === 'dark' ? 'dark' : 'light'} />
              {/* System: the right half of the same screen, in the dark theme. */}
              {name === 'system' && <View style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '50%', overflow: 'hidden' }}><View style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '200%' }}><Mini theme="dark" /></View></View>}
            </View>
            <Animated.View style={[{ position: 'absolute', right: 13, bottom: 13, width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accent, boxShadow: `0 0 0 2px ${c.background}` }, tick]}><Icon name="check" size={16} color={c.onAccent} /></Animated.View>
          </View>
          <Text role="supporting" ink={on ? 'text' : 'textSecondary'} style={{ fontFamily: on ? 'MonaSans-SemiBold' : 'MonaSans-Medium', textAlign: 'center' }}>{word}</Text>
        </View>
      </Press>
    </View>
  );
}

/**
 * Light, Dark and System as three small screens. NOT SHOWN TO MEMBERS YET: it
 * goes into Profile, Settings when the real screens support both themes.
 */
export function ThemePicker({ label, words }: { label: string; words: Record<ThemeChoice, string> }) {
  const chosen = useThemeChoice();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', gap: 4, marginHorizontal: -6 }}>
      {themeChoices.map((key) => <Option key={key} name={key} word={words[key]} on={key === chosen} />)}
    </View>
  );
}
