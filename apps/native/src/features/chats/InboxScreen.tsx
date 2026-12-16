import type { DirectSummary, GroupSummary } from '@enhakkore/api-client';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, View } from 'react-native';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { useOnline } from '@/core/net/useOnline';
import { useSession } from '@/core/session/SessionProvider';
import {
  EmptyState,
  ErrorState,
  IconButton,
  Screen,
  ScreenHeader,
  SearchField,
  SegmentedTabs,
  SkeletonRow,
  useGutter,
  usePullRefresh,
  useRefreshControl,
  useTheme,
  useToast,
  type IconName,
  type SegmentedTabItem,
  type StateAction,
} from '@/ui';
import { PushPrompt } from '../account/PushPrompt';
import { ConversationCard } from './ConversationCard';
import { type InboxRow, useInbox } from './inbox';
import { prefetchThread } from './useThread';

type Tab = 'personal' | 'groups' | 'activities' | 'requests';

const TABS: readonly Tab[] = ['personal', 'groups', 'activities', 'requests'];
const TAB_LABEL: Record<Tab, string> = { personal: 'chats.personal', groups: 'chats.communities', activities: 'chats.activities', requests: 'chats.requests' };
const EMPTY_ICON: Record<Tab, IconName> = { personal: 'message-circle', groups: 'users', activities: 'calendar-days', requests: 'mail' };

/** How many of the newest chats in each list are loaded ahead of a tap. */
const PREFETCH_TOP = 6;
/** Placeholder rows while a list loads for the very first time. */
const SKELETON_ROWS = 6;

/**
 * Chats, as on the website: Personal, Communities (community and group chats),
 * Activities & Events (one chat per activity or event) and message Requests,
 * newest first, updated live. Saved chats show at once and refresh in the background;
 * placeholders only stand in for a list never loaded on this phone.
 */
