import type { PrivacySwitches } from '@enhakkore/api-client';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';
import { api } from '@/core/api';
import { APP_BUILD, APP_VERSION } from '@/core/config/env';
import { errorMessage } from '@/core/errors';
import { Button, Card, Screen, Switch, Text, useTheme, useToast } from '@/ui';
import { StepUpCancelled } from '@enhakkore/shared';
import { AppearanceCard } from './AppearanceCard';
import { deviceKind, versionLabel } from './data';
import { useStepUp } from './StepUpSheet';

/**
 * Settings, as on the website's Settings page: privacy switches, blocked
 * members, signed-in devices and changing the password (its own screen).
 * Language, notifications and Nearby have their own places in My Account.
 */
export function SettingsScreen() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const client = useQueryClient();
  const toast = useToast();
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const privacy = useQuery({ queryKey: ['settings', 'privacy'], queryFn: api.settings.privacy });
  const blocked = useQuery({ queryKey: ['settings', 'blocked'], queryFn: api.settings.blocked });
  const devices = useQuery({ queryKey: ['settings', 'devices'], queryFn: api.settings.devices });

  const toggle = useMutation({
    mutationFn: (patch: Partial<PrivacySwitches>) => api.settings.setPrivacy(patch),
    onMutate: async (patch) => {
      const before = client.getQueryData<PrivacySwitches>(['settings', 'privacy']);
      if (before) client.setQueryData(['settings', 'privacy'], { ...before, ...patch });
      return { before };
    },
    onError: (error, _patch, ctx) => {
      if (ctx?.before) client.setQueryData(['settings', 'privacy'], ctx.before);
      Alert.alert(tr('settings.title'), errorMessage(error));
    },
  });

  const run = async (action: () => Promise<unknown>, refresh: string, done?: string) => {
    try {
      await action();
      void client.invalidateQueries({ queryKey: ['settings', refresh] });
      if (done) toast.show({ message: done, tone: 'success', testID: 'settings-toast' });
    } catch (error) {
      // Closing the "confirm it's you" sheet is not an error.
      if (!(error instanceof StepUpCancelled)) Alert.alert(tr('settings.title'), errorMessage(error));
    }
  };
  // Signing other devices out needs a recent sign-in: the sheet asks for the password when the server says so.
  const { withStepUp, sheet: stepUpSheet } = useStepUp();
  const signOut = (id: string) =>
    run(() => withStepUp((headers) => api.settings.signOutDevice(id, headers)), 'devices', tr(id === 'others' ? 'settings.signedOutOthers' : 'settings.signedOutOne'));

  const back = () => (router.canGoBack() ? router.back() : router.replace('/me'));
  const switchRow = (key: keyof PrivacySwitches) => (
    <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingVertical: t.space[2] }}>
      <View style={{ flex: 1 }}>
        <Text weight="semibold">{tr(`settings.${key}.label`)}</Text>
        <Text variant="caption" tone="muted">{tr(`settings.${key}.body`)}</Text>
      </View>
      <Switch
        value={!!privacy.data?.[key]}
        disabled={!privacy.data}
        onValueChange={(on) => toggle.mutate({ [key]: on })}
        accessibilityLabel={tr(`settings.${key}.label`)}
        testID={`switch-${key}`}
      />
    </View>
  );
  const others = (devices.data?.items ?? []).filter((d) => !d.current);

  return (
    <Screen>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
        <Pressable onPress={back} accessibilityRole="button" accessibilityLabel={tr('common.back')} hitSlop={10}>
          <Ionicons name="chevron-back" size={26} color={t.colors.text} />
        </Pressable>
        <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>{tr('settings.title')}</Text>
      </View>

      <AppearanceCard />

      <Card>
        <Text variant="heading" weight="bold">{tr('settings.privacy')}</Text>
        {privacy.isPending ? <ActivityIndicator color={t.colors.primary} /> : privacy.isError ? <Text tone="muted">{errorMessage(privacy.error)}</Text> : (['readReceipts', 'friendLocation'] as const).map(switchRow)}
        <Pressable onPress={() => router.push('/account/privacy' as never)} accessibilityRole="link" hitSlop={6}>
          <Text variant="caption" weight="semibold" style={{ color: t.colors.primary }}>{tr('settings.profilePrivacy')}</Text>
        </Pressable>
      </Card>

      <Card>
        <Text variant="heading" weight="bold">{tr('settings.blocked')}</Text>
        {blocked.isPending ? (
          <ActivityIndicator color={t.colors.primary} />
        ) : !blocked.data?.length ? (
          <Text tone="muted">{tr('settings.noBlocked')}</Text>
        ) : (
          blocked.data.map((b) => (
            <View key={b.userId} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
              <Text style={{ flex: 1 }}>{b.name}</Text>
              <Button label={tr('settings.unblock')} variant="ghost" full={false} onPress={() => void run(() => api.settings.unblock(b.userId), 'blocked')} />
            </View>
          ))
        )}
      </Card>

      <Card>
        <Text variant="heading" weight="bold">{tr('settings.devices')}</Text>
        {devices.isPending ? (
          <ActivityIndicator color={t.colors.primary} />
        ) : (
          (devices.data?.items ?? []).map((d) => (
            <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingVertical: 4 }}>
              <View style={{ flex: 1 }}>
                <Text weight="semibold">{`${tr(`settings.device.${deviceKind(d.userAgent)}`)}${d.current ? ` · ${tr('settings.thisDevice')}` : ''}`}</Text>
                <Text variant="caption" tone="muted">{tr('settings.lastActive', { when: new Date(d.lastSeenAt).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) })}</Text>
              </View>
              {!d.current ? <Button label={tr('settings.signOutDevice')} variant="dangerOutline" full={false} onPress={() => void signOut(d.id)} /> : null}
            </View>
          ))
        )}
        {others.length > 1 ? <Button label={tr('settings.signOutOthers')} variant="danger" onPress={() => void signOut('others')} testID="settings-sign-out-others" /> : null}
      </Card>

      <Card>
        <Text variant="heading" weight="bold">{tr('settings.security')}</Text>
        <Text tone="muted">{tr('settings.passwordBody')}</Text>
        <Button label={tr('settings.changePassword')} variant="secondary" onPress={() => router.push('/account/password' as never)} testID="settings-change-password" />
      </Card>

      <Button label={tr('settings.policies')} variant="ghost" onPress={() => router.push('/legal')} />
      <Text variant="caption" tone="muted" style={{ textAlign: 'center' }} testID="settings-version">
        {versionLabel(tr, APP_VERSION, APP_BUILD)}
      </Text>
      {stepUpSheet}
    </Screen>
  );
}
