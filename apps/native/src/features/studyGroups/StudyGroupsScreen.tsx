import Ionicons from '@expo/vector-icons/Ionicons';
import type { StudyGroupCard, StudyGroupInboxItem } from '@enhakkore/api-client';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { errorMessage } from '@/core/errors';
import { OPEN_ROUTE } from '@/core/links';
import { Avatar } from '@/features/chats/Avatar';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { absolute } from '../impact/data';
import { STUDY_TABS, type StudyTab, subjectLine } from './data';

/**
 * Study groups: the member's own groups (newest chat first, with unread
 * counts) and a searchable directory of public ones. Starting a group stays on
 * the website for now.
 */
export function StudyGroupsScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [tab, setTab] = useState<StudyTab>('mine');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const mine = useQuery({ queryKey: ['studyGroups', 'mine', q], queryFn: () => api.studyGroups.mine(q) });
  const discover = useQuery({ queryKey: ['studyGroups', 'discover', q], queryFn: () => api.studyGroups.discover(q), enabled: tab === 'discover' });
  const current = tab === 'mine' ? mine : discover;
  const pull = usePullRefresh(current.refetch);
  const startUrl = `${WEBSITE_URL}/experiences/study-groups/new`;

  const openGroup = (g: StudyGroupInboxItem) => router.push(g.conversationId ? `/chats/group/${g.conversationId}` : `/study-groups/${g.slug}`);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="study-groups-screen">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>{tr('studyGroups.title')}</Text>
        <Pressable onPress={() => router.push(`${OPEN_ROUTE}?url=${encodeURIComponent(startUrl)}` as never)} accessibilityRole="button" accessibilityLabel={tr('studyGroups.start')} hitSlop={8}>
          <Ionicons name="add-circle-outline" size={28} color={t.colors.primary} />
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: t.colors.border, paddingHorizontal: t.space[3] }}>
        {STUDY_TABS.map((key) => {
          const on = key === tab;
          const unread = key === 'mine' ? (mine.data?.items ?? []).reduce((n, g) => n + (g.unread > 0 ? 1 : 0), 0) : 0;
          return (
            <Pressable key={key} onPress={() => setTab(key)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ paddingVertical: t.space[3], paddingHorizontal: t.space[3], borderBottomWidth: 2, borderBottomColor: on ? t.colors.primary : 'transparent', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text weight={on ? 'semibold' : undefined} tone={on ? 'default' : 'muted'}>{tr(`studyGroups.tab.${key}`)}</Text>
              {unread > 0 ? <View style={{ minWidth: 18, height: 18, borderRadius: 9, backgroundColor: '#e6007e', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}><Text variant="caption" style={{ color: '#fff' }}>{unread}</Text></View> : null}
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], margin: t.space[3], paddingHorizontal: t.space[3], borderRadius: 24, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
        <Ionicons name="search" size={18} color={t.colors.textMuted} />
        <TextInput
          value={text}
          onChangeText={setText}
          onSubmitEditing={() => setQ(text.trim())}
          returnKeyType="search"
          placeholder={tr('studyGroups.search')}
          placeholderTextColor={t.colors.textFaint}
          accessibilityLabel={tr('studyGroups.search')}
          style={{ flex: 1, paddingVertical: 10, color: t.colors.text }}
        />
        {text ? (
          <Pressable onPress={() => { setText(''); setQ(''); }} accessibilityRole="button" accessibilityLabel={tr('common.clear')} hitSlop={8}>
            <Ionicons name="close-circle" size={18} color={t.colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      <ScrollView contentContainerStyle={{ padding: t.space[3], paddingTop: 0, gap: t.space[2] }} refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={t.colors.primary} />}>
        {current.isError ? (
          <Card>
            <Text>{errorMessage(current.error)}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void current.refetch()} />
          </Card>
        ) : !current.data ? (
          <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        ) : tab === 'mine' ? (
          mine.data!.items.length === 0 ? (
            <Card style={{ gap: t.space[3] }}>
              <Text tone="muted">{q ? tr('studyGroups.noMatch') : tr('studyGroups.noneMine')}</Text>
              <Button label={tr('studyGroups.findGroup')} variant="secondary" onPress={() => setTab('discover')} />
            </Card>
          ) : (
            mine.data!.items.map((g) => <MineRow key={g.id} g={g} onPress={() => openGroup(g)} />)
          )
        ) : discover.data!.items.length === 0 ? (
          <Card><Text tone="muted">{tr('studyGroups.noMatch')}</Text></Card>
        ) : (
          discover.data!.items.map((g) => <DiscoverRow key={g.id} g={g} />)
        )}
        <Button label={tr('studyGroups.start')} variant="ghost" onPress={() => router.push(`${OPEN_ROUTE}?url=${encodeURIComponent(startUrl)}` as never)} />
      </ScrollView>
    </SafeAreaView>
  );
}

function MineRow({ g, onPress }: { g: StudyGroupInboxItem; onPress: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], padding: t.space[3], borderRadius: 14, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }}>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={g.name} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
        <Avatar name={g.name} uri={absolute(g.coverImage)} size={48} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text weight="semibold" numberOfLines={1}>{g.private ? '🔒 ' : ''}{g.name}</Text>
          <Text tone="muted" variant="caption" numberOfLines={1}>
            {g.lastMessage ? `${g.lastMessage.author}: ${g.lastMessage.preview}` : [g.subject, tr('studyGroups.members', { count: g.memberCount })].filter(Boolean).join(' · ')}
          </Text>
        </View>
        {g.unread > 0 ? (
          <View style={{ minWidth: 22, height: 22, borderRadius: 11, backgroundColor: '#e6007e', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }} accessibilityLabel={tr('studyGroups.unread', { count: g.unread })}>
            <Text variant="caption" style={{ color: '#fff' }}>{g.unread > 99 ? '99+' : g.unread}</Text>
          </View>
        ) : null}
      </Pressable>
      <Pressable onPress={() => router.push(`/study-groups/${g.slug}`)} accessibilityRole="button" accessibilityLabel={tr('studyGroups.about', { name: g.name })} hitSlop={8}>
        <Ionicons name="information-circle-outline" size={24} color={t.colors.textMuted} />
      </Pressable>
    </View>
  );
}

function DiscoverRow({ g }: { g: StudyGroupCard }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const place = [g.institution, g.city?.name, g.country?.name].filter(Boolean).join(', ');
  return (
    <Pressable onPress={() => router.push(`/study-groups/${g.slug}`)} accessibilityRole="button" accessibilityLabel={g.name} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], padding: t.space[3], borderRadius: 14, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }}>
      <Avatar name={g.name} uri={absolute(g.coverImage ?? null)} size={48} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text weight="semibold" numberOfLines={1}>{g.accessType === 'PRIVATE' ? '🔒 ' : ''}{g.name}</Text>
        {subjectLine(g) ? <Text variant="caption" numberOfLines={1}>{subjectLine(g)}</Text> : null}
        <Text tone="muted" variant="caption" numberOfLines={1}>{[place, tr('studyGroups.members', { count: g.memberCount ?? 0 })].filter(Boolean).join(' · ')}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={t.colors.textFaint} />
    </Pressable>
  );
}
