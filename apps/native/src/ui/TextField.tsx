import { forwardRef, useState, type ComponentRef } from 'react';
import { Pressable, TextInput, View, type TextInputProps } from 'react-native';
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

export const TextField = forwardRef<TextFieldHandle, TextFieldProps>(function TextField(
  { label, hint, error, secret, showLabel = 'Show', hideLabel = 'Hide', style, ...rest },
  ref,
) {
  const t = useTheme();
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);
  const borderColor = error ? t.colors.danger : focused ? t.colors.focus : t.colors.borderStrong;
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
          borderRadius: t.radius.field,
          borderWidth: focused ? 2 : 1,
          borderColor,
          backgroundColor: t.colors.surface,
          paddingHorizontal: t.space[3],
        }}
      >
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          accessibilityHint={error ?? hint}
          placeholderTextColor={t.colors.textFaint}
          secureTextEntry={secret ? hidden : undefined}
          onFocus={(e) => {
            setFocused(true);
            rest.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            rest.onBlur?.(e);
          }}
          maxFontSizeMultiplier={1.6}
          style={[{ flex: 1, fontFamily: t.fonts.body, fontSize: t.type.body.size, color: t.colors.text, paddingVertical: t.space[3] }, style]}
          {...rest}
        />
        {secret ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={hidden ? showLabel : hideLabel}
            hitSlop={12}
            onPress={() => setHidden((h) => !h)}
          >
            <Text variant="caption" weight="semibold" tone="muted">
              {hidden ? showLabel : hideLabel}
            </Text>
          </Pressable>
        ) : null}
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
