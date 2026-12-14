import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, ScrollView, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { AccountButton } from '@/ui/AccountButton';
import { PushPrompt } from '../account/PushPrompt';
import { Avatar } from './Avatar';
import { inboxTime } from './format';
import { type InboxRow, useInbox } from './inbox';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { useSession } from '@/core/session/SessionProvider';
import { prefetchThread } from './useThread';

type Tab = 'personal' | 'groups' | 'activities' | 'requests';

/** How many of the newest chats in each list are loaded ahead of a tap. */
const PREFETCH_TOP = 6;

/**
 * Chats, as on the website: Personal, Communities (community and group chats),
 * Activities & Events (one chat per activity or event) and message Requests,
 * newest first, updated live.
 */
export function InboxScreen() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const qc = useQueryClient();
  const inbox = useInbox();
  const pull = usePullRefresh(inbox.refresh);
  const [tab, setTab] = useState<Tab>('personal');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const rows = useMemo(() => {
    const list = tab === 'personal' ? inbox.personal : tab === 'groups' ? inbox.groups : tab === 'activities' ? inbox.activities : inbox.requests;
    const needle = search.trim().toLowerCase();
    return needle ? list.filter((r) => r.title.toLowerCase().includes(needle)) : list;
  }, [tab, inbox.personal, inbox.groups, inbox.activities, inbox.requests, search]);

  const open = async (row: InboxRow) => {
    if (row.kind === 'direct' && row.id) return router.push(`/chats/direct/${row.id}`);
    try {
      setBusy(row.key);
      // A group chat nobody has opened yet is created on first open, as on the website.
      const id = row.id ?? (await api.chats.openGroup(row.subjectType!, row.subjectId!)).id;
      router.push(`/chats/group/${id}`);
    } catch (error) {
      Alert.alert(tr('chats.title'), errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const answer = async (row: InboxRow, accept: boolean) => {
    if (!row.id) return;
    try {
      setBusy(row.key);
      await api.chats.respond(row.id, accept);
      await qc.invalidateQueries({ queryKey: ['chats'] });
      if (accept) router.push(`/chats/direct/${row.id}`);
    } catch (error) {
      Alert.alert(tr('chats.requests'), errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  // Load the top chats in the background so they open instantly.
  const { user } = useSession();
  const meId = user?.id ?? null;
  const prefetched = useRef(new Set<string>());
  useEffect(() => {
    if (!meId) return;
    const top = [...inbox.personal.slice(0, PREFETCH_TOP), ...inbox.groups.slice(0, PREFETCH_TOP), ...inbox.activities.slice(0, PREFETCH_TOP)].filter((r) => r.id && !prefetched.current.has(r.key));
    if (!top.length) return;
    const timer = setTimeout(() => {
      void (async () => {
        // One after another, so the server is never flooded.
        for (const row of top) {
          prefetched.current.add(row.key);
          await prefetchThread(qc, row.kind, row.id!, meId).catch(() => undefined);
        }
      })();
    }, 800);
    return () => clearTimeout(timer);
  }, [inbox.personal, inbox.groups, inbox.activities, meId, qc]);

  const counts = { personal: unreadOf(inbox.personal), groups: unreadOf(inbox.groups), activities: unreadOf(inbox.activities), requests: inbox.requests.length };
  const label = (key: Tab, text: string) => (counts[key] ? `${text} (${counts[key]})` : text);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <OfflineBanner />
      <View style={{ paddingHorizontal: t.space[4], paddingTop: t.space[2], gap: t.space[3] }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>
            {tr('chats.title')}
          </Text>
          <Pressable onPress={() => router.push('/nia')} accessibilityRole="button" accessibilityLabel={tr('nia.ask')} hitSlop={8} style={{ marginRight: t.space[3] }}>
            <Ionicons name="sparkles-outline" size={24} color={t.colors.primary} />
          </Pressable>
          <AccountButton />
        </View>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder={tr('chats.search')}
          placeholderTextColor={t.colors.textFaint}
          accessibilityLabel={tr('chats.search')}
          style={{ minHeight: 44, borderRadius: t.radius.pill, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, paddingHorizontal: t.space[4], color: t.colors.text, fontFamily: t.fonts.body }}
        />
        <ScrollTabs
          label={tr('chats.title')}
          selected={tab}
          onSelect={setTab}
          items={[
            ['personal', label('personal', tr('chats.personal'))],
            ['groups', label('groups', tr('chats.communities'))],
            ['activities', label('activities', tr('chats.activities'))],
            ['requests', label('requests', tr('chats.requests'))],
          ]}
        />
      </View>
      {inbox.loading ? (
        <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => r.key}
          contentContainerStyle={{ padding: t.space[4], gap: t.space[1], flexGrow: 1 }}
          refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />}
          ListHeaderComponent={
            <View style={{ gap: t.space[3] }}>
              <PushPrompt />
              {inbox.error && rows.length === 0 ? <Text tone="danger">{errorMessage(inbox.error)}</Text> : null}
            </View>
          }
          ListEmptyComponent={
            <Card>
              <Text variant="heading">{search ? tr('chats.noMatch') : tr(`chats.empty.${tab}.title`)}</Text>
              {search ? null : <Text tone="muted">{tr(`chats.empty.${tab}.body`)}</Text>}
            </Card>
          }
          renderItem={({ item }) => (
            <Row
              row={item}
              locale={i18n.language}
              busy={busy === item.key}
              onPress={() => void open(item)}
              request={tab === 'requests' ? { accept: () => void answer(item, true), decline: () => void answer(item, false) } : undefined}
            />
          )}
        />
      )}
    </SafeAreaView>
  );
}

/** Four tabs that scroll sideways on small phones, so no label is cut. */
function ScrollTabs({ items, selected, onSelect, label }: { items: [Tab, string][]; selected: Tab; onSelect: (key: Tab) => void; label: string }) {
  const t = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" accessibilityLabel={label} contentContainerStyle={{ gap: t.space[2], paddingRight: t.space[2] }}>
      {items.map(([key, text]) => {
        const on = key === selected;
        return (
          <Pressable key={key} onPress={() => onSelect(key)} accessibilityRole="tab" accessibilityState={{ selected: on }} testID={`chats-tab-${key}`}
            style={{ minHeight: 40, paddingHorizontal: t.space[4], borderRadius: t.radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? t.colors.primary : t.colors.surfaceRaised, borderWidth: 1, borderColor: on ? t.colors.primary : t.colors.border }}>
            <Text variant="label" weight="bold" style={{ color: on ? t.colors.onPrimary : t.colors.textMuted }} numberOfLines={1}>{text}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const unreadOf = (rows: InboxRow[]) => rows.reduce((n, r) => n + (r.unread > 0 ? 1 : 0), 0);

function Row({ row, onPress, busy, locale, request }: { row: InboxRow; onPress: () => void; busy: boolean; locale: string; request?: { accept: () => void; decline: () => void } }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const preview = row.preview
    ? `${row.author === 'you' ? `${tr('chats.you')}: ` : row.author && row.kind === 'group' ? `${row.author}: ` : ''}${row.preview}`
    : request
      ? tr('chats.wantsToMessage')
      : row.kind === 'group'
        ? tr('chats.noMessages')
        : tr('chats.sayHello');
  const unread = row.unread > 0;
  return (
    <View style={{ borderRadius: t.radius.card, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }}>
      <Pressable
        onPress={onPress}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={[row.title, preview, unread ? tr('chats.unread', { count: row.unread }) : ''].filter(Boolean).join(', ')}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: t.space[3], padding: t.space[3], opacity: pressed ? 0.7 : 1 })}
        testID={`chat-row-${row.key}`}
      >
        <Avatar name={row.title} uri={row.image} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
            <Text weight="bold" numberOfLines={1} style={{ flex: 1 }}>
              {row.title}
            </Text>
            <Text variant="caption" style={{ color: unread ? t.colors.highlightText : t.colors.textFaint }}>
              {inboxTime(row.at, locale)}
            </Text>
          </View>
          {row.kind === 'group' && row.subjectType && !['COMMUNITY', 'GAMING_GROUP'].includes(row.subjectType) ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
              <View style={{ paddingHorizontal: 8, paddingVertical: 1, borderRadius: t.radius.pill, backgroundColor: row.subjectType === 'EVENT' ? t.colors.primary : t.colors.surfaceRaised }}>
                <Text style={{ fontSize: 11, color: row.subjectType === 'EVENT' ? t.colors.onPrimary : t.colors.highlightText }} weight="bold">{tr(`chats.badge.${row.subjectType}`, { defaultValue: row.subjectType })}</Text>
              </View>
              <Text variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
                {row.archived ? tr('chats.leftReadOnly') : [row.startsAt ? new Date(row.startsAt).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' }) : null, row.lifecycle ? tr(`chats.lifecycle.${row.lifecycle}`) : null].filter(Boolean).join(' · ')}
              </Text>
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
            <Text variant="caption" tone={unread ? 'default' : 'muted'} weight={unread ? 'semibold' : undefined} numberOfLines={1} style={{ flex: 1 }}>
              {preview}
            </Text>
            {busy ? <ActivityIndicator size="small" color={t.colors.primary} /> : null}
            {unread ? (
              <View style={{ minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: row.muted ? t.colors.textFaint : t.colors.highlight, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 11, color: t.colors.onHighlight }} weight="bold">
                  {row.unread > 99 ? '99+' : row.unread}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </Pressable>
      {request ? (
        <View style={{ flexDirection: 'row', gap: t.space[2], paddingHorizontal: t.space[3], paddingBottom: t.space[3] }}>
          <View style={{ flex: 1 }}>
            <Button label={tr('chats.accept')} onPress={request.accept} disabled={busy} />
          </View>
          <View style={{ flex: 1 }}>
            <Button label={tr('chats.decline')} variant="secondary" onPress={request.decline} disabled={busy} />
          </View>
        </View>
      ) : null}
    </View>
  );
}
