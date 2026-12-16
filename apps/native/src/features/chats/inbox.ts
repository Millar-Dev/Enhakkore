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
  /**
   * For the card only (directCard / groupCard): the last message's kind (TEXT, IMAGE, VIDEO,
   * VOICE, DOCUMENT, ANNOUNCEMENT, SYSTEM), who wrote it (group chats, to say "You"), and the
   * kind of group the server says it is (COMMUNITY, STUDY_GROUP, GUILD, TEAM, ACTIVITY, ...).
   */
  lastKind?: string | null;
  lastAuthorId?: string | null;
  category?: string | null;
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

/** Private chats: the server sums up a photo, video or file as "[image]", "[video]", "[document]". */
const DIRECT_MEDIA = /^\[([a-z]+)\]$/i;

/** directRow, plus the kind of the last message (read from the server's "[image]" summary) for the card. */
export const directCard = (d: DirectSummary): InboxRow => {
  const media = DIRECT_MEDIA.exec(d.lastMessage?.preview?.trim() ?? '');
  return { ...directRow(d), lastKind: d.lastMessage ? (media ? media[1]!.toUpperCase() : 'TEXT') : null };
};

/** groupRow, plus the last message's kind and author id and the kind of group, for the card. */
export const groupCard = (g: GroupSummary): InboxRow => ({
  ...groupRow(g),
  lastKind: g.lastMessage ? g.lastMessage.kind ?? 'TEXT' : null,
  lastAuthorId: g.lastMessage?.author.id ?? null,
  category: g.category ?? null,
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
    personal: (direct.data?.items ?? []).filter((d) => d.requestStatus !== 'PENDING' || !d.incomingRequest).map(directCard).sort(byRecent),
    groups: (groups.data?.items ?? []).map(groupCard).filter(isCommunityChat).sort(byRecent),
    // One row per activity or event (never combined), most recent first.
    activities: (groups.data?.items ?? []).map(groupCard).filter((r) => !isCommunityChat(r)).sort(byRecent),
    requests: (requests.data?.items ?? []).map(directCard),
    loading: (direct.isPending || groups.isPending) && !direct.data && !groups.data,
    error: direct.error ?? groups.error ?? null,
    /** Each tab's own list: first load still running, or nothing saved and it could not load. */
    status: { personal: listStatus(direct), groups: listStatus(groups), activities: listStatus(groups), requests: listStatus(requests) },
    refreshing: direct.isFetching || groups.isFetching || requests.isFetching,
    refresh: () => Promise.all([direct.refetch(), requests.refetch(), groups.refetch()]),
  };
}

export interface ListStatus {
  /** The first load is running and nothing is saved on this phone yet: show placeholders. */
  loading: boolean;
  /** Nothing saved and it could not load (an error, or waiting for a connection): say so, with a retry. */
  failed: boolean;
}

/** Saved lists always show at once; placeholders and errors only stand in for a list never loaded. */
export function listStatus(q: { data: unknown; error: unknown; isPending: boolean; fetchStatus: string }): ListStatus {
  const waitingForNetwork = q.isPending && q.fetchStatus === 'paused';
  return { loading: q.isPending && !waitingForNetwork, failed: !q.data && (!!q.error || waitingForNetwork) };
}
