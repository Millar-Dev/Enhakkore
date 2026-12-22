import Ionicons from '@expo/vector-icons/Ionicons';
import type { NotificationItem, NotificationTab } from '@enhakkore/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, FlatList, Linking, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { openLink } from '@/core/links';
import { notificationTarget } from './records';
import { disablePushHere, enablePush, hasPushToken, pushPermission, pushSupported, type PushResult } from '@/core/push';
import { useSession } from '@/core/session/SessionProvider';
import { inboxTime } from '@/features/chats/format';
import { Banner, Button, OfflineBanner, Switch, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { NOTIFICATION_TABS, channelsOf, countFor, iconFor, notificationsKey, useNotifications, useUnreadCounts } from './data';
import { usePullRefresh } from '@/ui/usePullRefresh';

/**
 * Notifications, as on the website's /account/notifications: tabs, mark read,
 * archive, delete, and the push/email switches. Tap opens what it is about;
 * press and hold for the other actions.
 */
export function NotificationsScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const qc = useQueryClient();
  const [tab, setTab] = useState<NotificationTab>('all');
  const list = useNotifications(tab);
  const pull = usePullRefresh(list.refetch);
  const counts = useUnreadCounts();
  const [problem, setProblem] = useState<string | null>(null);
  const items = useMemo(() => list.data?.pages.flatMap((page) => page?.items ?? []) ?? [], [list.data]);

  const run = async (work: () => Promise<unknown>) => {
    setProblem(null);
    try {
      await work();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      await qc.invalidateQueries({ queryKey: notificationsKey() });
    }
  };

  const openItem = (item: NotificationItem) => {
    if (!item.read) void run(() => api.me.markRead([item.id]));
    const target = notificationTarget(item.link);
    if (target?.kind === 'app') router.push(target.route as never);
    else if (target?.kind === 'external') void openLink(target.url, router);
  };

  const actions = (item: NotificationItem) =>
    Alert.alert(item.title, undefined, [
      { text: item.read ? t('notifications.markUnread') : t('notifications.markRead'), onPress: () => void run(() => api.me.markRead([item.id], !item.read)) },
      { text: item.archived ? t('notifications.unarchive') : t('notifications.archive'), onPress: () => void run(() => api.me.archiveNotifications([item.id], !item.archived)) },
      {
        text: t('notifications.delete'),
        style: 'destructive',
        onPress: () => void run(() => api.me.deleteNotifications([item.id])),
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);

  const header = (
    <View style={{ gap: theme.space[3], paddingBottom: theme.space[3] }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: theme.space[2] }}>
        {NOTIFICATION_TABS.map((key) => {
          const on = key === tab;
          const n = countFor(key, counts.data);
          return (
            <Pressable
              key={key}
              onPress={() => setTab(key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              style={{
                minHeight: 36,
                paddingHorizontal: theme.space[3],
                borderRadius: theme.radius.pill,
                borderWidth: 1,
                justifyContent: 'center',
                borderColor: on ? theme.colors.primary : theme.colors.borderStrong,
                backgroundColor: on ? theme.colors.primary : theme.colors.surface,
              }}
            >
              <Text variant="label" tone={on ? 'onPrimary' : 'default'}>
                {t(`notifications.tabs.${key}`)}
                {n ? ` · ${n > 99 ? '99+' : n}` : ''}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {problem ? <Banner message={problem} tone="danger" /> : null}
    </View>
  );

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[2], paddingHorizontal: theme.space[5], paddingTop: theme.space[2], paddingBottom: theme.space[3] }}>
        <BackButton />
        <Text variant="title" accessibilityRole="header" style={{ flex: 1 }} numberOfLines={1}>
          {t('notifications.title')}
        </Text>
        {counts.data?.unread ? (
          <Pressable onPress={() => void run(() => api.me.markRead(undefined))} accessibilityRole="button" hitSlop={8}>
            <Text variant="label" style={{ textDecorationLine: 'underline' }}>
              {t('notifications.markAllRead')}
            </Text>
          </Pressable>
        ) : null}
      </View>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ paddingHorizontal: theme.space[5], paddingBottom: theme.space[6], flexGrow: 1 }}
        ListHeaderComponent={header}
        refreshControl={<RefreshControl {...pull} />}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
        }}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => openItem(item)}
            onLongPress={() => actions(item)}
            accessibilityRole="button"
            accessibilityHint={t('notifications.holdHint')}
            accessibilityState={{ selected: !item.read }}
            style={({ pressed }) => ({
              flexDirection: 'row',
              gap: theme.space[3],
              paddingVertical: theme.space[3],
              borderBottomWidth: 1,
              borderBottomColor: theme.colors.border,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Ionicons name={iconFor(item)} size={22} color={theme.colors.text} style={{ marginTop: 2 }} />
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[2] }}>
                <Text variant="label" style={{ flex: 1, fontWeight: item.read ? '400' : '700' }} numberOfLines={2}>
                  {item.title}
                </Text>
                <Text variant="caption" tone="faint">
                  {inboxTime(item.createdAt, i18n.language)}
                </Text>
              </View>
              {item.body ? (
                <Text variant="caption" tone="muted" numberOfLines={3}>
                  {item.body}
                </Text>
              ) : null}
            </View>
            {!item.read ? <View accessibilityLabel={t('notifications.unread')} style={{ width: 8, height: 8, borderRadius: 4, marginTop: 8, backgroundColor: theme.colors.primary }} /> : null}
            <Pressable onPress={() => actions(item)} accessibilityRole="button" accessibilityLabel={t('notifications.more')} hitSlop={10}>
              <Ionicons name="ellipsis-vertical" size={18} color={theme.colors.textMuted} />
            </Pressable>
          </Pressable>
        )}
        ListEmptyComponent={
          list.isPending ? (
            <ActivityIndicator style={{ marginTop: theme.space[6] }} />
          ) : list.isError ? (
            <View style={{ gap: theme.space[3], marginTop: theme.space[4] }}>
              <Banner message={errorMessage(list.error)} tone="danger" />
              <Button label={t('common.retry')} variant="secondary" onPress={() => void list.refetch()} />
            </View>
          ) : (
            <Text tone="muted" center style={{ marginTop: theme.space[6] }}>
              {t(tab === 'archived' ? 'notifications.emptyArchived' : 'notifications.empty')}
            </Text>
          )
        }
        ListFooterComponent={
          <View style={{ gap: theme.space[3], paddingTop: theme.space[4] }}>
            {list.isFetchingNextPage ? <ActivityIndicator /> : null}
            {tab === 'archived' && items.length ? (
              <Button
                label={t('notifications.deleteArchived')}
                variant="secondary"
                onPress={() =>
                  Alert.alert(t('notifications.deleteArchived'), t('notifications.deleteArchivedConfirm'), [
                    { text: t('common.cancel'), style: 'cancel' },
                    { text: t('notifications.delete'), style: 'destructive', onPress: () => void run(() => api.me.deleteNotifications(items.map((i) => i.id))) },
                  ])
                }
              />
            ) : null}
            <Channels />
          </View>
        }
      />
    </SafeAreaView>
  );
}

