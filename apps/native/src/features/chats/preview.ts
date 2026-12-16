import type { BadgeTone, IconName } from '@/ui';
import type { InboxRow } from './inbox';

/** What the last message was, when it is more than words. */
export type PreviewKind = 'photo' | 'video' | 'voice' | 'document' | 'announcement' | 'notice' | 'removed';

/** The small icon before a preview. */
export const PREVIEW_ICON: Record<PreviewKind, IconName> = {
  photo: 'camera',
  video: 'video',
  voice: 'mic',
  document: 'paperclip',
  announcement: 'bell',
  notice: 'info',
  removed: 'circle-x',
};

/** The message kinds the server sends (IMAGE, VOICE, ...) and how the card names them. */
const KIND: Record<string, PreviewKind> = {
  IMAGE: 'photo',
  VIDEO: 'video',
  VOICE: 'voice',
  AUDIO: 'voice',
  DOCUMENT: 'document',
  FILE: 'document',
  ANNOUNCEMENT: 'announcement',
  SYSTEM: 'notice',
};

/** Private chats: the server sums up a photo, video or file as "[image]", "[video]", "[document]". */
const DIRECT_MEDIA = /^\[([a-z]+)\]$/i;
/** Private chats: how the server sums up a message its author removed. */
const DIRECT_REMOVED = 'Message removed';
/** The words the website stores when a photo or voice note has no caption; the label in the member's language says the same. */
const NO_CAPTION: Partial<Record<PreviewKind, string>> = { photo: 'Photo', voice: 'Voice message' };

export interface PreviewParts {
  /** 'you' for your own message; in group chats the sender as the chat shows them (@username or first name); else null. */
  who: string | null;
  /** The kind of message, when it is not plain words. */
  kind: PreviewKind | null;
  /** The message's own words (a caption, a file name); null when the kind's label says it all. */
  text: string | null;
}

/**
 * The last-message line of a conversation card, from what the inbox already has: who wrote
 * it ("You" for your own), the kind of message (for an icon) and its words. Null when there
 * is no message yet. Nothing is invented: a private photo shows as "Photo" because the
 * server only says "[image]"; a group photo keeps its caption.
 */
export function previewParts(row: InboxRow, meId: string | null): PreviewParts | null {
  const raw = row.preview;
  if (raw == null || raw.trim() === '') return null;
  if (row.kind === 'direct') {
    const who = row.author === 'you' ? 'you' : null;
    if (raw === DIRECT_REMOVED) return { who, kind: 'removed', text: null };
    const media = DIRECT_MEDIA.exec(raw.trim());
    const kind = media ? KIND[media[1]!.toUpperCase()] ?? null : null;
    return kind ? { who, kind, text: null } : { who, kind: null, text: raw };
  }
  const kind = row.lastKind ? KIND[row.lastKind.toUpperCase()] ?? null : null;
  // A notice from the app (a join, a removed message) is nobody's words.
  const who = kind === 'notice' ? null : meId && row.lastAuthorId === meId ? 'you' : row.author;
  const text = kind && NO_CAPTION[kind] === raw.trim() ? null : raw;
  return { who, kind, text };
}

export interface ChatType {
  /** Drawn on (or as) the group's avatar. */
  icon: IconName;
  /** The badge's words as a translation key; null for a plain community (its tab already says so). */
  badgeKey: string | null;
  tone: BadgeTone;
}

/** Community and gaming-group chats that are a particular kind of group. */
const GROUP_KINDS = ['STUDY_GROUP', 'GUILD', 'TEAM'];

const SUBJECT_ICON: Record<string, IconName> = {
  COMMUNITY: 'users',
  GAMING_GROUP: 'gamepad-2',
  ACTIVITY: 'calendar-days',
  EVENT: 'ticket',
  GATHERING: 'mail',
  TOURNAMENT: 'trophy',
  GAMING_SESSION: 'gamepad-2',
  GAME_INVITE: 'gamepad-2',
  GAME_MATCH: 'trophy',
};

const SUBJECT_TONE: Record<string, BadgeTone> = { EVENT: 'gold', ACTIVITY: 'info' };

/**
 * How a group chat is told apart from a private one, from the chat's own type as the server
 * gives it: an icon for its avatar and, except for plain communities, a small badge
 * (Activity, Event, Invitation, Study group, Guild ...). Null for private chats.
 */
export function chatType(row: InboxRow): ChatType | null {
  if (row.kind !== 'group' || !row.subjectType) return null;
  const subject = row.subjectType;
  if (subject === 'COMMUNITY' || subject === 'GAMING_GROUP') {
    const kind = row.category && GROUP_KINDS.includes(row.category) ? row.category : null;
    return { icon: kind === 'GUILD' || kind === 'TEAM' ? 'gamepad-2' : SUBJECT_ICON[subject]!, badgeKey: kind ? `chats.kind.${kind}` : null, tone: 'neutral' };
  }
  return { icon: SUBJECT_ICON[subject] ?? 'users', badgeKey: `chats.badge.${subject}`, tone: SUBJECT_TONE[subject] ?? 'neutral' };
}
