import { useContext, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, View, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { BottomTabBarHeightCallbackContext, type BottomTabBarProps, type BottomTabNavigationOptions } from 'expo-router/tabs';
import { selection } from './haptics';
import { Icon, type IconName } from './Icon';
import { badgeText, CountBadge } from './IconButton';
import { spring, useReducedMotion } from './motion';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { useTheme } from './theme';

/** How far a label may grow with the phone's text size. */
export const TAB_LABEL_MAX_SCALE = 1.2;
/** The gold-tinted pill behind the chosen tab's icon. It narrows on tight tabs. */
const PILL_WIDTH = 56;
const PILL_HEIGHT = 32;

type TabBarIconOption = NonNullable<BottomTabNavigationOptions['tabBarIcon']>;

/**
 * The `tabBarIcon` option for one tab: its icon at 24 points, with the thicker
 * stroke while the tab is chosen. `options={{ tabBarIcon: tabIcon('compass') }}`.
 */
export function tabIcon(name: IconName): TabBarIconOption {
  return function renderTabIcon({ focused, color, size }) {
    return <TabGlyph name={name} focused={focused} color={String(color)} size={size} />;
  };
}

function TabGlyph({ name, focused, color, size }: { name: IconName; focused: boolean; color: string; size: number }) {
  const t = useTheme();
  return <Icon name={name} size={size} color={color} strokeWidth={focused ? t.layout.icon.strokeActive : t.layout.icon.stroke} />;
}

/** True while the on-screen keyboard is up (iOS says so as it starts to rise, Android once it is up). */
function useKeyboardShown(): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const subs = [
      Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => setShown(true)),
      Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setShown(false)),
    ];
    return () => subs.forEach((sub) => sub.remove());
  }, []);
  return shown;
}

/**
 * The app's bottom bar for expo-router Tabs: `<Tabs tabBar={(p) => <TabBar {...p} />}>`.
 *
 * It sits in the page flow (never over content) on midnight with a hairline on top,
 * 64 high plus the phone's bottom safe area. Each tab shows its `tabBarIcon` and its
 * `title`; the chosen one is gold, the rest mist, and a soft gold pill springs behind
 * the chosen icon (it jumps there with reduced motion). Presses follow React
 * Navigation's own bar: `tabPress` is emitted first and a listener can cancel it with
 * `preventDefault()`; a long press emits `tabLongPress`. `tabBarHideOnKeyboard`,
 * `tabBarBadge`, `tabBarShowLabel`, `tabBarLabel`, `tabBarAccessibilityLabel` and
 * `tabBarButtonTestID` are honoured; the look itself comes from the theme.
 * Each tab's testID is `tab-<route name>`.
 */
