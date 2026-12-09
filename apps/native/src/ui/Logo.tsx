import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';

const EMBLEM = require('../../assets/brand/emblem.png');

/** The official Enhakkore emblem (generated from the website's brand file). */
export function Logo({ width = 160 }: { width?: number }) {
  const { t } = useTranslation();
  return (
    <Image
      source={EMBLEM}
      accessibilityLabel={t('common.appName')}
      contentFit="contain"
      style={{ width, height: Math.round((width * 307) / 440), alignSelf: 'center', borderRadius: 16 }}
    />
  );
}
