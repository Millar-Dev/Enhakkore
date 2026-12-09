import * as Linking from 'expo-linking';
import { useTranslation } from 'react-i18next';
import { WEBSITE_URL } from '@/core/config/env';
import { View } from 'react-native';
import { Button, Card, Screen, Text } from '@/ui';
import { AccountButton, BackButton } from '@/ui/AccountButton';

/**
 * Honest stand-in for a section that is not native yet: says so and opens the
 * same section on the website. No made-up content.
 */
export function SectionPlaceholder({ section, path, back = false }: { section: string; path: string; back?: boolean }) {
  const { t } = useTranslation();
  return (
    <Screen edges={back ? ['top', 'bottom'] : ['top']}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        {back ? <BackButton /> : null}
        <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>
          {section}
        </Text>
        {back ? null : <AccountButton />}
      </View>
      <Card>
        <Text variant="heading">{t('placeholder.title', { section })}</Text>
        <Text tone="muted">{t('placeholder.body')}</Text>
        <Button label={t('common.openWebsite')} variant="secondary" onPress={() => void Linking.openURL(`${WEBSITE_URL}${path}`)} />
      </Card>
    </Screen>
  );
}
