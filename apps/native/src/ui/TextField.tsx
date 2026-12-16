import { forwardRef, useState, type ComponentRef } from 'react';
import { Pressable, TextInput, View, type TextInputProps } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { timing, useReducedMotion } from './motion';
import { Text } from './Text';
import { useTheme } from './theme';

export type TextFieldHandle = ComponentRef<typeof TextInput>;

export interface TextFieldProps extends TextInputProps {
  label: string;
  hint?: string;
  error?: string;
  /** Adds a show/hide control and keeps the value hidden by default. */
  secret?: boolean;
  showLabel?: string;
  hideLabel?: string;
}

/** The focus ring's width; the resting outline is 1. */
const FOCUS_RING = 1.5;

/**
 * A labelled text field: a midnight box with a control outline and 16-point corners.
 * A 1.5-point gold ring fades in while it has focus (red when there is an error),
 * without moving anything. Typed text is 16 points, so mobile browsers do not zoom in.
 * `style` goes on the text input itself (multiline fields set their height there);
 * with a testID the ring gets `${testID}-focus`.
 */
export const TextField = forwardRef<TextFieldHandle, TextFieldProps>(function TextField(
  { label, hint, error, secret, showLabel = 'Show', hideLabel = 'Hide', style, onFocus, onBlur, ...rest },
  ref,
) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const [hidden, setHidden] = useState(true);
  const ring = useSharedValue(0);
  const ringStyle = useAnimatedStyle(() => ({ opacity: ring.value }));
  // The ring fades over 150 ms; with reduced motion it simply appears.
  const showRing = (on: boolean) => {
    ring.value = reduce ? (on ? 1 : 0) : withTiming(on ? 1 : 0, timing.micro);
  };
  const outline = error ? t.colors.danger : t.colors.borderControl;
  const radius = t.radius.field;
  const testID = rest.testID;

  return (
    <View style={{ gap: t.space[1] }}>
      <Text variant="label" tone="muted">
        {label}
      </Text>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: t.touchTarget,
          borderRadius: radius,
          borderWidth: 1,
          borderColor: outline,
          backgroundColor: t.colors.surfaceField,
          paddingHorizontal: t.space[4],
        }}
      >
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          accessibilityHint={error ?? hint}
          placeholderTextColor={t.colors.textFaint}
          selectionColor={t.colors.gold}
          cursorColor={t.colors.gold}
          underlineColorAndroid="transparent"
          secureTextEntry={secret ? hidden : undefined}
          maxFontSizeMultiplier={1.6}
          {...rest}
          onFocus={(e) => {
            showRing(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            showRing(false);
            onBlur?.(e);
          }}
          style={[
            {
              flex: 1,
              // On the web an <input> will not shrink below about 20 characters, which pushed
              // "Show password" out of the box at 360 points; 0 lets it give way to the control.
              minWidth: 0,
              fontFamily: t.fonts.body,
              fontSize: t.type.input.size,
              color: t.colors.text,
              paddingVertical: t.space[3],
              // The gold ring marks focus; no second browser outline on the web (with the style
              // set too: Chrome draws its "auto" focus ring at any width).
              outlineWidth: 0,
              outlineStyle: 'solid',
            },
            style,
          ]}
        />
        {secret ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={hidden ? showLabel : hideLabel}
            hitSlop={t.space[1]}
            onPress={() => setHidden((h) => !h)}
            style={({ pressed }) => ({
              minHeight: t.touchTarget,
              justifyContent: 'center',
              paddingHorizontal: t.space[2],
              marginRight: -t.space[2],
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text variant="label" weight="semibold" tone="muted">
              {hidden ? showLabel : hideLabel}
            </Text>
          </Pressable>
        ) : null}
        {/* Drawn over the 1-point outline (hence -1), so focusing moves nothing. */}
        <Animated.View
          aria-hidden
          testID={testID ? `${testID}-focus` : undefined}
          style={[
            {
              position: 'absolute',
              top: -1,
              left: -1,
              right: -1,
              bottom: -1,
              borderRadius: radius + 1,
              borderWidth: FOCUS_RING,
              borderColor: error ? t.colors.danger : t.colors.gold,
              pointerEvents: 'none',
            },
            ringStyle,
          ]}
        />
      </View>
      {error ? (
        <Text variant="caption" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="caption" tone="faint">
          {hint}
        </Text>
      ) : null}
    </View>
  );
});
