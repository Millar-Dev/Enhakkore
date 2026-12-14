import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useOnline } from '@/core/net/useOnline';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';
import { useTheme, type Theme } from './theme';

export type BannerTone = 'info' | 'success' | 'warning' | 'danger';

export interface BannerProps {
  message: string;
  /** Default 'info'. Each tone is its colour on a soft tint of it. */
  tone?: BannerTone;
  /** Default: the tone's own icon. null shows none. */
  icon?: IconName | null;
  /**
   * 'inline' (default): a rounded box among other content (a form's error, a saved note).
   * 'strip': edge to edge with square corners, for the top of a screen (offline, maintenance).
   */
  variant?: 'inline' | 'strip';
  testID?: string;
}

const TONE_ICON: Record<BannerTone, IconName> = {
  info: 'info',
  success: 'circle-check',
  warning: 'triangle-alert',
  danger: 'circle-alert',
};

/** The tint behind a tone and the colour of its words and icon (each pair reads at 4.5:1 or more). */
export function bannerColors(t: Theme, tone: BannerTone): { background: string; text: string } {
  const c = t.colors;
  if (tone === 'success') return { background: c.successSurface, text: c.success };
  if (tone === 'warning') return { background: c.warningSurface, text: c.warning };
  if (tone === 'danger') return { background: c.dangerSurface, text: c.danger };
  return { background: c.infoSurface, text: c.info };
}

/** A short notice: an icon and one message in a status colour on its soft tint. Read out as an alert. */
export function Banner({ message, tone = 'info', icon, variant = 'inline', testID }: BannerProps) {
  const t = useTheme();
  const { background, text } = bannerColors(t, tone);
  const glyph = icon === null ? null : (icon ?? TONE_ICON[tone]);
  const strip = variant === 'strip';
  const iconSize = t.layout.icon.sm;
  return (
    <View
      accessibilityRole="alert"
      testID={testID}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: t.space[2],
        backgroundColor: background,
        borderRadius: strip ? 0 : t.radius.small,
        paddingVertical: strip ? t.space[2] : t.space[3],
        paddingHorizontal: strip ? t.layout.gutter : t.space[4],
      }}
    >
      {glyph ? (
        // Centred on the first line of the message.
        <Icon name={glyph} size={iconSize} color={text} style={{ marginTop: (t.type.caption.lineHeight - iconSize) / 2 }} />
      ) : null}
      <Text variant="caption" weight="medium" style={{ color: text, flex: 1 }}>
        {message}
      </Text>
    </View>
  );
}

/** "You're offline. Showing what was saved on this phone." across the top of a screen, only while offline. */
export function OfflineBanner() {
  const online = useOnline();
  const { t } = useTranslation();
  return online ? null : <Banner message={t('common.offline')} icon="wifi-off" variant="strip" testID="offline-banner" />;
}
