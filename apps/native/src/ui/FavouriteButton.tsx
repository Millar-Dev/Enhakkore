import { motion } from '@enhakkore/design-tokens';
import { useEffect, useRef } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming, type WithTimingConfig } from 'react-native-reanimated';
import { Icon } from './Icon';
import { spring, timing, useReducedMotion } from './motion';
import { PressableScale } from './PressableScale';
import { useTheme } from './theme';

export interface FavouriteButtonProps {
  /** Saved right now. The caller owns this and flips it in onToggle (optimistically is best). */
  saved: boolean;
  /** Called on every press: the caller saves or unsaves. */
  onToggle: () => void;
  /**
   * What a screen reader says, translated by the caller and matching the state
   * ("Save Arusha Escape" / "Remove Arusha Escape from saved").
   */
  label: string;
  /** 'sm': a 32-point button with a 16-point heart; 'md' (default): 40 with 20. Both are 48 to the finger. */
  size?: 'sm' | 'md';
  /** 'overlay': a dark circle that reads over any photo. 'plain' (default): only the heart, on a card or page. */
  variant?: 'overlay' | 'plain';
  testID?: string;
  disabled?: boolean;
  /** Where it sits (position, margins). This box never moves under the finger. */
  style?: StyleProp<ViewStyle>;
}

const BOX = { sm: 32, md: 40 } as const;

/** The heart grows to its pop size in half the heart spring's time, so the whole pop stays short (about 60 + 180 ms). */
const POP_RISE: WithTimingConfig = { ...timing.pressIn, duration: motion.spring.heart.duration / 2 };

/**
 * The save heart. An outline turns into a filled gold heart (a 150 ms
 * cross-fade); when that follows a tap it also pops (1 → 1.25 → 1) on the
 * heart spring. Every press gives a selection tap. With reduced motion only
 * the colour changes. The caller owns the saved state.
 */
export function FavouriteButton({ saved, onToggle, label, size = 'md', variant = 'plain', testID, disabled, style }: FavouriteButtonProps) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const box = BOX[size];
  const glyph = size === 'sm' ? t.layout.icon.sm : t.layout.icon.md;
  const fill = useSharedValue(saved ? 1 : 0);
  const scale = useSharedValue(1);
  // Set by a press that saves: the pop plays when the heart then turns gold, so a
  // refresh that changes the state on its own never pops.
  const armed = useRef(false);
  const before = useRef(saved);

  useEffect(() => {
    const changed = saved !== before.current;
    before.current = saved;
    const to = saved ? 1 : 0;
    if (reduce) {
      cancelAnimation(scale);
      scale.value = 1;
      fill.value = to;
    } else {
      fill.value = withTiming(to, timing.micro);
      if (changed && saved && armed.current) {
        scale.value = withSequence(withTiming(t.motion.scale.heartPop, POP_RISE), withSpring(1, spring.heart));
      }
    }
    if (changed) armed.current = false;
  }, [saved, reduce, fill, scale, t.motion.scale.heartPop]);

  const heart = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const outline = useAnimatedStyle(() => ({ opacity: 1 - fill.value }));
  const solid = useAnimatedStyle(() => ({ opacity: fill.value }));
  const idle = variant === 'overlay' ? t.colors.onImage : t.colors.text;

  return (
    <PressableScale
      testID={testID}
      accessibilityLabel={label}
      accessibilityState={{ selected: saved }}
      disabled={disabled}
      haptic="selection"
      hitSlop={(t.touchTarget - box) / 2}
      onPress={() => {
        armed.current = !saved;
        onToggle();
      }}
      containerStyle={[style, disabled ? { opacity: 0.5 } : null]}
      style={[
        { width: box, height: box, borderRadius: box / 2, alignItems: 'center', justifyContent: 'center' },
        variant === 'overlay' ? { backgroundColor: t.colors.scrim } : null,
      ]}
    >
      <Animated.View testID={testID ? `${testID}-heart` : undefined} aria-hidden style={[{ width: glyph, height: glyph }, heart]}>
        <Animated.View testID={testID ? `${testID}-outline` : undefined} style={[StyleSheet.absoluteFill, outline]}>
          <Icon name="heart" size={glyph} color={idle} />
        </Animated.View>
        <Animated.View testID={testID ? `${testID}-filled` : undefined} style={[StyleSheet.absoluteFill, solid]}>
          <Icon name="heart" size={glyph} color={variant === 'overlay' ? t.colors.headerAccent : t.colors.highlightText} filled />
        </Animated.View>
      </Animated.View>
    </PressableScale>
  );
}