export function InboxScreen() {
  const { t: tr, i18n } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const online = useOnline();
  const inbox = useInbox();
  const pull = usePullRefresh(inbox.refresh);
  const refreshControl = useRefreshControl(pull);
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
      toast.show({ message: errorMessage(error), tone: 'danger' });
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
      toast.show({ message: errorMessage(error), tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  // Load the top chats in the background so they open instantly. Only chats with nothing
  // unread: the server marks a chat read when its messages are loaded, so loading an unread
  // chat ahead would clear its count (and show the sender it was read) before the member opened it.
  const { user } = useSession();
  const meId = user?.id ?? null;
  const prefetched = useRef(new Set<string>());
  useEffect(() => {
    if (!meId) return;
    const top = [...inbox.personal.slice(0, PREFETCH_TOP), ...inbox.groups.slice(0, PREFETCH_TOP), ...inbox.activities.slice(0, PREFETCH_TOP)].filter(
      (r) => r.id && r.unread === 0 && !prefetched.current.has(r.key),
    );
    if (!top.length) return;
    const timer = setTimeout(() => {
      void (async () => {
        // One after another, so the server is never flooded.
        for (const row of top) {
          // A message may have come in meanwhile: that chat stays unread until it is opened.
          if (unreadNow(qc, row) > 0) continue;
          prefetched.current.add(row.key);
          await prefetchThread(qc, row.kind, row.id!, meId).catch(() => undefined);
        }
      })();
    }, 800);
    return () => clearTimeout(timer);
  }, [inbox.personal, inbox.groups, inbox.activities, meId, qc]);

  // Each tab's badge: how many of its chats have unread messages (Requests: how many are waiting).
  const counts: Record<Tab, number> = { personal: unreadOf(inbox.personal), groups: unreadOf(inbox.groups), activities: unreadOf(inbox.activities), requests: inbox.requests.length };
  const tabs: SegmentedTabItem<Tab>[] = TABS.map((key) => ({ key, label: tr(TAB_LABEL[key]), badge: counts[key], testID: `chats-tab-${key}` }));
  const status = inbox.status[tab];

  const empty = () => {
    if (status.loading) return <SkeletonRow leading="avatar" count={SKELETON_ROWS} testID="chats-skeleton" />;
    if (status.failed) return <ErrorState offline={!online} onRetry={() => void inbox.refresh()} retrying={inbox.refreshing} testID="chats-error" />;
    if (search.trim()) {
      return <EmptyState icon="search" title={tr('chats.noMatch')} action={{ label: tr('chats.clearSearch'), onPress: () => setSearch(''), variant: 'secondary', testID: 'chats-empty-clear' }} testID="chats-empty-search" />;
    }
    // Real ways forward: the places in the app that lead to chats of this kind.
    const nearby: StateAction = { label: tr('chats.emptyAction.nearby'), onPress: () => router.push('/nearby'), testID: 'chats-empty-nearby' };
    const friends: StateAction = { label: tr('chats.emptyAction.friends'), onPress: () => router.push('/account/friends'), testID: 'chats-empty-friends' };
    const explore: StateAction = { label: tr('chats.emptyAction.explore'), onPress: () => router.push('/'), testID: 'chats-empty-explore' };
    const [action, secondary] = tab === 'personal' ? [nearby, friends] : tab === 'requests' ? [{ ...friends, variant: 'secondary' as const }, undefined] : [explore, undefined];
    return <EmptyState icon={EMPTY_ICON[tab]} title={tr(`chats.empty.${tab}.title`)} body={tr(`chats.empty.${tab}.body`)} action={action} secondaryAction={secondary} testID={`chats-empty-${tab}`} />;
  };

  return (
    <Screen
      tabRoot
      variant="list"
      testID="chats-screen"
      header={
        <ChatsTop
          search={search}
          onSearch={setSearch}
          tab={tab}
          onTab={setTab}
          tabs={tabs}
          title={tr('chats.title')}
          subtitle={tr('chats.subtitle')}
          niaLabel={tr('nia.ask')}
          searchLabel={tr('chats.search')}
        />
      }
    >
      <ChatsList
        rows={rows}
        refreshControl={refreshControl}
        empty={empty()}
        renderItem={(item) => (
          <ConversationCard
            row={item}
            meId={meId}
            locale={i18n.language}
            busy={busy === item.key}
            onPress={() => void open(item)}
            request={tab === 'requests' ? { accept: () => void answer(item, true), decline: () => void answer(item, false) } : undefined}
          />
        )}
      />
    </Screen>
  );
}

/** Under the title: the search box and the four chat tabs, which run edge to edge and scroll sideways. */
function ChatsTop({
  search,
  onSearch,
  tab,
  onTab,
  tabs,
  title,
  subtitle,
  niaLabel,
  searchLabel,
}: {
  search: string;
  onSearch: (text: string) => void;
  tab: Tab;
  onTab: (key: Tab) => void;
  tabs: SegmentedTabItem<Tab>[];
  title: string;
  subtitle: string;
  niaLabel: string;
  searchLabel: string;
}) {
  const t = useTheme();
  const gutter = useGutter();
  return (
    <View>
      <ScreenHeader
        variant="large"
        title={title}
        subtitle={subtitle}
        actions={<IconButton icon="sparkles" label={niaLabel} onPress={() => router.push('/nia')} testID="chats-nia" />}
        testID="chats-header"
      />
      <View style={{ paddingHorizontal: gutter, paddingTop: t.space[3], paddingBottom: t.space[3], gap: t.space[3] }}>
        <SearchField value={search} onChangeText={onSearch} placeholder={searchLabel} returnKeyType="search" testID="chats-search" />
        <SegmentedTabs label={title} items={tabs} selected={tab} onSelect={onTab} scrollable testID="chats-tabs" />
      </View>
    </View>
  );
}

/** The conversations, padded by the screen's gutter; the notifications prompt sits above them. */
function ChatsList({
  rows,
  refreshControl,
  empty,
  renderItem,
}: {
  rows: InboxRow[];
  refreshControl: ReturnType<typeof useRefreshControl>;
  empty: ReactElement;
  renderItem: (row: InboxRow) => ReactElement;
}) {
  const t = useTheme();
  const gutter = useGutter();
  return (
    <FlatList
      testID="chats-list"
      data={rows}
      keyExtractor={(r) => r.key}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: t.space[1], paddingBottom: t.space[8], gap: t.space[2], flexGrow: 1 }}
      refreshControl={refreshControl}
      ListHeaderComponent={<PushPrompt />}
      ListEmptyComponent={empty}
      renderItem={({ item }) => renderItem(item)}
    />
  );
}

const unreadOf = (rows: InboxRow[]) => rows.reduce((n, r) => n + (r.unread > 0 ? 1 : 0), 0);

/** A chat's unread count in the inbox as last loaded, which may be newer than the list on screen. */
function unreadNow(qc: QueryClient, row: InboxRow): number {
  if (row.kind === 'direct') return qc.getQueryData<{ items: DirectSummary[] }>(['chats', 'direct'])?.items.find((d) => d.id === row.id)?.unread ?? 0;
  return qc.getQueryData<{ items: GroupSummary[] }>(['chats', 'groups'])?.items.find((g) => g.id === row.id)?.unreadCount ?? 0;
}
