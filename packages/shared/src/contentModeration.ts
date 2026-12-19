/**
 * Content Moderation Control Centre — the fixed vocabulary shared by the API
 * and the admin dashboard.
 *
 * The categories are fixed in code so filters, reports and history stay
 * consistent; administrators switch each one on or off in the dashboard and
 * manage the words inside them, but do not invent new categories. The words
 * themselves are never listed here: they live in the database and are managed
 * from the dashboard.
 */

export const MODERATION_CATEGORIES = [
  { key: 'PROFANITY', label: 'Profanity and vulgar language' },
  { key: 'INSULTS', label: 'Insults and personal attacks' },
  { key: 'HATE', label: 'Hate speech and discriminatory language' },
  { key: 'THREATS', label: 'Threats and intimidation' },
  { key: 'SEXUAL_HARASSMENT', label: 'Sexual harassment' },
  { key: 'OTHER', label: 'Other abusive or offensive language' },
] as const;
export type ModerationCategory = (typeof MODERATION_CATEGORIES)[number]['key'];

export const MODERATION_LANGUAGES = [
  { key: 'EN', label: 'English' },
  { key: 'SW', label: 'Swahili' },
  { key: 'BOTH', label: 'Both' },
] as const;
export type ModerationLanguage = (typeof MODERATION_LANGUAGES)[number]['key'];

export const MODERATION_MATCH_TYPES = [
  {
    key: 'WORD',
    label: 'Whole word',
    description: 'Matches the word on its own. "idiot" matches "you idiot" but not "idiotically". The safest choice.',
  },
  {
    key: 'PHRASE',
    label: 'Phrase',
    description: 'Matches several words in a row, each as a whole word.',
  },
  {
    key: 'CONTAINS',
    label: 'Contains',
    description: 'Matches inside longer words too. Use rarely: it can flag innocent words that happen to contain the letters.',
  },
] as const;
export type ModerationMatchType = (typeof MODERATION_MATCH_TYPES)[number]['key'];

export const DEFAULT_MODERATION_MATCH_TYPE: ModerationMatchType = 'WORD';

export function isModerationCategory(value: unknown): value is ModerationCategory {
  return MODERATION_CATEGORIES.some((category) => category.key === value);
}

/* ------------------------------------------------------------------ */
/* Held posts (the review queue)                                       */
/* ------------------------------------------------------------------ */

/** The kinds of post that are screened and can be held. Chats are never here. */
export const HELD_POST_SURFACES = [
  { key: 'ANNOUNCEMENT', label: 'Announcement', noun: 'announcement' },
  { key: 'RECAP', label: 'Activity recap', noun: 'recap' },
  { key: 'RECAP_COMMENT', label: 'Recap comment', noun: 'comment' },
  { key: 'TRIP_REVIEW', label: 'Trip review', noun: 'trip review' },
  { key: 'GROUP_RESOURCE', label: 'Group resource', noun: 'group resource' },
] as const;
export type HeldPostSurface = (typeof HELD_POST_SURFACES)[number]['key'];

export const HELD_POST_STATUSES = [
  { key: 'PENDING', label: 'Waiting for review' },
  { key: 'APPROVED', label: 'Published' },
  { key: 'REJECTED', label: 'Not published' },
  { key: 'WITHDRAWN', label: 'Withdrawn' },
] as const;
export type HeldPostStatus = (typeof HELD_POST_STATUSES)[number]['key'];

/** Why a moderator did not publish a post. The author sees the reason, never the matched word. */
export const HELD_POST_REJECT_REASONS = [
  { key: 'ABUSIVE', label: 'Abusive or offensive language' },
  { key: 'HARASSMENT', label: 'Insults or harassment of a person' },
  { key: 'HATE', label: 'Hate or discrimination' },
  { key: 'THREATS', label: 'Threats or intimidation' },
  { key: 'SEXUAL', label: 'Sexual harassment' },
  { key: 'SPAM', label: 'Spam or a scam' },
  { key: 'OTHER', label: 'Breaks the community guidelines' },
] as const;
export type HeldPostRejectReason = (typeof HELD_POST_REJECT_REASONS)[number]['key'];

export function heldPostNoun(surface: string): string {
  return HELD_POST_SURFACES.find((s) => s.key === surface)?.noun ?? 'post';
}

export function heldPostReasonLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return HELD_POST_REJECT_REASONS.find((r) => r.key === reason)?.label ?? null;
}

/**
 * What the author is told about their own held post, the same words on the
 * website, in the app and in notifications. Never the matched word.
 */
export function heldPostStatusMessage(input: { surface: string; status: string; reason?: string | null }): { title: string; message: string; tone: 'waiting' | 'success' | 'declined' | 'neutral' } {
  const noun = heldPostNoun(input.surface);
  switch (input.status) {
    case 'APPROVED':
      return { title: 'Published', message: `A moderator reviewed your ${noun} and it is now live.`, tone: 'success' };
    case 'REJECTED': {
      const why = heldPostReasonLabel(input.reason);
      return { title: 'Not published', message: `Your ${noun} was not published${why ? `: ${why.charAt(0).toLowerCase()}${why.slice(1)}` : ' because it breaks the community guidelines'}. You can write it again without that language.`, tone: 'declined' };
    }
    case 'WITHDRAWN':
      return { title: 'Withdrawn', message: `You withdrew this ${noun}. It was not published.`, tone: 'neutral' };
    default:
      return { title: 'Waiting for review', message: `Your ${noun} is waiting for a moderator to review it. It will appear once it is approved.`, tone: 'waiting' };
  }
}

/** The reply a posting endpoint sends (HTTP 202) instead of the post when it is held. */
export interface HeldPostReply {
  held: true;
  holdId: string;
  status: HeldPostStatus;
  surface: HeldPostSurface;
  title: string;
  message: string;
}

export function isHeldPostReply(value: unknown): value is HeldPostReply {
  return !!value && typeof value === 'object' && (value as { held?: unknown }).held === true && typeof (value as { holdId?: unknown }).holdId === 'string';
}

/** One of the author's own held posts (GET /me/held-posts). Never the matched word or a moderator's note. */
export interface MyHeldPost {
  id: string;
  surface: HeldPostSurface;
  surfaceLabel: string;
  status: HeldPostStatus;
  statusTitle: string;
  message: string;
  tone: 'waiting' | 'success' | 'declined' | 'neutral';
  createdAt: string;
  decidedAt: string | null;
  context: { label: string; kind: string; link: string | null };
  content: { fields: { key: string; label: string; text: string }[]; details: Record<string, unknown> };
  /** Only once a moderator has not published it: the category names, not the word. */
  categories: string[];
  reasonLabel: string | null;
  publishedLink: string | null;
  canWithdraw: boolean;
}

export interface MyHeldPostsPage {
  items: MyHeldPost[];
  /** How many are still waiting for a moderator. */
  pending: number;
}