export function TabBar({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const onHeightChange = useContext(BottomTabBarHeightCallbackContext);
  const keyboardShown = useKeyboardShown();
  const { routes, index } = state;
  const focusedOptions: BottomTabNavigationOptions = descriptors[routes[index]?.key ?? '']?.options ?? {};

  // Six equal tabs across a row that stops at the content width on tablets and the web.
  const side = Math.max(insets.left, insets.right);
  const [rowWidth, setRowWidth] = useState(() => Math.max(0, Math.min(windowWidth - side * 2, t.layout.maxContent)));
  const tabWidth = routes.length ? rowWidth / routes.length : 0;
  const pillWidth = Math.max(0, Math.min(PILL_WIDTH, tabWidth - t.space[2]));
  const target = index * tabWidth + (tabWidth - pillWidth) / 2;

  // The pill springs when the chosen tab changes; it jumps on its first placement,
  // when only the width changed (a rotation), and with reduced motion.
  const x = useSharedValue(target);
  const placedOn = useRef(index);
  useEffect(() => {
    const glide = placedOn.current !== index && !reduce;
    x.value = glide ? withSpring(target, spring.indicator) : target;
    placedOn.current = index;
  }, [index, target, reduce, x]);
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  // Labels are 11 points (10 on phones narrower than 375) and never shrink below 10 to fit.
  const narrow = windowWidth < t.layout.breakpoint.narrow;
  const labelSize = narrow ? t.type.tabLabel.minSize : t.type.tabLabel.size;
  const grown = labelSize * Math.min(Math.max(fontScale || 1, 1), TAB_LABEL_MAX_SCALE);
  const minScale = Math.min(1, t.type.tabLabel.minSize / grown);

  if (focusedOptions.tabBarHideOnKeyboard && keyboardShown) return null;

  return (
    <View
      testID="tab-bar"
      onLayout={(e) => onHeightChange?.(e.nativeEvent.layout.height)}
      style={{
        height: t.layout.tabBarHeight + insets.bottom,
        paddingBottom: insets.bottom,
        paddingHorizontal: side,
        backgroundColor: t.colors.tabBar,
        borderTopWidth: 1,
        borderTopColor: t.colors.border,
      }}
    >
      <View
        testID="tab-list"
        accessibilityRole="tablist"
        onLayout={(e) => setRowWidth(e.nativeEvent.layout.width)}
        style={{ flex: 1, flexDirection: 'row', width: '100%', maxWidth: t.layout.maxContent, alignSelf: 'center' }}
      >
        {/* Drawn first, so it sits behind the icons. */}
        <Animated.View
          aria-hidden
          testID="tab-indicator"
          style={[
            {
              position: 'absolute',
              left: 0,
              top: t.space[2],
              width: pillWidth,
              height: PILL_HEIGHT,
              borderRadius: t.radius.pill,
              backgroundColor: t.colors.goldSoft,
              pointerEvents: 'none',
            },
            slide,
          ]}
        />
        {routes.map((route, i) => {
          const { options } = descriptors[route.key] ?? { options: {} as BottomTabNavigationOptions };
          const focused = i === index;
          const color = focused ? t.colors.tabActive : t.colors.tabInactive;
          const label = typeof options.tabBarLabel === 'string' ? options.tabBarLabel : (options.title ?? route.name);
          const badge = options.tabBarBadge;
          // Screen readers hear a count (99+ past 99) or the badge's own words after the name.
          const said = typeof badge === 'number' ? badgeText(badge) : badge ? String(badge) : null;
          const onPress = () => {
            const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) {
              selection();
              navigateToTab(route.key);
            }
          };
          const onLongPress = () => {
            emitter.emit({ type: 'tabLongPress', target: route.key });
          };
          return (
            <PressableScale
              key={route.key}
              testID={options.tabBarButtonTestID ?? `tab-${route.name}`}
              accessibilityRole="tab"
              accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
              accessibilityState={{ selected: focused }}
              accessibilityValue={said ? { text: said } : undefined}
              scaleTo={t.motion.scale.tab}
              onPress={onPress}
              onLongPress={onLongPress}
              containerStyle={{ flex: 1 }}
              style={{ flex: 1, alignItems: 'center', paddingTop: t.space[2] }}
            >
              <View style={{ height: PILL_HEIGHT, justifyContent: 'center' }}>
                {options.tabBarIcon?.({ focused, color, size: t.layout.icon.lg })}
                <CountBadge
                  badge={typeof badge === 'number' ? badge : badge ? true : undefined}
                  ring={focused ? t.colors.goldSoft : t.colors.tabBar}
                  testID={`tab-${route.name}-badge`}
                  style={{ position: 'absolute', top: typeof badge === 'number' ? -2 : 2, left: t.layout.icon.lg - (typeof badge === 'number' ? 8 : 4) }}
                />
              </View>
              {options.tabBarShowLabel === false ? null : typeof options.tabBarLabel === 'function' ? (
                options.tabBarLabel({ focused, color, position: 'below-icon', children: label })
              ) : (
                <Text
                  variant="micro"
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={minScale}
                  maxFontSizeMultiplier={TAB_LABEL_MAX_SCALE}
                  style={{ fontSize: labelSize, lineHeight: t.type.tabLabel.lineHeight, color, textAlign: 'center', alignSelf: 'stretch', marginTop: t.space[1] }}
                >
                  {label}
                </Text>
              )}
            </PressableScale>
          );
        })}
      </View>
    </View>
  );
}
