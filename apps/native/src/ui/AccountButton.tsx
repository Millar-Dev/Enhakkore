import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable } from 'react-native';
import { useTheme } from './theme';

/** My Account, top right on every main screen, as on the website. */
export function AccountButton() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.push('/me')}
      accessibilityRole="button"
      accessibilityLabel={t('tabs.me')}
      testID="account-button"
      hitSlop={8}
      style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface, opacity: pressed ? 0.7 : 1 })}
    >
      <Ionicons name="person-outline" size={20} color={theme.colors.text} />
    </Pressable>
  );
}

/** Back to the previous screen, or to Explore when opened from a link. */
export function BackButton({ onPress }: { onPress?: () => void } = {}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  return (
    <Pressable
      onPress={onPress ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))}
      accessibilityRole="button"
      accessibilityLabel={t('common.back')}
      testID="back-button"
      hitSlop={8}
      style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center', marginLeft: -8 }}
    >
      <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
    </Pressable>
  );
}
