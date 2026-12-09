import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, View } from 'react-native';
import { APP_VERSION, WEBSITE_URL } from '@/core/config/env';
import { LANGUAGES } from '@/core/i18n';
import { useSession } from '@/core/session/SessionProvider';
import { setLanguage } from '@/core/settings/language';
import { Button, Card, Screen, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';

export default function MeScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const { status, user, signOut } = useSession();
  const router = useRouter();

  const confirmSignOut = () =>
    Alert.alert(t('me.signOut'), t('me.signOutConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('me.signOut'), style: 'destructive', onPress: () => void signOut() },
    ]);

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[2] }}>
        <BackButton />
        <Text variant="title" accessibilityRole="header">
          {t('me.title')}
        </Text>
      </View>
      <Card>
        <Text variant="label" tone="muted">
          {t('me.account')}
        </Text>
        <Text variant="heading">{user?.name}</Text>
        {user?.username ? <Text tone="muted">@{user.username}</Text> : null}
      </Card>
      <Card>
        <Text variant="label" tone="muted">
          {t('me.language')}
        </Text>
        <View style={{ flexDirection: 'row', gap: theme.space[2], flexWrap: 'wrap' }}>
          {LANGUAGES.map((lang) => {
            const on = i18n.language === lang.code;
            return (
              <Pressable
                key={lang.code}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => void setLanguage(lang.code, status === 'signedIn')}
                style={{
                  minHeight: theme.touchTarget,
                  paddingHorizontal: theme.space[4],
                  borderRadius: theme.radius.pill,
                  borderWidth: 1,
                  justifyContent: 'center',
                  borderColor: on ? theme.colors.primary : theme.colors.borderStrong,
                  backgroundColor: on ? theme.colors.primary : theme.colors.surface,
                }}
              >
                <Text variant="label" tone={on ? 'onPrimary' : 'default'}>
                  {lang.nativeName}
                  {lang.status === 'review' ? ` · ${t('me.languageBeta')}` : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text variant="caption" tone="faint">
          {t('me.languageNote')}
        </Text>
        <Text variant="caption" tone="faint">
          {t('me.appearance')}
        </Text>
      </Card>
      <Button label={t('tabs.nearby')} variant="secondary" onPress={() => router.push('/nearby')} />
      <Button label={t('me.website')} variant="secondary" onPress={() => void Linking.openURL(WEBSITE_URL)} />
      <Button label={t('me.signOut')} variant="danger" onPress={confirmSignOut} />
      <Text variant="caption" tone="faint" center>
        {t('me.privacy')}
      </Text>
      <Text variant="caption" tone="faint" center>
        {t('me.version', { version: APP_VERSION })}
      </Text>
    </Screen>
  );
}
