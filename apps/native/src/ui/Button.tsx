import { useRef } from 'react';
import { ActivityIndicator, Animated, Pressable, View, type GestureResponderEvent, type PressableProps } from 'react-native';
import { lightTap } from './motion';
import { Text } from './Text';
import { useTheme } from './theme';

export interface ButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  label: string;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  loading?: boolean;
  full?: boolean;
}

/** A pill button that gives under the finger (a soft spring) and taps back lightly on the main action. */
export function Button({ label, variant = 'primary', loading, disabled, full = true, onPress, onPressIn, onPressOut, ...rest }: ButtonProps) {
  const t = useTheme();
  const inactive = disabled || loading;
  const scale = useRef(new Animated.Value(1)).current;
  const spring = (to: number) => Animated.spring(scale, { toValue: to, useNativeDriver: true, speed: 40, bounciness: to === 1 ? 6 : 0 }).start();
  const palette = {
    primary: { bg: t.colors.primary, fg: t.colors.onPrimary, border: t.colors.primary },
    secondary: { bg: t.colors.surface, fg: t.colors.text, border: t.colors.borderStrong },
    ghost: { bg: 'transparent', fg: t.colors.text, border: 'transparent' },
    danger: { bg: t.colors.danger, fg: t.name === 'dark' ? t.colors.textInverse : '#ffffff', border: t.colors.danger },
  }[variant];
  // A disabled main button rests quietly on the surface instead of turning a muddy grey.
  const look = disabled && !loading && (variant === 'primary' || variant === 'danger') ? { bg: t.colors.surfaceRaised, fg: t.colors.textFaint, border: t.colors.border } : palette;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPressIn={(e: GestureResponderEvent) => {
        spring(0.965);
        onPressIn?.(e);
      }}
      onPressOut={(e: GestureResponderEvent) => {
        spring(1);
        onPressOut?.(e);
      }}
      onPress={(e: GestureResponderEvent) => {
        if (variant === 'primary' || variant === 'danger') lightTap();
        onPress?.(e);
      }}
      style={{ alignSelf: full ? 'stretch' : 'flex-start' }}
      {...rest}
    >
      <Animated.View
        style={{
          minHeight: t.touchTarget,
          paddingHorizontal: t.space[6],
          borderRadius: t.radius.pill,
          backgroundColor: look.bg,
          borderWidth: 1,
          borderColor: look.border,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: loading ? 0.7 : disabled && look === palette ? 0.5 : 1,
          transform: [{ scale }],
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
          {loading ? <ActivityIndicator color={look.fg} /> : null}
          <Text variant="label" weight="bold" style={{ color: look.fg, letterSpacing: 0.2 }}>
            {label}
          </Text>
        </View>
      </Animated.View>
    </Pressable>
  );
}
