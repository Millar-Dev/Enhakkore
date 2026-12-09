import { useRouter, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, View } from 'react-native';
import { APP_VERSION, WEBSITE_URL } from '@/core/config/env';
import { LANGUAGES } from '@/core/i18n';
import { useSession } from '@/core/session/SessionProvider';
import { setLanguage } from '@/core/settings/language';
import { Avatar } from '@/features/chats/Avatar';
import { Button, Card, Screen, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { menuFor, useUnreadCounts, type MenuItem } from './data';
import { MenuRow } from './MenuRow';

/**
 * My Account: the website's Account Centre, in the same groups. Notifications,
 * Nearby, Edit profile and Delete account are phone screens; the rest open the
 * website in the in-app browser until their phone screens are built.
 */
export function AccountScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const { status, user, signOut } = useSession();
  const router = useRouter();
  const counts = useUnreadCounts();

  const open = (item: MenuItem) => {
    if (item.app) router.push(item.app as Href);
    else if (item.web) void WebBrowser.openBrowserAsync(`${WEBSITE_URL}${item.web}`);
  };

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
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[3] }}>
          <Avatar name={user?.name ?? ''} uri={user?.avatarUrl ?? null} size={56} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="heading" numberOfLines={1}>
              {user?.name}
            </Text>
            {user?.username ? (
              <Text tone="muted">@{user.username}</Text>
            ) : (
              <Pressable onPress={() => router.push('/account/profile')} accessibilityRole="link">
                <Text variant="label" style={{ textDecorationLine: 'underline' }}>
                  {t('me.chooseUsername')}
                </Text>
              </Pressable>
            )}
            {user?.headline ? (
              <Text variant="caption" tone="muted" numberOfLines={2}>
                {user.headline}
              </Text>
            ) : null}
          </View>
        </View>
      </Card>

      {menuFor(user).map((group) => (
        <View key={group.key} style={{ gap: theme.space[2] }}>
          <Text variant="label" tone="muted" accessibilityRole="header">
            {t(`me.groups.${group.key}`)}
          </Text>
          <View style={{ borderRadius: theme.radius.card, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface, overflow: 'hidden' }}>
            {group.items.map((item, i) => (
              <MenuRow
                key={item.key}
                icon={item.icon}
                label={t(`me.items.${item.key}.label`)}
                body={t(`me.items.${item.key}.body`)}
                count={item.key === 'notifications' ? counts.data?.unread : undefined}
                external={!item.app}
                danger={item.danger}
                last={i === group.items.length - 1}
                onPress={() => open(item)}
              />
            ))}
          </View>
        </View>
      ))}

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
