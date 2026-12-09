import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useOnline } from '@/core/net/useOnline';
import { Text } from './Text';
import { useTheme } from './theme';

export function Banner({ message, tone = 'info' }: { message: string; tone?: 'info' | 'warning' | 'danger' }) {
  const t = useTheme();
  const bg = tone === 'danger' ? t.colors.dangerSurface : tone === 'warning' ? t.colors.accent : t.colors.surfaceInverse;
  const fg = tone === 'danger' ? t.colors.danger : tone === 'warning' ? t.colors.onAccent : t.colors.textInverse;
  return (
    <View accessibilityRole="alert" style={{ backgroundColor: bg, paddingVertical: t.space[2], paddingHorizontal: t.space[4] }}>
      <Text variant="caption" weight="medium" style={{ color: fg }}>
        {message}
      </Text>
    </View>
  );
}

export function OfflineBanner() {
  const online = useOnline();
  const { t } = useTranslation();
  return online ? null : <Banner message={t('common.offline')} />;
}
