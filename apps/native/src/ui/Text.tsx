import { Text as RNText, type TextProps, type TextStyle } from 'react-native';
import { useTheme } from './theme';

type Variant = 'display' | 'title' | 'section' | 'heading' | 'body' | 'label' | 'caption' | 'micro' | 'stat';
type Tone =
  | 'default'
  | 'muted'
  | 'faint'
  | 'danger'
  | 'success'
  | 'warning'
  | 'info'
  | 'gold'
  | 'inverse'
  | 'onPrimary'
  | 'onHeader'
  | 'onGold'
  | 'onImage';
type Weight = 'regular' | 'medium' | 'semibold' | 'bold';

export interface AppTextProps extends TextProps {
  /**
   * display and title use the serif (page titles, editorial heroes); section,
   * heading, body, label, caption, micro and stat use the sans.
   */
  variant?: Variant;
  tone?: Tone;
  /** Sans variants only. It can make a variant heavier, never lighter than its own weight. */
  weight?: Weight;
  center?: boolean;
  /** Digits of equal width, so changing numbers and columns of figures do not jiggle. On by default for `stat`. */
  tabular?: boolean;
}

const WEIGHTS: Weight[] = ['regular', 'medium', 'semibold', 'bold'];

/** The weight each sans variant has on its own. */
const VARIANT_WEIGHT: Record<Exclude<Variant, 'display' | 'title'>, Weight> = {
  section: 'semibold',
  heading: 'semibold',
  stat: 'semibold',
  label: 'medium',
  micro: 'medium',
  body: 'regular',
  caption: 'regular',
};

const TABULAR: TextStyle = { fontVariant: ['tabular-nums'] };

export function Text({ variant = 'body', tone = 'default', weight, center, tabular, style, ...rest }: AppTextProps) {
  const t = useTheme();
  const scale = t.type[variant];
  const color = {
    default: t.colors.text,
    muted: t.colors.textMuted,
    faint: t.colors.textFaint,
    danger: t.colors.danger,
    success: t.colors.success,
    warning: t.colors.warning,
    info: t.colors.info,
    gold: t.colors.highlightText,
    inverse: t.colors.textInverse,
    onPrimary: t.colors.onPrimary,
    onHeader: t.colors.onHeader,
    onGold: t.colors.onGold,
    onImage: t.colors.onImage,
  }[tone];
  // Each weight is its own font file: Android fakes fontWeight on custom fonts, so it is never set.
  let family: string = t.fonts.display;
  if (variant !== 'display' && variant !== 'title') {
    const own = VARIANT_WEIGHT[variant];
    const chosen = weight && WEIGHTS.indexOf(weight) > WEIGHTS.indexOf(own) ? weight : own;
    family = { regular: t.fonts.body, medium: t.fonts.bodyMedium, semibold: t.fonts.bodySemibold, bold: t.fonts.bodyBold }[chosen];
  }
  return (
    <RNText
      maxFontSizeMultiplier={1.6}
      style={[
        { fontFamily: family, fontSize: scale.size, lineHeight: scale.lineHeight, color, textAlign: center ? 'center' : undefined },
        (tabular ?? variant === 'stat') ? TABULAR : null,
        style,
      ]}
      {...rest}
    />
  );
}
