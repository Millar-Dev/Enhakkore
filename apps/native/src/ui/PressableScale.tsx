import { motion } from '@enhakkore/design-tokens';
import { forwardRef, type ComponentRef, type ReactNode } from 'react';
import { Pressable, type GestureResponderEvent, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { impactLight, selection } from './haptics';
import { spring, timing, useReducedMotion } from './motion';

export interface PressableScaleProps extends Omit<PressableProps, 'style' | 'children'> {
  children?: ReactNode;
  /** How small it gets under the finger. Default motion.scale.press (0.97); cards use motion.scale.card. */
  scaleTo?: number;
  /** Tap back from the phone when the press lands. Off by default. */
  haptic?: 'selection' | 'light' | false;
  /** The box that moves: background, radius, padding, the children's layout. */
  style?: StyleProp<ViewStyle>;
  /** The touch area around it, which never moves: put flex, alignSelf and margins here. */
  containerStyle?: StyleProp<ViewStyle>;
}

/** What a ref on PressableScale points at: the touch area (a Pressable). */
export type PressableScaleHandle = ComponentRef<typeof Pressable>;

/** How faint the box gets under the finger when the phone asks for less motion (no scaling then). */
const REDUCED_PRESS_OPACITY = 0.7;

/**
 * A Pressable whose content gives a little under the finger and springs back.
 * With reduced motion it only dims. The touch area itself never moves, so
 * hitSlop, accessibility and testID stay exactly where they are put.
 */
export const PressableScale = forwardRef<PressableScaleHandle, PressableScaleProps>(function PressableScale(
  {
    children,
    scaleTo = motion.scale.press,
    haptic = false,
    style,
    containerStyle,
    disabled,
    accessibilityRole = 'button',
    accessibilityState,
    onPressIn,
    onPressOut,
    onPress,
    ...rest
  },
  ref,
) {
  const reduce = useReducedMotion();
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);
  const pressed = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ scale: scale.value }] }));

  return (
    <Pressable
      ref={ref}
      accessibilityRole={accessibilityRole}
      accessibilityState={{ disabled: !!disabled, ...accessibilityState }}
      disabled={disabled}
      onPressIn={(e: GestureResponderEvent) => {
        if (reduce) opacity.value = withTiming(REDUCED_PRESS_OPACITY, timing.pressIn);
        else scale.value = withTiming(scaleTo, timing.pressIn);
        onPressIn?.(e);
      }}
      onPressOut={(e: GestureResponderEvent) => {
        if (reduce) opacity.value = withTiming(1, timing.micro);
        else scale.value = withSpring(1, spring.press);
        onPressOut?.(e);
      }}
      onPress={(e: GestureResponderEvent) => {
        if (haptic === 'selection') selection();
        else if (haptic === 'light') impactLight();
        onPress?.(e);
      }}
      style={containerStyle}
      {...rest}
    >
      <Animated.View style={[style, pressed]}>{children}</Animated.View>
    </Pressable>
  );
});
