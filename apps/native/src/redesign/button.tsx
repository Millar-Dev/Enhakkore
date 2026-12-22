import { corner, holdToDelete, target } from '@enhakkore/design-tokens/redesign';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import { impactLight, selection, warning } from '@/ui/haptics';
import { useReducedMotion } from '@/ui/motion';
import { Badge, Dots, Icon, Press, Text, spring, useScreenReader, type RedesignIcon } from './base';
import { useColors } from './theme';

export interface ButtonProps {
  children: string;
  onPress: () => void;
  /** main: the one main action on a screen. quiet: everything else. text: the least. danger: removes something. */
  kind?: 'main' | 'quiet' | 'text' | 'danger';
  /** large is 48 high, small is 44. */
  size?: 'large' | 'small';
  icon?: RedesignIcon;
  full?: boolean;
  /** Working on it: keeps its size, ignores presses and says so. */
  busy?: boolean;
  disabled?: boolean;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function Button({ children, onPress, kind = 'main', size = 'large', icon, full, busy = false, disabled = false, accessibilityHint, style, testID }: ButtonProps) {
  const c = useColors();
  const [bg, ink] = disabled ? [c.fill, c.textSecondary] : ({ main: [c.accent, c.onAccent], quiet: [c.fill, c.text], text: ['transparent', c.text], danger: [c.errorTint, c.error] } as const)[kind];
  return (
    <Press
      testID={testID}
      accessibilityLabel={children}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={() => { if (kind === 'main') impactLight(); onPress(); }}
      style={[{ minHeight: size === 'small' ? target.min : target.button, borderRadius: corner.control, backgroundColor: bg, alignSelf: full ? 'stretch' : 'flex-start' }, style]}
    >
      <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, paddingHorizontal: kind === 'text' ? 8 : size === 'small' ? 16 : 20 }, busy && { opacity: 0 }]}>
        {icon && <Icon name={icon} size={20} color={ink} />}
        <Text role="button" color={ink} style={[{ flexShrink: 1, textAlign: 'center' }, kind === 'text' && { borderBottomWidth: 2, borderBottomColor: disabled ? c.textSecondary : c.accent }]}>{children}</Text>
      </View>
      {busy && <View style={[COVER, { alignItems: 'center', justifyContent: 'center' }]}><Dots color={ink} /></View>}
    </Press>
  );
}
const COVER: ViewStyle = { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, pointerEvents: 'none' };

/** A picture-only button. `label` is what a screen reader says. */
export function IconButton({ icon, label, onPress, count, filled, disabled, quiet, color, style, testID }: { icon: RedesignIcon; label: string; onPress: () => void; count?: number; filled?: boolean; disabled?: boolean; quiet?: boolean; color?: string; style?: StyleProp<ViewStyle>; testID?: string }) {
  const c = useColors();
  return (
    <Press testID={testID} shrink={0.9} disabled={disabled} accessibilityLabel={count ? `${label}, ${count > 99 ? '99+' : count}` : label} accessibilityState={{ disabled: !!disabled }} onPress={onPress}
      style={[{ width: target.min, height: target.min, borderRadius: target.min / 2 }, quiet && { backgroundColor: c.fill }, style]}>
      <Icon name={icon} filled={filled} size={24} color={color ?? (disabled ? c.textHelper : c.text)} />
      <Badge count={count} ring={c.background} style={{ position: 'absolute', top: 0, left: 22 }} />
    </Press>
  );
}

const LAND = 0.24;
function Ring({ drop, size, late, color }: { drop: SharedValue<number>; size: number; late: number; color: string }) {
  const s = useAnimatedStyle(() => {
    const p = Math.max(0, Math.min(1, (drop.value - LAND - late) / (1 - LAND - late)));
    return { opacity: p > 0 ? 0.75 * (1 - p) : 0, transform: [{ scale: 0.3 + 0.7 * p }] };
  });
  return <Animated.View style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: color }, s]} />;
}

export interface ToggleButtonProps {
  icon: Extract<RedesignIcon, 'heart' | 'bookmark' | 'star' | 'bell'>;
  on: boolean;
  onChange: (on: boolean) => void;
  /** Says what it does and stays the same; the selected state carries on or off. */
  label: string;
  /** drop: a drop lands and the shape fills from there. fill: it fills from the bottom. */
  effect?: 'drop' | 'fill';
  count?: number;
  disabled?: boolean;
  color?: string;
  testID?: string;
}

/**
 * Like, save, follow. The screen owns `on`. Tapping again mid-way turns it
 * around at once, from wherever the fill is.
 */
