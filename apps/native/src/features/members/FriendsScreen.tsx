import type { SocialPerson } from '@enhakkore/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { Avatar } from '@/features/chats/Avatar';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { absolute } from '../impact/data';
import { FRIENDS_TABS, type FriendsTab, memberPath, personLine } from './data';

/**
 * Friends & followers, from the same lists the website uses (/social/friends
 * and /social/follows): friends, requests in and out, who you follow and who
 * follows you. Tapping a person opens their profile.
 */
export function FriendsScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const [tab, setTab] = useState<FriendsTab>('friends');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const friends = useQuery({ queryKey: ['social', 'friends'], queryFn: () => api.members.friends() });
  const follows = useQuery({ queryKey: ['social', 'follows'], queryFn: () => api.members.follows() });
  const pull = usePullRefresh(async () => {
    await Promise.all([friends.refetch(), follows.refetch()]);
  });

  const run = async (key: string, work: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setNote(null);
    try {
      await work();
      if (done) setNote(done);
      await qc.invalidateQueries({ queryKey: ['social'] });
      await qc.invalidateQueries({ queryKey: ['member', 'rel'] });
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };
  const message = async (key: string, userId: string) => {
    setBusy(key);
    try {
      const r = await api.members.message(userId);
      router.push(`/chats/direct/${r.id}`);
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const requests = friends.data?.incoming.length ?? 0;
  const counts: Record<FriendsTab, number | null> = {
    friends: friends.data?.friends.length ?? null,
    requests: friends.data ? friends.data.incoming.length + friends.data.outgoing.length : null,
    following: follows.data?.following.length ?? null,
    followers: follows.data?.followers.length ?? null,
  };
  const loading = tab === 'friends' || tab === 'requests' ? friends : follows;

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="friends-screen">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <Text variant="title" accessibilityRole="header">{tr('friends.title')}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: t.space[3] }} style={{ flexGrow: 0, borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
        {FRIENDS_TABS.map((key) => {
          const on = key === tab;
          const n = counts[key];
          return (
            <Pressable key={key} onPress={() => setTab(key)} accessibilityRole="tab" accessibilityState={{ selected: on }} testID={`friends-tab-${key}`} style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: t.space[3], borderBottomWidth: 2, borderBottomColor: on ? t.colors.primary : 'transparent' }}>
              <Text weight={on ? 'bold' : 'regular'} tone={on ? 'default' : 'muted'}>{tr(`friends.tab.${key}`)}</Text>
              {key === 'requests' && requests > 0 ? (
                <View style={{ minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: t.colors.primary, alignItems: 'center', justifyContent: 'center' }}>
                  <Text variant="caption" weight="bold" style={{ color: t.colors.onPrimary }}>{requests}</Text>
                </View>
              ) : n !== null && key !== 'requests' ? (
                <Text variant="caption" tone="faint">{n}</Text>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
      <ScrollView refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />} contentContainerStyle={{ padding: t.space[4], gap: t.space[2], paddingBottom: t.space[8] }}>
        {note ? <Text weight="semibold" style={{ color: t.colors.primary }} accessibilityLiveRegion="polite">{note}</Text> : null}
        {loading.isError ? (
          <Card>
            <Text>{errorMessage(loading.error)}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void loading.refetch()} />
          </Card>
        ) : !loading.data ? (
          <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        ) : tab === 'friends' ? (
          friends.data!.friends.length ? (
            friends.data!.friends.map((f) => (
              <Person key={f.id} p={f.member} extra={f.distance ? tr('friends.distance', { band: f.distance }) : null}>
                <Button label={tr('member.message')} variant="secondary" full={false} loading={busy === f.id} onPress={() => void message(f.id, f.member.id)} />
              </Person>
            ))
          ) : (
            <Empty text={tr('friends.emptyFriends')} />
          )
        ) : tab === 'requests' ? (
          friends.data!.incoming.length + friends.data!.outgoing.length ? (
            <>
              {friends.data!.incoming.length ? <Text weight="bold" accessibilityRole="header">{tr('friends.incoming')}</Text> : null}
              {friends.data!.incoming.map((f) => (
                <Person key={f.id} p={f.member}>
                  <View style={{ flexDirection: 'row', gap: t.space[2] }}>
                    <Button label={tr('friends.accept')} full={false} disabled={!!busy} loading={busy === f.id} onPress={() => void run(f.id, () => api.members.acceptFriend(f.id), tr('member.nowFriends'))} testID="friends-accept" />
                    <Button label={tr('friends.decline')} variant="ghost" full={false} disabled={!!busy} onPress={() => void run(f.id, () => api.members.declineFriend(f.id))} />
                  </View>
                </Person>
              ))}
              {friends.data!.outgoing.length ? <Text weight="bold" accessibilityRole="header" style={{ marginTop: t.space[3] }}>{tr('friends.outgoing')}</Text> : null}
              {friends.data!.outgoing.map((f) => (
                <Person key={f.id} p={f.member}>
                  <Button label={tr('friends.cancel')} variant="ghost" full={false} disabled={!!busy} loading={busy === f.id} onPress={() => void run(f.id, () => api.members.removeFriend(f.id))} />
                </Person>
              ))}
            </>
          ) : (
            <Empty text={tr('friends.emptyRequests')} />
          )
        ) : tab === 'following' ? (
          follows.data!.following.length ? (
            follows.data!.following.map((p) => (
              <Person key={p.id} p={p} extra={p.mutual ? tr('friends.mutual') : null}>
                <Button label={tr('member.following')} variant="secondary" full={false} disabled={!!busy} loading={busy === p.id} onPress={() => void run(p.id, () => api.members.unfollow(p.id))} accessibilityHint={tr('friends.unfollowHint')} />
              </Person>
            ))
          ) : (
            <Empty text={tr('friends.emptyFollowing')} />
          )
        ) : follows.data!.followers.length ? (
          follows.data!.followers.map((p) => (
            <Person key={p.id} p={p} extra={p.mutual ? tr('friends.mutual') : null}>
              {p.mutual ? null : <Button label={tr('member.followBack')} full={false} disabled={!!busy} loading={busy === p.id} onPress={() => void run(p.id, () => api.members.follow(p.id))} />}
            </Person>
          ))
        ) : (
          <Empty text={tr('friends.emptyFollowers')} />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Person({ p, extra, children }: { p: SocialPerson; extra?: string | null; children?: ReactNode }) {
  const t = useTheme();
  const path = memberPath(p.username) ?? `/members/${encodeURIComponent(p.id)}`;
  const line = [personLine(p), extra].filter(Boolean).join(' · ');
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingVertical: t.space[1] }}>
      <Pressable onPress={() => router.push(path)} accessibilityRole="link" style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
        <Avatar name={p.username ?? p.name} uri={absolute(p.avatarUrl)} size={44} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text weight="semibold" numberOfLines={1}>{p.name}</Text>
          {line ? <Text variant="caption" tone="muted" numberOfLines={1}>{line}</Text> : null}
        </View>
      </Pressable>
      {children}
    </View>
  );
}

function Empty({ text }: { text: string }) {
  const t = useTheme();
  return (
    <Card style={{ marginTop: t.space[2] }}>
      <Text tone="muted">{text}</Text>
    </Card>
  );
}
