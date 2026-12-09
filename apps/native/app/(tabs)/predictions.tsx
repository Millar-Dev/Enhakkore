import { useTranslation } from 'react-i18next';
import { SectionPlaceholder } from '@/features/sections/SectionPlaceholder';

export default function Screen() {
  const { t } = useTranslation();
  return <SectionPlaceholder section={t('tabs.predictions')} path="/experiences/predictions" />;
}
