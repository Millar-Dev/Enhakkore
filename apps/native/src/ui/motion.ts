import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';

/** A light tap back from the phone. Never throws: phones without haptics simply stay still. */
export function lightTap() {
  try {
    void Haptics.selectionAsync()?.catch?.(() => undefined);
  } catch {
    /* no haptics on this phone */
  }
}

/** True when the phone asks for less motion; animations then jump straight to their end. */
export function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => live && setReduce(v))
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v: boolean) => setReduce(v));
    return () => {
      live = false;
      sub?.remove?.();
    };
  }, []);
  return reduce;
}

/**
 * Content that fades and rises into place once, slightly after the one before
 * it (pass its position as `index`). Used for cards and sections as they load.
 */
export function useRiseIn(index = 0) {
  const value = useRef(new Animated.Value(0)).current;
  const reduce = useReducedMotion();
  useEffect(() => {
    if (reduce) {
      value.setValue(1);
      return;
    }
    const anim = Animated.timing(value, { toValue: 1, duration: 420, delay: Math.min(index, 8) * 45, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [value, index, reduce]);
  return { opacity: value, transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] };
}
