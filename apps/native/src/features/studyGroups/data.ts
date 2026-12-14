import type { RsvpStatus, StudyGroupDetail, StudySession } from '@enhakkore/api-client';
import { client } from '@/core/api';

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

/** Admins and moderators manage the group (requests, invitations, sessions) in the app: ManageStudyGroupScreen. */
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

/** Only the group admin changes who can join and the password (the server checks). */
export const isAdmin = (role: string | null | undefined) => role === 'ADMIN';

/* ------------------------------- Creating ------------------------------- */

export type StudyAccess = 'open' | 'approval' | 'private';
export type StudyMode = 'ONLINE' | 'IN_PERSON' | 'BOTH';

export interface NewStudyGroup {
  name: string;
  subject: string;
  topic: string;
  course: string;
  institution: string;
  objectives: string;
  summary: string;
  description: string;
  tags: string;
  country: string;
  city: string;
  mode: StudyMode;
  schedule: string;
  access: StudyAccess;
  password: string;
  rules: string;
  coverImage: string;
  contactName: string;
  contactPhone: string;
}

export const NEW_STEPS = ['what', 'about', 'meet', 'access', 'contact'] as const;
export type NewStep = (typeof NEW_STEPS)[number];

/** The first thing to fix, by step, with the server's own limits (it checks again). */
export function newGroupProblem(f: NewStudyGroup): { step: NewStep; key: string } | null {
  if (f.name.trim().length < 4) return { step: 'what', key: 'name' };
  if (!f.subject.trim()) return { step: 'what', key: 'subject' };
  if (f.description.trim().length < 20) return { step: 'about', key: 'description' };
  if (f.access === 'private' && f.password && f.password.length < 6) return { step: 'access', key: 'password' };
  if (f.contactName.trim().length < 2) return { step: 'contact', key: 'contactName' };
  if (f.contactPhone.trim().length < 7) return { step: 'contact', key: 'contactPhone' };
  return null;
}

/** The body POST /community/groups expects, exactly as the website's form sends it. */
export function newGroupBody(f: NewStudyGroup) {
  return {
    kind: 'STUDY_GROUP' as const,
    name: f.name.trim(),
    summary: f.summary.trim(),
    description: f.description.trim(),
    subject: f.subject.trim(),
    topic: f.topic.trim(),
    course: f.course.trim(),
    institution: f.institution.trim(),
    objectives: f.objectives.trim(),
    tags: f.tags.split(',').map((tag) => tag.trim()).filter(Boolean).slice(0, 15).map((tag) => tag.slice(0, 40)),
    country: f.country.trim(),
    city: f.city.trim(),
    mode: f.mode,
    visibility: f.access === 'private' ? ('PRIVATE' as const) : ('PUBLIC' as const),
    joinMode: f.access === 'approval' ? ('APPROVAL' as const) : ('INSTANT' as const),
    password: f.access === 'private' ? f.password : '',
    schedule: f.schedule.trim(),
    rules: f.rules.trim(),
    coverImage: f.coverImage,
    contactName: f.contactName.trim(),
    contactPhone: f.contactPhone.trim(),
  };
}

export const createStudyGroup = (f: NewStudyGroup) => client.post<{ slug: string; id: string }>('/community/groups', newGroupBody(f));

/* ------------------------------- Managing ------------------------------- */

export interface GroupInvite { id: string; createdAt: string; expiresAt: string | null; maxUses: number | null; uses: number; active: boolean }

const g = (slug: string) => `/community/groups/${encodeURIComponent(slug)}`;
export const studyManage = {
  invites: (slug: string) => client.get<{ hasPassword: boolean; items: GroupInvite[] }>(`${g(slug)}/invites`),
  newInvite: (slug: string, input: { days: number; maxUses?: number | null }) => client.post<{ link: string; token: string }>(`${g(slug)}/invites`, input),
  revokeInvite: (slug: string, id: string) => client.delete<{ ok: true }>(`${g(slug)}/invites/${encodeURIComponent(id)}`),
  setPassword: (slug: string, password: string | null) => client.put<{ ok: true; hasPassword: boolean }>(`${g(slug)}/password`, { password }),
  setAccess: (slug: string, access: StudyAccess, password?: string) =>
    client.put<{ ok: true }>(`${g(slug)}/visibility`, { visibility: access === 'private' ? 'PRIVATE' : 'PUBLIC', joinMode: access === 'approval' ? 'APPROVAL' : 'INSTANT', ...(password ? { password } : {}) }),
  addSession: (slug: string, input: { title: string; description?: string; mode: StudySession['mode']; startsAt: string; endsAt?: string; location?: string; link?: string }) => client.post<{ id: string }>(`${g(slug)}/sessions`, input),
  cancelSession: (slug: string, id: string) => client.delete<{ ok: true }>(`${g(slug)}/sessions/${encodeURIComponent(id)}`),
};

/** The group's current access as one of the three choices. */
export function accessOf(accessType: string | null | undefined): StudyAccess {
  return accessType === 'PRIVATE' ? 'private' : accessType === 'APPROVAL' ? 'approval' : 'open';
}

/** Days to offer when planning a session: today and the next 13, as Date at local midnight. */
export function planDays(now = new Date(), count = 14): Date[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Array.from({ length: count }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

/** Start times every 30 minutes from 06:00 to 22:00, as "HH:MM". */
export const PLAN_TIMES: readonly string[] = Array.from({ length: 33 }, (_, i) => {
  const minutes = 6 * 60 + i * 30;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
});

export const PLAN_DURATIONS: readonly number[] = [30, 60, 90, 120, 180];

/** Start and end (ISO) for a day, "HH:MM" and a length in minutes, in the phone's time zone. */
export function sessionTimes(day: Date, time: string, minutes: number): { startsAt: string; endsAt: string } {
  const [h, m] = time.split(':').map(Number);
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h ?? 0, m ?? 0);
  return { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + minutes * 60_000).toISOString() };
}

/** What still blocks planning a session (the server checks the same). */
export function sessionProblem(input: { title: string; mode: StudySession['mode']; location: string; link: string; startsAt: string }, now = Date.now()): 'title' | 'past' | 'location' | 'link' | null {
  if (input.title.trim().length < 3) return 'title';
  if (new Date(input.startsAt).getTime() < now - 60_000) return 'past';
  if (input.mode !== 'ONLINE' && !input.location.trim()) return 'location';
  if (input.mode !== 'PHYSICAL' && !cleanUrl(input.link)) return 'link';
  return null;
}
