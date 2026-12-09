import { Text as RNText, type TextProps } from 'react-native';
import { useTheme } from './theme';

type Variant = 'display' | 'title' | 'heading' | 'body' | 'label' | 'caption';
type Tone = 'default' | 'muted' | 'faint' | 'danger' | 'success' | 'inverse' | 'onPrimary' | 'onHeader';

export interface AppTextProps extends TextProps {
  variant?: Variant;
  tone?: Tone;
  weight?: 'regular' | 'medium' | 'semibold' | 'bold';
  center?: boolean;
}

export function Text({ variant = 'body', tone = 'default', weight, center, style, ...rest }: AppTextProps) {
  const t = useTheme();
  const scale = t.type[variant];
  const color = {
    default: t.colors.text,
    muted: t.colors.textMuted,
    faint: t.colors.textFaint,
    danger: t.colors.danger,
    success: t.colors.success,
    inverse: t.colors.textInverse,
    onPrimary: t.colors.onPrimary,
    onHeader: t.colors.onHeader,
  }[tone];
  const isDisplay = variant === 'display' || variant === 'title';
  const family = isDisplay
    ? t.fonts.display
    : weight === 'bold'
      ? t.fonts.bodyBold
      : weight === 'semibold' || variant === 'heading'
        ? t.fonts.bodySemibold
        : weight === 'medium' || variant === 'label'
          ? t.fonts.bodyMedium
          : t.fonts.body;
  return (
    <RNText
      maxFontSizeMultiplier={1.6}
      style={[{ fontFamily: family, fontSize: scale.size, lineHeight: scale.lineHeight, color, textAlign: center ? 'center' : undefined }, style]}
      {...rest}
    />
  );
}
