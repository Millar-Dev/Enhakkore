import Ionicons from '@expo/vector-icons/Ionicons';
import type { CommunityDetail } from '@enhakkore/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { sized } from '@/core/images';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, Share, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { errorMessage } from '@/core/errors';
import { Avatar } from '@/features/chats/Avatar';
import { Button, Card, OfflineBanner, Text, useTheme, StatusShade } from '@/ui';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { Badge } from '../experiences/ExperiencesScreen';
import { absolute } from '../impact/data';
import { type CommunityTab, accessKey, communityKey, firstTab, joinLabelKey, slugFromHref, sortGroups, tabsFor, useCommunity } from './data';
import { memberPath } from '../members/data';
import { appPathFor } from '../explore/appPath';
import { PrivateJoinSheet } from './PrivateJoinSheet';

type Group = CommunityDetail['groups'][number];

/**
 * A community or a group, as on the website: cover, name, verification,
 * country, member count and privacy; Join / Request, Open chat, notifications
 * and Invite; then Overview, Groups, Posts, Events and Members. Joining a
 * community never joins its groups: each group is joined on its own.
 */
export function CommunityScreen({ slug, invite }: { slug: string; invite?: string | null }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const { width } = useWindowDimensions();
  const qc = useQueryClient();
  const query = useCommunity(slug);
  const pull = usePullRefresh(query.refetch);
  const [tab, setTab] = useState<CommunityTab | null>(null);
  const [busy, setBusy] = useState(false);
  const [joining, setJoining] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [privateJoin, setPrivateJoin] = useState(!!invite);
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const webUrl = `${WEBSITE_URL}/experiences/communities/${encodeURIComponent(slug)}`;

  const data = query.data;
  const c = data?.community;
  const v = data?.viewer ?? null;
  const notify = useQuery({ queryKey: ['community', slug, 'notify'], queryFn: () => api.communities.notifications(slug), enabled: !!v?.isMember });

  // Study groups have their own page (sessions, resources, group password).
  useEffect(() => {
    if (c?.kind === 'STUDY_GROUP') router.replace(`/study-groups/${encodeURIComponent(slug)}` as never);
  }, [c?.kind, slug]);

  const circle = (icon: 'chevron-back' | 'share-outline', label: string, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.92)' }}>
      <Ionicons name={icon} size={icon === 'chevron-back' ? 22 : 20} color="#17212b" />
    </Pressable>
  );
  const back = circle('chevron-back', tr('common.back'), () => (router.canGoBack() ? router.back() : router.replace('/')));

  if (!data || !c) {
    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
        <OfflineBanner />
        <View style={{ padding: t.space[4] }}>{back}</View>
        {query.isError ? (
          <Card style={{ margin: t.space[4] }}>
            <Text>{errorMessage(query.error)}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
          </Card>
        ) : (
          <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        )}
      </SafeAreaView>
    );
  }

  const isGroup = c.kind === 'GROUP';
  const current = tab ?? firstTab(c);
  const refresh = () => qc.invalidateQueries({ queryKey: communityKey(slug) });
  const cover = absolute(c.image);
  const logo = absolute(c.logo);

  const openChat = async () => {
    setBusy(true);
    try {
      const { id } = await api.chats.openGroup('COMMUNITY', c.id);
      router.push(`/chats/group/${id}`);
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const join = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await api.communities.join(c.slug);
      await qc.invalidateQueries({ queryKey: ['chats'] });
      // A group (or a member-run community without groups) goes straight to its chat, as on the website.
      if (r.joined && r.chatId && c.chatEnabled && (isGroup || (!c.official && !c.groups))) {
        await refresh();
        router.push(`/chats/group/${r.chatId}`);
        return;
      }
      setNote(r.joined ? tr(isGroup ? 'community.joinedGroup' : 'community.joinedCommunity') : r.message ?? tr('community.requestSent'));
      await refresh();
      if (r.joined && !isGroup) setTab('groups');
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const leave = () =>
    Alert.alert(tr(isGroup ? 'community.leaveGroup' : 'community.leaveCommunity'), undefined, [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('community.leave'),
        style: 'destructive',
        onPress: () => {
          setBusy(true);
          void api.communities
            .leave(c.slug)
            .then(async () => {
              await refresh();
              await qc.invalidateQueries({ queryKey: ['chats'] });
            })
            .catch((error) => setNote(errorMessage(error)))
            .finally(() => setBusy(false));
        },
      },
    ]);

  const joinGroup = async (g: Group) => {
    setJoining(g.slug);
    setNote(null);
    try {
      const r = await api.communities.join(g.slug);
      await qc.invalidateQueries({ queryKey: ['chats'] });
      await refresh();
      if (r.joined && r.chatId && g.chatEnabled !== false) {
        router.push(`/chats/group/${r.chatId}`);
        return;
      }
      setNote(r.joined ? tr('community.joinedNamed', { name: g.name }) : r.message ?? tr('community.requestSent'));
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setJoining(null);
    }
  };

  const toggleNotify = async () => {
    const next = !notify.data?.on;
    qc.setQueryData(['community', slug, 'notify'], { on: next });
    await api.communities.setNotifications(slug, next).catch(() => qc.setQueryData(['community', slug, 'notify'], { on: !next }));
  };

  const share = () => void Share.share({ message: tr('community.inviteMessage', { name: c.name, url: webUrl }), url: webUrl, title: c.name });

  // Every tile and row opens its app screen; something the app cannot show stays untappable.
  const openTile = (href: string) => {
    const s = slugFromHref(href);
    if (s) router.push(`/communities/${s}`);
    else {
      const route = appPathFor(href);
      if (route) router.push(route as never);
    }
  };
  const privateJoined = async (r: { joined: boolean; message?: string; chatId?: string | null }) => {
    setPrivateJoin(false);
    await qc.invalidateQueries({ queryKey: ['chats'] });
    await refresh();
    if (r.joined && r.chatId && c.chatEnabled) {
      router.push(`/chats/group/${r.chatId}`);
      return;
    }
    setNote(r.joined ? tr(isGroup ? 'community.joinedGroup' : 'community.joinedCommunity') : r.message ?? tr('community.requestSent'));
  };

  const meta = [`📍 ${c.country ?? (c.scope === 'GLOBAL' ? tr('community.worldwide') : '—')}`, `👥 ${tr('community.members', { count: c.members })}`, `${c.accessType === 'PRIVATE' ? '🔒' : '🌍'} ${tr(`community.access.${accessKey(c.accessType)}`)}`];

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }} testID="community-page">
      <ScrollView refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />} contentContainerStyle={{ paddingBottom: t.space[8] }} keyboardShouldPersistTaps="handled">
        <View style={{ width, height: width * 0.56, backgroundColor: t.colors.header }}>
          {cover ? <Image source={{ uri: sized(cover, width) }} style={{ width, height: width * 0.56 }} contentFit="cover" transition={150} accessibilityIgnoresInvertColors /> : null}
          <SafeAreaView edges={['top']} style={{ position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: t.space[4], paddingTop: t.space[2] }}>
            {back}
            {circle('share-outline', tr('community.invite'), share)}
          </SafeAreaView>
        </View>

        <View style={{ marginTop: -16, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: t.colors.background, padding: t.space[4], paddingTop: t.space[5], gap: t.space[3] }}>
          <OfflineBanner />
          {logo ? <Image source={{ uri: sized(logo, 72) }} style={{ width: 72, height: 72, borderRadius: 16, marginTop: -52, borderWidth: 3, borderColor: t.colors.background, backgroundColor: t.colors.surface }} contentFit="cover" /> : null}
          {data.parent ? (
            <Pressable onPress={() => openTile(data.parent!.href)} accessibilityRole="link">
              <Text tone="muted" weight="semibold">{tr('community.partOf', { name: data.parent.name })}</Text>
            </Pressable>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space[2] }}>
            <Text variant="title" accessibilityRole="header" style={{ flexShrink: 1 }}>{c.name}</Text>
            {c.official ? <Badge label={`✓ ${tr('community.verified')}`} verified /> : null}
          </View>
          {c.summary ? <Text tone="muted">{c.summary}</Text> : null}
          <Text tone="muted">{meta.join('   ')}</Text>
          {data.club ? <Text tone="muted">{tr('community.clubNote', { name: data.club.name })}</Text> : null}

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
            {v?.isMember ? (
              <>
                <Button label={tr('community.openChat')} full={false} onPress={() => void openChat()} loading={busy} testID="community-chat" />
                {v.role !== 'OWNER' ? <Button label={tr('community.joined')} variant="secondary" full={false} onPress={leave} disabled={busy} /> : null}
                {notify.data ? (
                  <Button label={notify.data.on ? tr('community.notifyOn') : tr('community.notifyOff')} variant="secondary" full={false} onPress={() => void toggleNotify()} accessibilityState={{ selected: notify.data.on }} />
                ) : null}
              </>
            ) : v?.status === 'PENDING' ? (
              <Button label={tr('community.requestSent')} variant="secondary" full={false} disabled />
            ) : c.accessType === 'PRIVATE' ? (
              <Button label={`🔒 ${tr('listing.private.join')}`} full={false} onPress={() => setPrivateJoin(true)} testID="community-private-join" />
            ) : (
              <Button label={tr(`community.${joinLabelKey(c)}`)} full={false} onPress={() => void join()} loading={busy} testID="community-join" />
            )}
          </View>
          {note ? <Text weight="semibold" style={{ color: t.colors.primary }} accessibilityLiveRegion="polite">{note}</Text> : null}
          {v?.canManage || v?.canModerate ? (
            <Button label={tr('community.manage')} variant="secondary" full={false} onPress={() => router.push(`/communities/${encodeURIComponent(slug)}/manage` as never)} testID="community-manage" />
          ) : null}

          <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" contentContainerStyle={{ gap: t.space[1] }} style={{ marginHorizontal: -t.space[4], paddingHorizontal: t.space[4], borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
            {tabsFor(c).map((key) => {
              const on = key === current;
              const count = key === 'groups' && c.groups ? ` (${c.groups})` : key === 'events' && data.activities.length ? ` (${data.activities.length})` : '';
              return (
                <Pressable key={key} onPress={() => setTab(key)} accessibilityRole="tab" accessibilityState={{ selected: on }} testID={`community-tab-${key}`} style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: t.space[3], borderBottomWidth: 2, borderBottomColor: on ? t.colors.primary : 'transparent' }}>
                  <Text weight="bold" style={{ color: on ? t.colors.primary : t.colors.textMuted }}>{`${tr(`community.tab.${key}`)}${count}`}</Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {current === 'overview' ? (
            <View style={{ gap: t.space[3] }}>
              <Text style={{ lineHeight: 22 }}>{c.description ?? c.summary ?? ''}</Text>
              <Card>
                <Text>{c.chatEnabled ? tr(isGroup ? 'community.chatOpenGroup' : 'community.chatOpen') : tr('community.chatClosed')}</Text>
              </Card>
              {c.rules ? (
                <View style={{ gap: t.space[1] }}>
                  <Text weight="bold" accessibilityRole="header">{tr('community.rules')}</Text>
                  <Text tone="muted">{c.rules}</Text>
                </View>
              ) : null}
              {data.team.length ? (
                <View style={{ gap: t.space[2] }}>
                  <Text weight="bold" accessibilityRole="header">{tr('community.team')}</Text>
                  {data.team.map((p) => <PersonRow key={p.id} name={p.name} username={p.username} avatarUrl={p.avatarUrl} role={p.role} />)}
                </View>
              ) : null}
            </View>
          ) : null}

          {current === 'groups' ? <Groups groups={data.groups} filter={filter} onFilter={setFilter} joining={joining} onJoin={(g) => void joinGroup(g)} onOpen={(g) => openTile(g.href)} /> : null}

          {current === 'posts' ? (
            data.announcements.length ? (
              <View style={{ gap: t.space[3] }}>
                {data.announcements.map((a) => (
                  <Card key={a.id}>
                    <Text variant="caption" tone="muted">{`📣 ${c.official ? tr('community.teamName') : tr('community.admins')} · ${new Date(a.createdAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}`}</Text>
                    <Text variant="heading" weight="bold">{a.title}</Text>
                    <Text>{a.body}</Text>
                  </Card>
                ))}
              </View>
            ) : (
              <Empty title={tr('community.noPosts')} body={tr('community.noPostsBody')} />
            )
          ) : null}

          {current === 'events' ? (
            data.activities.length ? (
              <View style={{ gap: t.space[3] }}>
                {data.activities.map((a) => (
                  <Pressable key={a.id} onPress={() => openTile(a.href)} disabled={!appPathFor(a.href)} accessibilityRole="link" style={{ flexDirection: 'row', gap: t.space[3], padding: t.space[3], borderRadius: 16, borderWidth: 1, borderColor: t.colors.border }}>
                    <View style={{ width: 88, height: 72, borderRadius: 12, overflow: 'hidden', backgroundColor: t.colors.surfaceRaised }}>
                      {a.image ? <Image source={{ uri: sized(absolute(a.image)!, 88) }} style={{ width: 88, height: 72 }} contentFit="cover" /> : null}
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text weight="bold" numberOfLines={2}>{a.title}</Text>
                      {a.host ? <Text variant="caption" tone="muted">{a.host}</Text> : null}
                      <Text variant="caption">{`📅 ${a.startsAt ? new Date(a.startsAt).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : tr('community.ongoing')}`}</Text>
                      {a.joined > 0 ? <Text variant="caption" weight="semibold">{tr('community.joinedCount', { count: a.joined })}</Text> : null}
                    </View>
                  </Pressable>
                ))}
              </View>
            ) : (
              <Empty title={tr('community.noEvents')} body={tr(isGroup ? 'community.noEventsGroup' : 'community.noEventsCommunity')} />
            )
          ) : null}

          {current === 'members' ? <Members slug={c.slug} /> : null}
        </View>
      </ScrollView>
      <PrivateJoinSheet visible={privateJoin && !v?.isMember} slug={c.slug} name={c.name} initialInvite={invite} onClose={() => setPrivateJoin(false)} onJoined={(r) => void privateJoined(r)} />
      <StatusShade />
    </View>
  );
}

