import { motion } from '@enhakkore/design-tokens';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing as RNEasing } from 'react-native';
import { Easing, ReduceMotion, useReducedMotion as useStartupReducedMotion, type WithSpringConfig, type WithTimingConfig } from 'react-native-reanimated';
import { selection } from './haptics';

/** @deprecated Use `selection()` from './haptics'. A light tap back from the phone; never throws. */
export function lightTap() {
  selection();
}

/** The last setting the phone reported while the app was open (null until it reports one). */
let reported: boolean | null = null;

/**
 * True when the phone asks for less motion; animations then jump straight to their end.
 * Right from the first frame (Reanimated reads the setting as the app starts, and later
 * screens start from the last change seen), and it follows the setting if the member
 * changes it while the app is open.
 */
export function useReducedMotion(): boolean {
  const atStart = useStartupReducedMotion();
  const [reduce, setReduce] = useState(() => reported ?? atStart);
  useEffect(() => {
    let live = true;
    const update = (v: boolean) => {
      reported = v;
      if (live) setReduce(v);
    };
    // Also ask once: the setting may have changed while nothing was listening.
    void AccessibilityInfo.isReduceMotionEnabled?.()
      .then(update)
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', update);
    return () => {
      live = false;
      sub?.remove?.();
    };
  }, []);
  return reduce;
}

type Curve = keyof typeof motion.easing;
const curve = (name: Curve) => {
  const [x1, y1, x2, y2] = motion.easing[name];
  return Easing.bezier(x1, y1, x2, y2);
};
const timed = (duration: number, easing: Curve): WithTimingConfig => ({ duration, easing: curve(easing), reduceMotion: ReduceMotion.System });

/**
 * Reanimated timing configs built from the motion tokens: `withTiming(1, timing.card)`.
 * Each jumps straight to its end when the phone asks for less motion.
 */
export const timing = {
  /** Under the finger (120 ms). */
  pressIn: timed(motion.duration.pressIn, 'standard'),
  /** Small state changes: a colour, an icon swap (150 ms). */
  micro: timed(motion.duration.micro, 'standard'),
  /** Button and card feedback (180 ms). */
  press: timed(motion.duration.press, 'standard'),
  /** A card or a piece of content arriving (200 ms). */
  card: timed(motion.duration.card, 'standard'),
  /** Moving between pages or tabs (280 ms). */
  page: timed(motion.duration.page, 'emphasized'),
  /** A sheet or dialog opening (300 ms). */
  modal: timed(motion.duration.modal, 'emphasized'),
  /** Something leaving: quick, speeding up as it goes (150 ms). */
  exit: timed(motion.duration.micro, 'exit'),
  /** A number counting to its new value (300 ms). */
  counter: timed(motion.duration.counter, 'standard'),
} satisfies Record<string, WithTimingConfig>;

const sprung = (name: keyof typeof motion.spring): WithSpringConfig => ({ ...motion.spring[name], reduceMotion: ReduceMotion.System });

/** Reanimated spring configs from the motion tokens: `withSpring(1, spring.press)`. */
export const spring = {
  /** Settling back after a press (about 210 ms). */
  press: sprung('press'),
  /** A selection indicator gliding to its new place (about 240 ms). */
  indicator: sprung('indicator'),
  /** The saved-heart pop, with a small overshoot (about 180 ms). */
  heart: sprung('heart'),
} satisfies Record<string, WithSpringConfig>;

/**
 * Content that fades and rises into place once, slightly after the one before
 * it (pass its position as `index`). Used for cards and sections as they load.
 * Kept for the screens that use it; new code animates with Reanimated and `timing`.
 */
export function useRiseIn(index = 0) {
  const value = useRef(new Animated.Value(0)).current;
  const reduce = useReducedMotion();
  useEffect(() => {
    if (reduce) {
      value.setValue(1);
      return;
    }
    const [x1, y1, x2, y2] = motion.easing.standard;
    const anim = Animated.timing(value, {
      toValue: 1,
      duration: motion.duration.card,
      delay: Math.min(index, motion.stagger.max) * motion.stagger.step,
      easing: RNEasing.bezier(x1, y1, x2, y2),
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [value, index, reduce]);
  return { opacity: value, transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] };
}
