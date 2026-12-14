import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import { PressableScale } from './PressableScale';
import { useTheme } from './theme';

/** My Account, top right on every main screen, as on the website: a 40-point midnight circle with a hairline ring. */
export function AccountButton() {
  const { t } = useTranslation();
  const router = useRouter();
  return <IconButton icon="user" label={t('tabs.me')} variant="filled" onPress={() => router.push('/me')} testID="account-button" />;
}

/** The plain back button's box: the chevron sits 8 points into the screen's padding, so it lines up with the content. */
const BACK_BOX = 40;

/**
 * Back to the previous screen, or to Explore when opened from a link.
 * 'plain' (default): an ivory chevron for a screen's top bar. 'overlay': a dark
 * scrim circle with the chevron, for the top of a photo.
 */
export function BackButton({ onPress, variant = 'plain' }: { onPress?: () => void; variant?: 'plain' | 'overlay' } = {}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const goBack = onPress ?? (() => (router.canGoBack() ? router.back() : router.replace('/')));
  if (variant === 'overlay') {
    return <IconButton icon="chevron-left" label={t('common.back')} variant="overlay" onPress={goBack} testID="back-button" />;
  }
  return (
    <PressableScale
      onPress={goBack}
      accessibilityLabel={t('common.back')}
      testID="back-button"
      hitSlop={8}
      // Small round targets need a deeper press than cards to be seen.
      scaleTo={theme.motion.scale.tab}
      containerStyle={{ width: BACK_BOX, height: BACK_BOX, marginLeft: -theme.space[2] }}
      style={{ width: BACK_BOX, height: BACK_BOX, borderRadius: BACK_BOX / 2, alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name="chevron-left" size={theme.layout.icon.lg} color={theme.colors.text} />
    </PressableScale>
  );
}