/** Push and email switches. Saved to the account, so the website shows the same choice. */
function Channels() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { user, refresh } = useSession();
  const saved = channelsOf(user);
  const [pending, setPending] = useState<Partial<Record<'push' | 'email', boolean>>>({});
  const [problem, setProblem] = useState<string | null>(null);

  const change = async (key: 'push' | 'email', value: boolean) => {
    setProblem(null);
    setPending((p) => ({ ...p, [key]: value }));
    try {
      await api.me.setChannels({ [key]: value });
      await refresh();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setPending((p) => {
        const next = { ...p };
        delete next[key];
        return next;
      });
    }
  };

  return (
    <View style={{ gap: theme.space[2], borderRadius: theme.radius.card, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface, padding: theme.space[4] }}>
      <Text variant="label" accessibilityRole="header">
        {t('notifications.settings')}
      </Text>
      {(['push', 'email'] as const).map((key) => (
        <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[3], minHeight: theme.touchTarget }}>
          <View style={{ flex: 1 }}>
            <Text>{t(`notifications.channel.${key}`)}</Text>
            <Text variant="caption" tone="muted">
              {t(`notifications.channel.${key}Note`)}
            </Text>
          </View>
          <Switch
            value={pending[key] ?? saved[key]}
            onValueChange={(value) => void change(key, value)}
            disabled={pending[key] !== undefined}
            accessibilityLabel={t(`notifications.channel.${key}`)}
          />
        </View>
      ))}
      {pushSupported ? <ThisPhone accountPushOn={pending.push ?? saved.push} /> : null}
      {problem ? <Banner message={problem} tone="danger" /> : null}
      <Text variant="caption" tone="faint">
        {t('notifications.essential')}
      </Text>
    </View>
  );
}

/** Notifications on this phone: asks the phone's permission and registers it with the account. */
function ThisPhone({ accountPushOn }: { accountPushOn: boolean }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PushResult | null>(null);

  useEffect(() => {
    void pushPermission().then((p) => setOn(p === 'granted' && hasPushToken())).catch(() => undefined);
  }, []);

  const change = async (value: boolean) => {
    setBusy(true);
    setResult(null);
    if (value) {
      const r = await enablePush().catch(() => 'unavailable' as const);
      setResult(r);
      setOn(r === 'enabled');
    } else {
      await disablePushHere();
      setOn(false);
    }
    setBusy(false);
  };

  return (
    <View style={{ gap: theme.space[2] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[3], minHeight: theme.touchTarget }}>
        <View style={{ flex: 1 }}>
          <Text>{t('push.thisPhone')}</Text>
          <Text variant="caption" tone="muted">
            {accountPushOn ? t('push.thisPhoneNote') : t('push.accountOff')}
          </Text>
        </View>
        <Switch value={on} disabled={busy} onValueChange={(v) => void change(v)} accessibilityLabel={t('push.thisPhone')} />
      </View>
      {result && result !== 'enabled' ? <Banner message={t(`push.result.${result}`)} tone="warning" /> : null}
      {result === 'denied' ? <Button label={t('nearby.openSettings')} variant="secondary" onPress={() => void Linking.openSettings()} /> : null}
    </View>
  );
}
