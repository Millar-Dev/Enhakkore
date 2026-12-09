import { useTranslation } from 'react-i18next';
import { Logo, Screen, Text } from '@/ui';

export function UpdateRequired() {
  const { t } = useTranslation();
  return (
    <Screen scroll={false}>
      <Logo width={140} />
      <Text variant="title" center accessibilityRole="header">
        {t('update.title')}
      </Text>
      <Text tone="muted" center>
        {t('update.body')}
      </Text>
    </Screen>
  );
}
