import type { CategoryKey } from '@enhakkore/design-tokens';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';
import { useTheme, type Theme } from './theme';

export type BadgeTone = 'neutral' | 'gold' | 'success' | 'warning' | 'danger' | 'info' | CategoryKey;
export type BadgeVariant = 'soft' | 'solid' | 'outline';

export interface BadgeProps {
  /** The words, translated by the caller. */
  label: string;
  /** Default 'neutral'. A category key (food, stays, venues, attractions) uses that category's colours. */
  tone?: BadgeTone;
  /** 'soft' (default): a tint with coloured text. 'solid': a full fill. 'outline': a ring on plain surfaces, never over photos. */
  variant?: BadgeVariant;
  /** A small icon before the label. */
  icon?: IconName;
  /** A small, still dot before the label (a live match). It never pulses. */
  dot?: boolean;
  /** 'sm' (12-point text) or 'md' (13-point text, the default). */
  size?: 'sm' | 'md';
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export interface BadgeColors {
  background?: string;
  text: string;
  border?: string;
}

const STATUS = {
  success: ['success', 'successSurface'],
  warning: ['warning', 'warningSurface'],
  danger: ['danger', 'dangerSurface'],
  info: ['info', 'infoSurface'],
} as const;

/**
 * A badge's fill, text and outline colours. Each pair is one the token contrast
 * tests check: a status colour on its own soft tint, `onStatus` on a solid status
 * fill, `onGold` on gold, and ivory (never the category colour) on a category tint.
 */
export function badgeColors(t: Theme, tone: BadgeTone, variant: BadgeVariant): BadgeColors {
  const c = t.colors;
  if (tone === 'neutral') {
    if (variant === 'solid') return { background: c.surfaceInverse, text: c.textInverse };
    if (variant === 'outline') return { text: c.text, border: c.borderControl };
    return { background: c.surfaceRaised, text: c.text };
  }
  if (tone === 'gold') {
    if (variant === 'solid') return { background: c.gold, text: c.onGold };
    if (variant === 'outline') return { text: c.highlightText, border: c.highlightText };
    return { background: c.goldSoft, text: c.highlightText };
  }
  if (tone in STATUS) {
    const [ink, tint] = STATUS[tone as keyof typeof STATUS];
    if (variant === 'solid') return { background: c[ink], text: c.onStatus };
    if (variant === 'outline') return { text: c[ink], border: c[ink] };
    return { background: c[tint], text: c[ink] };
  }
  const cat = t.category[tone as CategoryKey];
  if (variant === 'solid') return { background: cat.color, text: cat.on };
  if (variant === 'outline') return { text: c.text, border: cat.color };
  return { background: cat.soft, text: c.text };
}

/**
 * A short label in a pill: a category, "Featured", "Group trip", a count.
 * It keeps to its own width (alignSelf flex-start); in a row with taller
 * neighbours pass style={{ alignSelf: 'center' }}.
 */
export function Badge({ label, tone = 'neutral', variant = 'soft', icon, dot, size = 'md', testID, style }: BadgeProps) {
  const t = useTheme();
  const colors = badgeColors(t, tone, variant);
  const small = size === 'sm';
  return (
    <View
      testID={testID}
      style={[
        {
          alignSelf: 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          gap: t.space[1],
          paddingHorizontal: small ? t.space[2] : t.space[3],
          paddingVertical: small ? 2 : 3,
          borderRadius: t.radius.chip,
          // Every variant has the 1-point edge (the fill's own colour when there is no outline), so all are the same height.
          borderWidth: 1,
          borderColor: colors.border ?? colors.background ?? 'transparent',
          backgroundColor: colors.background,
        },
        style,
      ]}
    >
      {dot ? <View testID={testID ? `${testID}-dot` : undefined} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.text }} /> : null}
      {icon ? <Icon name={icon} size={small ? 12 : 14} color={colors.text} strokeWidth={t.layout.icon.strokeActive} /> : null}
      <Text variant={small ? 'micro' : 'caption'} weight="semibold" numberOfLines={1} style={{ color: colors.text }}>
        {label}
      </Text>
    </View>
  );
}
