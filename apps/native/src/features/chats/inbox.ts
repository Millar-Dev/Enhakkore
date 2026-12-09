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
}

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
  author: g.lastMessage?.author.name ?? null,
  preview: g.lastMessage?.body ?? null,
  at: g.lastMessage?.createdAt ?? null,
  unread: g.unreadCount,
  muted: false,
  subjectType: g.subjectType,
  subjectId: g.subjectId,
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
    groups: (groups.data?.items ?? []).map(groupRow).sort(byRecent),
    requests: (requests.data?.items ?? []).map(directRow),
    loading: (direct.isPending || groups.isPending) && !direct.data && !groups.data,
    error: direct.error ?? groups.error ?? null,
    refreshing: direct.isFetching || groups.isFetching || requests.isFetching,
    refresh: () => Promise.all([direct.refetch(), requests.refetch(), groups.refetch()]),
  };
}
