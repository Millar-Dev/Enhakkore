import * as Linking from 'expo-linking';
import { useTranslation } from 'react-i18next';
import { WEBSITE_URL } from '@/core/config/env';
import { Button, Card, Screen, Text } from '@/ui';

/**
 * Honest stand-in for a section that is not native yet: says so and opens the
 * same section on the website. No made-up content.
 */
export function SectionPlaceholder({ section, path }: { section: string; path: string }) {
  const { t } = useTranslation();
  return (
    <Screen edges={['top']}>
      <Text variant="title" accessibilityRole="header">
        {section}
      </Text>
      <Card>
        <Text variant="heading">{t('placeholder.title', { section })}</Text>
        <Text tone="muted">{t('placeholder.body')}</Text>
        <Button label={t('common.openWebsite')} variant="secondary" onPress={() => void Linking.openURL(`${WEBSITE_URL}${path}`)} />
      </Card>
    </Screen>
  );
}
