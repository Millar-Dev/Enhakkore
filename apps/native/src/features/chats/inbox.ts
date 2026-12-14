import type { DirectSummary, GroupSummary } from '@enhakkore/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/core/api';
import { watchInbox } from '@/core/realtime';

export interface InboxRow {
  key: string;
  kind: 'direct' | 'group';
  /** Conversation id; null for a group chat nobody has opened yet. */
  id: string | null;
  title: string;
  image: string | null;
  /** Who wrote the last message ("You", a name) or null. */
  author: string | null;
  preview: string | null;
  at: string | null;
  unread: number;
  muted: boolean;
  subjectType?: string;
  subjectId?: string;
  /** Activities & Events rows: when it starts, and where it is in its life. */
  startsAt?: string | null;
  lifecycle?: string | null;
  archived?: boolean;
}

/** Community chats (and the groups in them); every other group chat belongs under Activities & Events. */
export const COMMUNITY_SUBJECTS = ['COMMUNITY', 'GAMING_GROUP'];
export const isCommunityChat = (row: InboxRow) => !!row.subjectType && COMMUNITY_SUBJECTS.includes(row.subjectType);

export const directRow = (d: DirectSummary): InboxRow => ({
  key: `d-${d.id}`,
  kind: 'direct',
  id: d.id,
  title: d.member.name,
  image: d.member.avatarUrl,
  author: d.lastMessage?.mine ? 'you' : null,
  preview: d.lastMessage?.preview ?? null,
  at: d.lastMessage?.createdAt ?? d.updatedAt,
  unread: d.unread,
  muted: d.muted,
});

export const groupRow = (g: GroupSummary): InboxRow => ({
  key: `g-${g.subjectType}-${g.subjectId}`,
  kind: 'group',
  id: g.id,
  title: g.title,
  image: g.image,
  author: g.lastAuthor ?? g.lastMessage?.author.name ?? null,
  preview: g.lastMessage?.body ?? null,
  at: g.lastMessage?.createdAt ?? null,
  unread: g.unreadCount,
  muted: false,
  subjectType: g.subjectType,
  subjectId: g.subjectId,
  startsAt: g.startsAt ?? null,
  lifecycle: g.lifecycle ?? null,
  archived: g.archived,
});

/** Newest first; chats with no messages last. */
export const byRecent = (a: InboxRow, b: InboxRow) => (b.at ?? '').localeCompare(a.at ?? '');

/** The three lists of the website's Chats page, refreshed live by the server. */
export const INBOX_BACKUP_MS = 20_000;

export function useInbox() {
  const qc = useQueryClient();
  const [focused, setFocused] = useState(true);
  // Live updates come over the socket; this backup check (only while the
  // inbox is on screen and the app is open) covers a silently dropped one.
  const live = { staleTime: 5_000, refetchInterval: focused ? INBOX_BACKUP_MS : (false as const), refetchIntervalInBackground: false };
  const direct = useQuery({ queryKey: ['chats', 'direct'], queryFn: () => api.chats.direct('all'), ...live });
  const requests = useQuery({ queryKey: ['chats', 'requests'], queryFn: () => api.chats.direct('requests'), ...live });
  const groups = useQuery({ queryKey: ['chats', 'groups'], queryFn: () => api.chats.groups(), ...live });

  // Coming back to the Chats tab shows what arrived meanwhile.
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      void qc.invalidateQueries({ queryKey: ['chats'], refetchType: 'active' });
      return () => setFocused(false);
    }, [qc]),
  );

  useEffect(
    () =>
      watchInbox(() => {
        void qc.invalidateQueries({ queryKey: ['chats', 'direct'] });
        void qc.invalidateQueries({ queryKey: ['chats', 'requests'] });
        void qc.invalidateQueries({ queryKey: ['chats', 'groups'] });
      }),
    [qc],
  );

  return {
    personal: (direct.data?.items ?? []).filter((d) => d.requestStatus !== 'PENDING' || !d.incomingRequest).map(directRow).sort(byRecent),
    groups: (groups.data?.items ?? []).map(groupRow).filter(isCommunityChat).sort(byRecent),
    // One row per activity or event (never combined), most recent first.
    activities: (groups.data?.items ?? []).map(groupRow).filter((r) => !isCommunityChat(r)).sort(byRecent),
    requests: (requests.data?.items ?? []).map(directRow),
    loading: (direct.isPending || groups.isPending) && !direct.data && !groups.data,
    error: direct.error ?? groups.error ?? null,
    refreshing: direct.isFetching || groups.isFetching || requests.isFetching,
    refresh: () => Promise.all([direct.refetch(), requests.refetch(), groups.refetch()]),
  };
}
