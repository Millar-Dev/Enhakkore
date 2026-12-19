import Ionicons from '@expo/vector-icons/Ionicons';
import type { JoinRequest, ManagedMember, RoleChange } from '@enhakkore/api-client';
import { ApiError } from '@enhakkore/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, Switch, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { Avatar } from '@/features/chats/Avatar';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { absolute } from '../impact/data';
import { memberPath } from '../members/data';
import { communityKey, roleChangesFor, sortMembers, useCommunity } from './data';
import { GroupLook } from './GroupLook';
import { heldForReview } from '@/features/moderation/HeldPostSheet';

/**
 * Managing a community or group from the phone, for its owner, admins and
 * moderators (and Enhakkore staff): join requests, members and their roles,
 * adding someone by username, announcements, the chat switch and (groups)
 * the cover photo and logo. The server
 * decides every change; the buttons shown follow the same rules.
 */
export function ManageCommunityScreen({ slug }: { slug: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const { user } = useSession();
  const community = useCommunity(slug);
  const v = community.data?.viewer ?? null;
  const c = community.data?.community;
  const allowed = !!v && (v.canManage || v.canModerate);
  const membersKey = [...communityKey(slug), 'manage', 'members'];
  const requestsKey = [...communityKey(slug), 'manage', 'requests'];
  const members = useQuery({ queryKey: membersKey, queryFn: () => api.communities.members(slug), enabled: allowed });
  const requests = useQuery({
    queryKey: requestsKey,
    queryFn: () => api.communities.requests(slug),
    enabled: allowed,
    // Not every manager can answer requests (the server decides); then the section is hidden.
    retry: false,
  });
  const pull = usePullRefresh(async () => {
    await Promise.all([community.refetch(), members.refetch(), requests.refetch()]);
  });
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [username, setUsername] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');

  const run = async (key: string, work: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setNote(null);
    try {
      await work();
      if (done) setNote(done);
      await qc.invalidateQueries({ queryKey: communityKey(slug) });
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const list = useMemo(() => sortMembers(members.data?.items ?? [], filter), [members.data, filter]);

  if (!community.data || !c) {
    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
        <View style={{ padding: t.space[3] }}><BackButton /></View>
        {community.isError ? <Card style={{ margin: t.space[4] }}><Text>{errorMessage(community.error)}</Text></Card> : <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} />}
      </SafeAreaView>
    );
  }

  const me = { role: v?.status === 'ACTIVE' || v?.isMember ? v?.role ?? null : null, isStaff: !!v?.isStaff, userId: user?.id ?? null };
  const requestsHidden = requests.error instanceof ApiError && requests.error.status === 403;

  const changeRole = (m: ManagedMember) => {
    const options = roleChangesFor(me, m);
    if (options.length === 0) return;
    Alert.alert(m.name, tr(`community.role.${m.role}`, { defaultValue: tr('manage.member') }), [
      ...options.map((role) => ({
        text: tr(`manage.to.${role}`),
        style: role === 'REMOVE' ? ('destructive' as const) : ('default' as const),
        onPress: () => (role === 'REMOVE' ? confirmRemove(m) : void setRole(m, role)),
      })),
      { text: tr('common.cancel'), style: 'cancel' as const },
    ]);
  };
  const setRole = (m: ManagedMember, role: RoleChange) =>
    run(`role:${m.userId}`, async () => {
      await api.communities.setRole(slug, m.userId, role);
      await members.refetch();
    }, role === 'REMOVE' ? tr('manage.removed', { name: m.name }) : tr('manage.roleChanged', { name: m.name, role: tr(`manage.roleName.${role}`) }));
  const confirmRemove = (m: ManagedMember) =>
    Alert.alert(tr('manage.removeTitle', { name: m.name }), tr('manage.removeBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('manage.to.REMOVE'), style: 'destructive', onPress: () => void setRole(m, 'REMOVE') },
    ]);

  const answer = (r: JoinRequest, accept: boolean) =>
    run(`req:${r.userId}`, async () => {
      await api.communities.answerRequest(slug, r.userId, accept);
      await Promise.all([requests.refetch(), members.refetch()]);
    }, accept ? tr('manage.accepted', { name: r.member.name }) : tr('manage.declined', { name: r.member.name }));

  const add = () => {
    const name = username.trim().replace(/^@/, '');
    if (name.length < 2) return;
    void run('add', async () => {
      const r = await api.communities.addMember(slug, name);
      setUsername('');
      await members.refetch();
      setNote(tr('manage.added', { name: r.name }));
    });
  };

  const announce = () => {
    if (title.trim().length < 3 || body.trim().length < 3) return setNote(tr('manage.announceTooShort'));
    void run('announce', async () => {
      const reply = await api.communities.announce(slug, { title: title.trim(), body: body.trim() });
      setTitle('');
      setBody('');
      // Held for a moderator: no chat copy and no notifications until it is approved.
      if (heldForReview(reply)) return;
      await qc.invalidateQueries({ queryKey: ['chats'] });
      setNote(tr('manage.announced'));
    });
  };

  const field = { borderWidth: 1, borderColor: t.colors.border, borderRadius: 12, padding: t.space[3], color: t.colors.text, backgroundColor: t.colors.surface } as const;

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="manage-community-screen">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <View style={{ flex: 1 }}>
          <Text variant="heading" accessibilityRole="header">{tr('manage.title')}</Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>{c.name}</Text>
        </View>
      </View>
      {!allowed ? (
        <Card style={{ margin: t.space[4] }}><Text>{tr('manage.notAllowed')}</Text></Card>
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: t.space[4], gap: t.space[4], paddingBottom: t.space[8] }} refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={t.colors.primary} />}>
          {note ? <Card><Text accessibilityLiveRegion="polite">{note}</Text></Card> : null}

          {!requestsHidden ? (
            <Section title={tr('manage.requests')} count={requests.data?.items.length}>
              {requests.isError ? (
                <Text tone="muted">{errorMessage(requests.error)}</Text>
              ) : !requests.data ? (
                <ActivityIndicator color={t.colors.primary} />
              ) : requests.data.items.length === 0 ? (
                <Text tone="muted">{tr('manage.noRequests')}</Text>
              ) : (
                requests.data.items.map((r) => (
                  <Card key={r.userId} style={{ gap: t.space[2] }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
                      <Avatar name={r.member.name} uri={absolute(r.member.avatarUrl)} size={40} />
                      <View style={{ flex: 1 }}>
                        <Text weight="semibold">{r.member.name}</Text>
                        {r.member.city ? <Text variant="caption" tone="muted">{r.member.city}</Text> : null}
                      </View>
                    </View>
                    {r.message ? <Text>“{r.message}”</Text> : null}
                    <View style={{ flexDirection: 'row', gap: t.space[2] }}>
                      <Button label={tr('manage.accept')} full={false} onPress={() => void answer(r, true)} loading={busy === `req:${r.userId}`} />
                      <Button label={tr('manage.decline')} variant="secondary" full={false} onPress={() => void answer(r, false)} disabled={busy === `req:${r.userId}`} />
                    </View>
                  </Card>
                ))
              )}
            </Section>
          ) : null}

          {v?.canManage ? (
            <Section title={tr('manage.announce')}>
              <TextInput value={title} onChangeText={setTitle} maxLength={140} placeholder={tr('manage.announceTitle')} placeholderTextColor={t.colors.textFaint} accessibilityLabel={tr('manage.announceTitle')} style={field} />
              <TextInput value={body} onChangeText={setBody} maxLength={4000} multiline placeholder={tr('manage.announceBody')} placeholderTextColor={t.colors.textFaint} accessibilityLabel={tr('manage.announceBody')} style={[field, { minHeight: 96, textAlignVertical: 'top' }]} />
              <Text variant="caption" tone="muted">{tr('manage.announceHelp')}</Text>
              <Button label={tr('manage.post')} onPress={announce} loading={busy === 'announce'} disabled={!title.trim() || !body.trim()} />
            </Section>
          ) : null}

          {v?.canManage ? (
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text weight="semibold">{tr('manage.chat')}</Text>
                <Text variant="caption" tone="muted">{tr('manage.chatHelp')}</Text>
              </View>
              <Switch
                value={c.chatEnabled}
                disabled={busy === 'chat'}
                onValueChange={(on) => void run('chat', () => api.communities.setChat(slug, on), tr(on ? 'manage.chatOn' : 'manage.chatOff'))}
                accessibilityLabel={tr('manage.chat')}
              />
            </Card>
          ) : null}

          <Section title={tr('manage.add')}>
            <View style={{ flexDirection: 'row', gap: t.space[2], alignItems: 'center' }}>
              <TextInput
                value={username}
                onChangeText={setUsername}
                onSubmitEditing={add}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={tr('manage.username')}
                placeholderTextColor={t.colors.textFaint}
                accessibilityLabel={tr('manage.username')}
                style={[field, { flex: 1 }]}
              />
              <Button label={tr('manage.addButton')} full={false} onPress={add} loading={busy === 'add'} disabled={username.trim().replace(/^@/, '').length < 2} />
            </View>
            <Text variant="caption" tone="muted">{tr('manage.addHelp')}</Text>
          </Section>

          <Section title={tr('manage.members')} count={list.length}>
            <TextInput value={filter} onChangeText={setFilter} placeholder={tr('manage.filter')} placeholderTextColor={t.colors.textFaint} accessibilityLabel={tr('manage.filter')} style={field} />
            {members.isError ? (
              <Text tone="muted">{errorMessage(members.error)}</Text>
            ) : !members.data ? (
              <ActivityIndicator color={t.colors.primary} />
            ) : (
              list.map((m) => {
                const options = roleChangesFor(me, m);
                const roleLabel = ['OWNER', 'ADMIN', 'MODERATOR'].includes(m.role) ? tr(`community.role.${m.role}`) : null;
                return (
                  <View key={m.userId} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingVertical: t.space[2], borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
                    <Pressable onPress={() => { const p = memberPath(m.username); if (p) router.push(p as never); }} accessibilityRole="button" accessibilityLabel={m.name} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
                      <Avatar name={m.name} uri={absolute(m.avatarUrl)} size={40} />
                      <View style={{ flex: 1 }}>
                        <Text weight="semibold" numberOfLines={1}>{m.name}</Text>
                        <Text variant="caption" tone="muted" numberOfLines={1}>{[m.username ? `@${m.username}` : null, roleLabel].filter(Boolean).join(' · ')}</Text>
                      </View>
                    </Pressable>
                    {options.length > 0 ? (
                      busy === `role:${m.userId}` ? (
                        <ActivityIndicator color={t.colors.primary} />
                      ) : (
                        <Pressable onPress={() => changeRole(m)} accessibilityRole="button" accessibilityLabel={tr('manage.changeRole', { name: m.name })} hitSlop={8} style={{ padding: 4 }}>
                          <Ionicons name="ellipsis-horizontal" size={20} color={t.colors.textMuted} />
                        </Pressable>
                      )
                    ) : null}
                  </View>
                );
              })
            )}
          </Section>

          {c.kind === 'GROUP' && (v?.canManage || v?.isStaff) ? <GroupLook slug={slug} cover={absolute(c.image)} logo={absolute(c.logo ?? null)} onSaved={() => void qc.invalidateQueries({ queryKey: communityKey(slug) })} /> : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space[2] }}>
      <Text variant="heading" accessibilityRole="header">{title}{count ? ` (${count})` : ''}</Text>
      {children}
    </View>
  );
}
