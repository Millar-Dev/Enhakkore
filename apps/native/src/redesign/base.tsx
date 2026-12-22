import { ICON_GRID, appFonts, badgeCount, filledIcons, icons, springs, typeRoles, type RedesignIcon } from '@enhakkore/design-tokens/redesign';
import { useEffect, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { AccessibilityInfo, Platform, Pressable, Text as RNText, View, type NativeSyntheticEvent, type PressableProps, type StyleProp, type TargetedEvent, type TextProps, type TextStyle, type ViewStyle } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { useReducedMotion } from '@/ui/motion';
import { useColors } from './theme';

export type { RedesignIcon };

/** Reanimated settings for the shared springs. Each goes straight to its end when the phone asks for less motion. */
export const spring = {
  marker: { ...springs.marker, mass: 1, reduceMotion: ReduceMotion.System },
  sheet: { ...springs.sheet, mass: 1, reduceMotion: ReduceMotion.System },
};

export type TextRole = keyof typeof typeRoles;
export type Ink = 'text' | 'textSecondary' | 'textHelper' | 'onAccent' | 'success' | 'warning' | 'error' | 'info';

/** Words in one of the shared sizes. They grow with the phone's text size. */
export function Text({ role = 'body', ink = 'text', color, style, ...rest }: Omit<TextProps, 'role'> & { role?: TextRole; ink?: Ink; color?: string; ref?: Ref<ComponentRef<typeof RNText>> }) {
  const c = useColors();
  const r = typeRoles[role];
  const base: TextStyle = { fontFamily: appFonts[r.app], fontSize: r.size, lineHeight: Math.round(r.size * r.lineHeight), letterSpacing: r.tracking * r.size, color: color ?? c[ink] };
  return <RNText {...rest} style={[base, style]} />;
}

/** An icon beside words is decoration. An icon on its own needs a labelled button around it. */
export function Icon({ name, filled, size = 22, color }: { name: RedesignIcon; filled?: boolean; size?: number; color?: string }) {
  const c = useColors();
  const d = (filled && (filledIcons as Partial<Record<RedesignIcon, string>>)[name]) || icons[name];
  return (
    <View aria-hidden style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox={`0 0 ${ICON_GRID} ${ICON_GRID}`}><Path d={d} fill={color ?? c.text} /></Svg>
    </View>
  );
}

/** A ring for people using a keyboard. On the web, not after a mouse or touch press. */
export function useFocusRing(color?: string) {
  const c = useColors();
  const [on, setOn] = useState(false);
  const onFocus = (e: NativeSyntheticEvent<TargetedEvent>) => setOn(Platform.OS !== 'web' || (e.target as unknown as Element).matches?.(':focus-visible') !== false);
  const ring: ViewStyle | null = on ? { outlineWidth: 3, outlineStyle: 'solid', outlineColor: color ?? c.text, outlineOffset: 2 } : Platform.OS === 'web' ? { outlineWidth: 0 } : null;
  return { ring, handlers: { onFocus, onBlur: () => setOn(false) } };
}

/** True while a screen reader is on: holding and dragging then need another way. */
export function useScreenReader() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isScreenReaderEnabled?.().then((v) => live && setOn(v)).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener?.('screenReaderChanged', setOn);
    return () => { live = false; sub?.remove?.(); };
  }, []);
  return on;
}

export type PressProps = Omit<PressableProps, 'style' | 'children' | 'role'> & {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  /** How small it gets under a finger. 1 only dims. */
  shrink?: number;
  /** The ring's colour, for parts on a photo. */
  ringColor?: string;
  ref?: Ref<ComponentRef<typeof View>>;
};

/** Anything that can be pressed: gives a little at once, and springs back from wherever it is. */
export function Press({ style, children, shrink = 0.97, ringColor, onPressIn, onPressOut, onFocus, onBlur, accessibilityRole = 'button', ref, ...rest }: PressProps) {
  const less = useReducedMotion();
  const down = useSharedValue(0);
  const { ring, handlers } = useFocusRing(ringColor);
  const moving = useAnimatedStyle(() => (less || shrink === 1 ? { opacity: 1 - 0.25 * down.value } : { transform: [{ scale: 1 - (1 - shrink) * down.value }] }), [less, shrink]);
  return (
    <Animated.View style={[style, moving, ring]}>
      <Pressable
        ref={ref}
        accessibilityRole={accessibilityRole}
        {...rest}
        onPressIn={(e) => { down.value = withSpring(1, spring.marker); onPressIn?.(e); }}
        onPressOut={(e) => { down.value = withSpring(0, spring.marker); onPressOut?.(e); }}
        onFocus={(e) => { handlers.onFocus(e as never); onFocus?.(e); }}
        onBlur={(e) => { handlers.onBlur(); onBlur?.(e); }}
        style={[FILL, Platform.OS === 'web' && { outlineWidth: 0 }]}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}
const FILL: ViewStyle = { flexGrow: 1, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'center' };

/** An unread count. Nothing at zero, 99+ above ninety-nine. */
export function Badge({ count, ring, style }: { count?: number; ring?: string; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  const words = badgeCount(count);
  if (!words) return null;
  return (
    <View aria-hidden style={[{ minWidth: 20, height: 20, paddingHorizontal: 5, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accent }, ring ? { boxShadow: `0 0 0 2px ${ring}` } : null, style]}>
      <Text role="small" ink="onAccent" maxFontSizeMultiplier={1.2} style={{ lineHeight: 17 }}>{words}</Text>
    </View>
  );
}

function Dot({ i, color, still }: { i: number; color: string; still: boolean }) {
  const y = useSharedValue(0);
  useEffect(() => {
    if (still) return;
    y.value = withDelay(i * 120, withRepeat(withSequence(withTiming(1, { duration: 270 }), withTiming(0, { duration: 360 }), withTiming(0, { duration: 270 })), 30));
  }, [i, still, y]);
  const s = useAnimatedStyle(() => ({ opacity: still ? 0.8 : 0.45 + 0.55 * y.value, transform: [{ translateY: -6 * y.value }] }), [still]);
  return <Animated.View style={[{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }, s]} />;
}
/** Three drops: something is on its way. The part around them says what. They rest after about half a minute, to spare the battery. */
export function Dots({ color }: { color?: string }) {
  const c = useColors();
  const still = useReducedMotion();
  return <View aria-hidden style={{ flexDirection: 'row', gap: 4 }}>{[0, 1, 2].map((i) => <Dot key={i} i={i} still={still} color={color ?? c.text} />)}</View>;
}
