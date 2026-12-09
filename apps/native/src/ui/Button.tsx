import { ActivityIndicator, Pressable, View, type PressableProps } from 'react-native';
import { Text } from './Text';
import { useTheme } from './theme';

export interface ButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  label: string;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  loading?: boolean;
  full?: boolean;
}

export function Button({ label, variant = 'primary', loading, disabled, full = true, ...rest }: ButtonProps) {
  const t = useTheme();
  const inactive = disabled || loading;
  const palette = {
    primary: { bg: t.colors.primary, fg: t.colors.onPrimary, border: t.colors.primary },
    secondary: { bg: t.colors.surface, fg: t.colors.text, border: t.colors.borderStrong },
    ghost: { bg: 'transparent', fg: t.colors.text, border: 'transparent' },
    danger: { bg: t.colors.danger, fg: '#ffffff', border: t.colors.danger },
  }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      style={({ pressed }) => ({
        minHeight: t.touchTarget,
        paddingHorizontal: t.space[5],
        borderRadius: t.radius.pill,
        backgroundColor: palette.bg,
        borderWidth: 1,
        borderColor: palette.border,
        alignItems: 'center',
        justifyContent: 'center',
        alignSelf: full ? 'stretch' : 'flex-start',
        opacity: inactive ? 0.55 : pressed ? 0.85 : 1,
      })}
      {...rest}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
        {loading ? <ActivityIndicator color={palette.fg} /> : null}
        <Text variant="label" weight="semibold" style={{ color: palette.fg }}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}
