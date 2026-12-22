import type { ThemeColors, ThemeName } from '@enhakkore/design-tokens';
import { themeChoices, themeFor, type ThemeChoice } from '@enhakkore/design-tokens/redesign';
import { modeFor, themeInfo, type ThemeId } from '@enhakkore/shared';
import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useColorScheme, View, type DimensionValue, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSession } from '@/core/session/SessionProvider';
import { chooseColourTheme, syncColourTheme, useAvailableThemes, useColourTheme } from '@/core/settings/colourTheme';
import { chooseTheme, useThemeChoice } from '@/redesign/themeChoice';
import { buildTheme, Card, followScheme, Icon, PressableScale, Text, useTheme, useToast } from '@/ui';
import { spring } from '@/ui/motion';

const TILE = 132;
const TICK = 26;

/** A small screen drawn in one theme's own colours: a page, a photo, some words, the main button and the tab bar. `small` leaves the card's contents out. */
function MiniScreen({ colors: c, small }: { colors: ThemeColors; small?: boolean }) {
  const bar = (width: DimensionValue, height: number, backgroundColor: string, more?: ViewStyle) => <View style={{ width, height, borderRadius: height / 2, backgroundColor, ...more }} />;
  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
      <View style={{ flex: 1, padding: 10, gap: 7 }}>
        {bar('58%', 8, c.text)}
        <View style={{ flex: 1, borderRadius: 9, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface, padding: 7, gap: 6 }}>
          {small ? null : <View style={{ flex: 1, borderRadius: 5, backgroundColor: c.goldSoft }} />}
          {small ? null : bar('76%', 5, c.textMuted)}
        </View>
        {bar('100%', 16, c.gold)}
      </View>
      <View style={{ height: 18, borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.tabBar, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly' }}>
        {[true, false, false, false].map((on, i) => <View key={i} style={{ width: on ? 14 : 5, height: 5, borderRadius: 3, backgroundColor: on ? c.tabActive : c.tabInactive }} />)}
      </View>
    </View>
  );
}

/** Two themes in a row. An odd number leaves its last place empty, so no theme looks bigger than the others. */
const COLUMN: ViewStyle = { flexGrow: 1, flexBasis: '44%', maxWidth: 260 };

/** One choice: its small screen, a ring and a tick that spring in when it is the chosen one, and its words. */
function Tile({ on, label, note, onPress, testID, height = TILE, style, children }: {
  on: boolean; label: string; note?: string; onPress: () => void; testID: string; height?: number; style?: ViewStyle; children: ReactNode;
}) {
  const t = useTheme();
  const at = useSharedValue(on ? 1 : 0);
  useEffect(() => { at.value = withSpring(on ? 1 : 0, spring.indicator); }, [on, at]);
  const ring = useAnimatedStyle(() => ({ opacity: at.value }));
  const tick = useAnimatedStyle(() => ({ opacity: at.value, transform: [{ scale: at.value }] }));
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="radio"
      accessibilityLabel={note ? `${label}. ${note}` : label}
      accessibilityState={{ checked: on, selected: on }}
      haptic={on ? false : 'selection'}
      onPress={() => { if (!on) onPress(); }}
      containerStyle={style}
      style={{ gap: t.space[2] }}
    >
      <View style={{ padding: 5 }}>
        <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: t.radius.image + 5, borderWidth: 2.5, borderColor: t.colors.focus, pointerEvents: 'none' }, ring]} />
        <View style={{ height, borderRadius: t.radius.image, borderWidth: 1, borderColor: t.colors.borderControl, overflow: 'hidden' }}>{children}</View>
        <Animated.View style={[{ position: 'absolute', right: 12, top: 12, width: TICK, height: TICK, borderRadius: TICK / 2, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: t.colors.surface, backgroundColor: t.colors.gold, pointerEvents: 'none' }, tick]}>
          <Icon name="check" size={14} color={t.colors.onGold} strokeWidth={2.5} />
        </Animated.View>
      </View>
      <View style={{ paddingHorizontal: 5, minHeight: 20 }}>
        <Text variant="label" weight={on ? 'bold' : 'semibold'} center={!note}>{label}</Text>
        {note ? <Text variant="caption" tone="muted">{note}</Text> : null}
      </View>
    </PressableScale>
  );
}

