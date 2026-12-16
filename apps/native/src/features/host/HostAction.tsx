import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { IconButton } from '@/ui';

/**
 * Create & Host on Explore: a gold plus (40 points, 48 to the finger) at the end
 * of the Activities and Events view row. The same feature as the banner it
 * replaces: it opens /host, says "Create & Host" to screen readers with a hint of
 * what can be hosted, and taps back as it opens.
 */
export function HostAction({ kind }: { kind: 'activity' | 'event' }) {
  const { t: tr } = useTranslation();
  return (
    <IconButton
      icon="plus"
      variant="gold"
      label={tr('host.banner.title')}
      accessibilityHint={tr(`host.banner.${kind}`)}
      haptic="selection"
      onPress={() => router.push('/host' as never)}
      testID="explore-host"
    />
  );
}
