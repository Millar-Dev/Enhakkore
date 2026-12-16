import { motion } from '@enhakkore/design-tokens';
import { useEffect, useRef, useState } from 'react';
import type { StyleProp, TextStyle } from 'react-native';
import { cancelAnimation, useAnimatedReaction, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { timing, useReducedMotion } from './motion';
import { Text, type AppTextProps } from './Text';

export interface AnimatedCounterProps {
  /**
   * The number to show. Render the counter only once the number is known: never pass 0
   * as a stand-in, or the screen would show (and count up from) a number nobody gave it.
   */
  value: number;
  /** Turns a number into text (grouping, currency). Default: its digits, with as many decimals as `value` has. */
  format?: (value: number) => string;
  /** How long a change takes to count, in milliseconds. Default: the motion token (motion.duration.counter, 300). */
  duration?: number;
  /** 'stat' (default, 28 points), 'heading' (18) or 'body' (15). */
  variant?: 'stat' | 'heading' | 'body';
  /** Shown before the number ("TZS "). */
  prefix?: string;
  /** Shown after the number ("%", " joined"). */
  suffix?: string;
  /** What screen readers say. Default: the final text, never a number on its way there. */
  accessibilityLabel?: string;
  tone?: AppTextProps['tone'];
  testID?: string;
  style?: StyleProp<TextStyle>;
}

/** Decimals a number is written with: 80 → 0, 4.6 → 1, 1.5e-7 → 8 (at most 20). */
export function decimalsOf(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const [digits, exponent] = String(value).split('e');
  const decimals = (digits.split('.')[1]?.length ?? 0) - Number(exponent ?? 0);
  return Math.min(20, Math.max(0, decimals));
}

/** A number with a fixed number of decimals, never "-0" on the way to or from zero. */
function plain(value: number, decimals: number): string {
  if (!Number.isFinite(value)) return String(value);
  const text = value.toFixed(decimals);
  return /^-0(\.0+)?$/.test(text) ? text.slice(1) : text;
}

/**
 * A number that counts to its new value when it changes (a refreshed total, a result coming in).
 * It shows the number it is given straight away on the first render and never counts up from
 * zero; with reduced motion it jumps. Digits are tabular so the width stays still while it counts.
 */
export function AnimatedCounter({
  value,
  format,
  duration = motion.duration.counter,
  variant = 'stat',
  prefix = '',
  suffix = '',
  accessibilityLabel,
  tone,
  testID,
  style,
}: AnimatedCounterProps) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(value);
  const counting = useSharedValue(value);
  const last = useRef(value);
  // Numbers on the way are rounded to the decimals of the final value: no long tails, fewer redraws.
  const precision = 10 ** decimalsOf(value);

  useAnimatedReaction(
    () => counting.value,
    (now, before) => {
      if (now === before) return;
      scheduleOnRN(setShown, now === value ? value : Math.round(now * precision) / precision);
    },
  );

  useEffect(() => {
    const from = last.current;
    if (Object.is(from, value)) return;
    last.current = value;
    if (reduce || duration <= 0 || !Number.isFinite(from) || !Number.isFinite(value)) {
      cancelAnimation(counting);
      counting.value = value;
      setShown(value);
      return;
    }
    counting.value = withTiming(value, { ...timing.counter, duration });
  }, [value, reduce, duration, counting]);

  // Nothing keeps counting after the counter is gone.
  useEffect(() => () => cancelAnimation(counting), [counting]);

  const text = (n: number) => `${prefix}${format ? format(n) : plain(n, decimalsOf(value))}${suffix}`;
  return (
    <Text variant={variant} tone={tone} tabular accessibilityLabel={accessibilityLabel ?? text(value)} testID={testID} style={style}>
      {text(shown)}
    </Text>
  );
}
