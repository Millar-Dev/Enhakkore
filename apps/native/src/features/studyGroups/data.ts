import type { RsvpStatus, StudyGroupDetail, StudySession } from '@enhakkore/api-client';

export const studyGroupKey = (slug: string) => ['studyGroup', slug] as const;
export const STUDY_TABS = ['mine', 'discover'] as const;
export type StudyTab = (typeof STUDY_TABS)[number];
export const RSVP_OPTIONS: RsvpStatus[] = ['GOING', 'MAYBE', 'NOT_GOING'];

/** What the main button on a study group page does for this viewer. */
export type JoinAction = 'member' | 'pending' | 'join' | 'request' | 'password' | 'closed' | 'removed';

export function joinAction(detail: Pick<StudyGroupDetail, 'community' | 'viewer'>): JoinAction {
  const v = detail.viewer;
  if (v?.isMember || v?.status === 'ACTIVE') return 'member';
  if (v?.status === 'PENDING') return 'pending';
  if (detail.community.restricted) return 'closed';
  switch (detail.community.accessType) {
    case 'APPROVAL':
      return 'request';
    case 'PRIVATE':
      // A private group without a password is joined only with an invitation link.
      return detail.community.hasPassword ? 'password' : 'closed';
    case 'PAID':
      return 'closed';
    default:
      return 'join';
  }
}

/** Admins and moderators manage the group (members, requests, sessions) on the website. */
export const canManage = (role: string | null | undefined) => role === 'ADMIN' || role === 'MODERATOR';

/** i18n key for how the group meets. */
export function modeKey(mode: string | null | undefined): string | null {
  if (mode === 'IN_PERSON') return 'studyGroups.mode.inPerson';
  if (mode === 'ONLINE') return 'studyGroups.mode.online';
  if (mode === 'BOTH') return 'studyGroups.mode.both';
  return null;
}

export function sessionModeKey(mode: StudySession['mode']): string {
  return mode === 'PHYSICAL' ? 'studyGroups.mode.inPerson' : mode === 'HYBRID' ? 'studyGroups.mode.both' : 'studyGroups.mode.online';
}

/** "Tue 12 Dec, 18:00 – 19:30" in the member's language. */
export function sessionWhen(s: Pick<StudySession, 'startsAt' | 'endsAt'>, locale: string): string {
  const start = new Date(s.startsAt);
  const day = start.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const time = (d: Date) => d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (!s.endsAt) return `${day}, ${time(start)}`;
  const end = new Date(s.endsAt);
  const sameDay = end.toDateString() === start.toDateString();
  return sameDay ? `${day}, ${time(start)} – ${time(end)}` : `${day}, ${time(start)} – ${end.toLocaleDateString(locale, { day: 'numeric', month: 'short' })} ${time(end)}`;
}

/** "Maths · Calculus" from subject and topic, skipping what is missing. */
export const subjectLine = (c: { subject?: string | null; topic?: string | null }) => [c.subject, c.topic].filter(Boolean).join(' · ');

/** A link a member shares must look like a web address before it is sent. */
export function cleanUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  try {
    const u = new URL(withScheme);
    return u.hostname.includes('.') ? u.toString() : null;
  } catch {
    return null;
  }
}