export function ToggleButton({ icon, on, onChange, label, effect = 'fill', count, disabled, color, testID }: ToggleButtonProps) {
  const c = useColors();
  const less = useReducedMotion();
  const paint = useSharedValue(on ? 1 : 0);
  const drop = useSharedValue(1);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    cancelAnimation(drop);
    drop.value = 1;
    paint.value = withSpring(on ? 1 : 0, spring.marker);
    if (on && effect === 'drop' && !less) {
      drop.value = 0;
      drop.value = withTiming(1, { duration: 480, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.System });
    }
  }, [on, effect, less, paint, drop]);
  const ink = color ?? c.text;
  const water = effect === 'drop';
  const fill = useAnimatedStyle(() => (water ? { opacity: paint.value > 0.02 ? 1 : 0, transform: [{ scale: Math.max(0.01, Math.min(1.06, paint.value)) }] } : { height: 25 * Math.max(0, Math.min(1, paint.value)) }), [water]);
  const falling = useAnimatedStyle(() => ({ opacity: drop.value < LAND ? 0.4 + (0.6 * drop.value) / LAND : 0, transform: [{ translateY: -34 * (1 - Math.min(1, drop.value / LAND)) }, { rotate: '45deg' }] }));
  return (
    <Press testID={testID} shrink={0.9} disabled={disabled} accessibilityRole="togglebutton" accessibilityLabel={count === undefined ? label : `${label}, ${count}`} accessibilityState={{ checked: on, disabled: !!disabled }}
      onPress={() => { selection(); onChange(!on); }} style={{ minWidth: target.min, height: target.min, borderRadius: target.min / 2 }}>
      <View aria-hidden style={{ width: 25, height: 25, marginHorizontal: 9, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={25} color={ink} />
        <Animated.View style={[{ position: 'absolute', left: 0, bottom: 0, width: 25, overflow: water ? 'visible' : 'hidden' }, water && { height: 25 }, fill]}>
          <View style={{ position: 'absolute', left: 0, bottom: 0 }}><Icon name={icon} filled size={25} color={water ? c.accent : ink} /></View>
        </Animated.View>
        {water && !less && (
          <View style={{ position: 'absolute', width: 60, height: 60, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
            <Animated.View style={[{ position: 'absolute', width: 9, height: 9, borderRadius: 5, borderTopLeftRadius: 0, backgroundColor: c.accent }, falling]} />
            <Ring drop={drop} size={46} late={0} color={c.accent} /><Ring drop={drop} size={60} late={0.18} color={c.accent} />
          </View>
        )}
      </View>
      {count !== undefined && <Text aria-hidden role="supporting" color={ink} style={{ marginLeft: -3, marginRight: 9, minWidth: 18 }}>{count}</Text>}
    </Press>
  );
}

/**
 * Deletes after a deliberate one-second hold. Letting go early cancels, and the
 * bar runs back from where it was. With a screen reader or a keyboard, which
 * send a single press, it asks first: press once, then press again to confirm.
 */
export function HoldButton({ children, confirmLabel, hint, onConfirm, icon = 'trash-2', full, disabled, testID }: { children: string; confirmLabel: string; hint: string; onConfirm: () => void; icon?: RedesignIcon; full?: boolean; disabled?: boolean; testID?: string }) {
  const c = useColors();
  const reader = useScreenReader();
  const held = useSharedValue(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const byHand = useRef(false);
  const [asked, setAsked] = useState(false);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!asked) return;
    const t = setTimeout(() => setAsked(false), 5000);
    return () => clearTimeout(t);
  }, [asked]);
  const stop = () => {
    clearTimeout(timer.current);
    held.value = withTiming(0, { duration: 200 });
  };
  const start = () => {
    if (reader) return;
    byHand.current = true;
    // The bar is information, so it fills with reduced motion too.
    held.value = withTiming(1, { duration: holdToDelete * (1 - held.value), easing: Easing.linear, reduceMotion: ReduceMotion.Never });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { stop(); warning(); onConfirm(); }, holdToDelete);
  };
  const press = () => {
    if (byHand.current) { byHand.current = false; return; }
    if (asked) { setAsked(false); onConfirm(); } else setAsked(true);
  };
  const bar = useAnimatedStyle(() => ({ width: `${held.value * 100}%` }));
  return (
    <Press testID={testID} disabled={disabled} accessibilityLabel={asked ? confirmLabel : children} accessibilityHint={reader ? undefined : hint} accessibilityState={{ disabled: !!disabled }} onPressIn={start} onPressOut={stop} onPress={press}
      style={{ minHeight: target.button, borderRadius: corner.control, overflow: 'hidden', backgroundColor: disabled ? c.fill : c.errorTint, alignSelf: full ? 'stretch' : 'flex-start' }}>
      <Animated.View testID={testID && `${testID}-bar`} style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: c.error, opacity: 0.22 }, bar]} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20 }} accessibilityLiveRegion="polite">
        <Icon name={icon} size={20} color={disabled ? c.textSecondary : c.error} />
        <Text role="button" color={disabled ? c.textSecondary : c.error}>{asked ? confirmLabel : children}</Text>
      </View>
    </Press>
  );
}

/** Buttons side by side, wrapping when the words are long. */
export function ButtonRow({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>{children}</View>;
}