function Groups({ groups, filter, onFilter, joining, onJoin, onOpen }: { groups: Group[]; filter: string; onFilter: (s: string) => void; joining: string | null; onJoin: (g: Group) => void; onOpen: (g: Group) => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { topic, local } = useMemo(() => sortGroups(groups, filter), [groups, filter]);
  const section = (title: string, list: Group[]) =>
    list.length ? (
      <View style={{ gap: t.space[2] }}>
        <Text variant="label" tone="muted">{title}</Text>
        {list.map((g) => <GroupRow key={g.id} g={g} joining={joining === g.slug} onJoin={() => onJoin(g)} onOpen={() => onOpen(g)} />)}
      </View>
    ) : null;
  return (
    <View style={{ gap: t.space[4] }} testID="community-groups">
      <TextInput
        value={filter}
        onChangeText={onFilter}
        placeholder={tr('community.findGroup')}
        placeholderTextColor={t.colors.textFaint}
        accessibilityLabel={tr('community.findGroup')}
        style={{ minHeight: 44, borderRadius: 22, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border, paddingHorizontal: t.space[4], color: t.colors.text, fontFamily: t.fonts.body, fontSize: 16 }}
      />
      {section(tr('community.groupsTitle'), topic)}
      {section(tr('community.localGroups'), local)}
      {!topic.length && !local.length ? <Empty title={tr('community.noGroups')} body={tr('community.noGroupsBody')} /> : null}
    </View>
  );
}

function GroupRow({ g, joining, onJoin, onOpen }: { g: Group; joining: boolean; onJoin: () => void; onOpen: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const logo = absolute(g.logo ?? g.image);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], padding: t.space[3], borderRadius: 16, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
      <Pressable onPress={onOpen} accessibilityRole="link" style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
        <View style={{ width: 52, height: 52, borderRadius: 14, overflow: 'hidden', backgroundColor: t.colors.surfaceRaised, alignItems: 'center', justifyContent: 'center' }}>
          {logo ? <Image source={{ uri: sized(logo, 52) }} style={{ width: 52, height: 52 }} contentFit="cover" /> : <Ionicons name="people-outline" size={24} color={t.colors.textMuted} />}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text weight="bold" numberOfLines={1}>{g.name}{g.official ? <Text style={{ color: t.colors.success }}> ✓</Text> : null}</Text>
          {g.summary ? <Text variant="caption" tone="muted" numberOfLines={1}>{g.summary}</Text> : null}
          {g.institution ? <Text variant="caption" numberOfLines={1}>{`🎓 ${g.institution}`}</Text> : null}
          <Text variant="caption">{`👥 ${tr('community.members', { count: g.members })} · ${tr(`community.access.${accessKey(g.accessType)}`)}`}</Text>
        </View>
      </Pressable>
      {g.mine ? (
        <Text variant="caption" weight="bold" style={{ color: t.colors.primary }}>{tr('community.joined')}</Text>
      ) : g.accessType === 'PRIVATE' ? null : (
        <Button label={g.accessType === 'APPROVAL' ? tr('community.request') : tr('community.join')} full={false} onPress={onJoin} loading={joining} />
      )}
    </View>
  );
}