/**
 * Settings, Appearance. The colour themes an administrator has switched on,
 * each as a small screen in its real colours, then Light, Dark or System in the
 * chosen theme. Both apply at once. The theme is also saved to the account, for
 * the website and other phones; light or dark belongs to this phone.
 */
export function AppearanceCard() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { user } = useSession();
  const toast = useToast();
  const chosen = useColourTheme();
  const available = useAvailableThemes();
  const mode = useThemeChoice();
  const phoneIsDark = useColorScheme() === 'dark';
  const member = user?.id ?? null;
  const switchedOff = () => toast.show({ message: tr('settings.theme.switchedOff'), testID: 'theme-switched-off' });

  // Someone may have switched a theme on or off since the app was opened.
  useEffect(() => {
    void syncColourTheme(member).then((moved) => { if (moved) switchedOff(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member]);

  const nameOf = (id: ThemeId) => tr(`settings.theme.names.${id}`, { defaultValue: themeInfo(id).name });
  const pick = async (id: ThemeId) => {
    followScheme(id, mode);
    if ((await chooseColourTheme(id, member)) === 'unavailable') switchedOff();
  };
  const shown = (id: ThemeId, wanted: ThemeName) => buildTheme(id, modeFor(id, wanted)).colors;
  const onlyDark = themeInfo(chosen).modes.length === 1;

  return (
    <Card testID="settings-appearance">
      <View style={{ gap: 2 }}>
        <Text variant="heading" weight="bold" accessibilityRole="header">{tr('settings.theme.title')}</Text>
        <Text variant="caption" tone="muted">{tr('settings.theme.body')}</Text>
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel={tr('settings.theme.colours')} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[3], rowGap: t.space[4], marginHorizontal: -5 }}>
        {available.map((id) => (
          <Tile key={id} testID={`colour-theme-${id}`} on={id === chosen} label={nameOf(id)} note={tr(`settings.theme.about.${id}`, { defaultValue: themeInfo(id).description })} onPress={() => void pick(id)} style={COLUMN}>
            <MiniScreen colors={shown(id, themeFor(mode, phoneIsDark))} />
          </Tile>
        ))}
        {available.length % 2 ? <View style={COLUMN} /> : null}
      </View>
      <View style={{ height: 1, backgroundColor: t.colors.border }} />
      <Text weight="semibold">{tr('settings.theme.mode')}</Text>
      {onlyDark ? (
        <View testID="mode-only-dark" style={{ flexDirection: 'row', gap: t.space[2], alignItems: 'center' }}>
          <Icon name="moon" size={18} color={t.colors.textMuted} />
          <Text tone="muted" style={{ flex: 1 }}>{tr('settings.theme.onlyDark', { theme: nameOf(chosen) })}</Text>
        </View>
      ) : (
        <View accessibilityRole="radiogroup" accessibilityLabel={tr('settings.theme.mode')} style={{ flexDirection: 'row', gap: t.space[1], marginHorizontal: -5 }}>
          {themeChoices.map((key: ThemeChoice) => (
            <Tile key={key} testID={`theme-${key}`} on={key === mode} label={tr(`settings.theme.modes.${key}`)} onPress={() => chooseTheme(key)} height={96} style={{ flex: 1 }}>
              <MiniScreen colors={shown(chosen, key === 'dark' ? 'dark' : 'light')} small />
              {/* System: the right half of the same screen, in the dark. */}
              {key === 'system' ? (
                <View style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '50%', overflow: 'hidden' }}>
                  <View style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '200%' }}><MiniScreen colors={shown(chosen, 'dark')} small /></View>
                </View>
              ) : null}
            </Tile>
          ))}
        </View>
      )}
    </Card>
  );
}