function Members({ slug }: { slug: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [q, setQ] = useState('');
  const people = useQuery({ queryKey: ['community', slug, 'people'], queryFn: () => api.communities.people(slug) });
  if (people.isPending) return <ActivityIndicator color={t.colors.primary} accessibilityLabel={tr('common.loading')} />;
  if (people.isError) return <Text tone="muted">{errorMessage(people.error)}</Text>;
  const needle = q.trim().toLowerCase();
  const list = people.data.items.filter((p) => !needle || `${p.name} ${p.username ?? ''}`.toLowerCase().includes(needle));
  return (
    <View style={{ gap: t.space[2] }} testID="community-members">
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder={tr('community.findMember')}
        placeholderTextColor={t.colors.textFaint}
        accessibilityLabel={tr('community.findMember')}
        style={{ minHeight: 44, borderRadius: 22, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border, paddingHorizontal: t.space[4], color: t.colors.text, fontFamily: t.fonts.body, fontSize: 16 }}
      />
      {list.map((p) => <PersonRow key={p.id} name={p.name} username={p.username} avatarUrl={p.avatarUrl} role={p.role} city={p.city ?? null} />)}
      {!list.length ? <Text tone="muted">{tr('community.noMembers')}</Text> : null}
    </View>
  );
}

function PersonRow({ name, username, avatarUrl, role, city }: { name: string; username: string | null; avatarUrl: string | null; role: string; city?: string | null }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const label = ['OWNER', 'ADMIN', 'MODERATOR'].includes(role) ? tr(`community.role.${role}`) : null;
  const path = memberPath(username);
  return (
    <Pressable
      disabled={!path}
      onPress={() => path && router.push(path)}
      accessibilityRole={path ? 'link' : undefined}
      style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingVertical: t.space[1] }}
    >
      <Avatar name={name} uri={absolute(avatarUrl)} size={40} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text weight="semibold" numberOfLines={1}>{name}</Text>
        {username || city ? <Text variant="caption" tone="muted" numberOfLines={1}>{[username ? `@${username}` : null, city].filter(Boolean).join(' · ')}</Text> : null}
      </View>
      {label ? <Badge label={label} /> : null}
    </Pressable>
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <Card>
      <Text weight="bold">{title}</Text>
      <Text tone="muted">{body}</Text>
    </Card>
  );
}

