import type { ScannedPass } from '@enhakkore/api-client';
import { useQuery } from '@tanstack/react-query';
import { client } from '@/core/api';

/**
 * The organiser dashboard and the per-listing manage screen: the website's
 * /account/host, /account/hosting and /account/host/activities/[id] pages,
 * on the same endpoints (/host/overview, /community/hosting,
 * /host/activities/:id…). The server decides who may manage what; this file
 * only shapes rows and picks which buttons to offer for a state.
 */

export interface Person { id: string; name: string; username: string | null; avatarUrl: string | null }

export interface HostOverview {
  organiser: { approvedSections: string[]; application: string | null };
  totals: { activities: number; live: number; waiting: number; participants: number; checkedIn: number };
  activities: { id: string; slug: string; title: string; status: string; scheduleType: string; coverImage: string | null; startsAt: string | null; capacity: number | null; approved: number; waiting: number; checkedIn: number; reviewNotes: string | null }[];
  events: { id: string; slug: string; title: string; status: string; startsAt: string; poster: string | null; registrations: number }[];
  trips: { id: string; slug: string; title: string; status: string; image: string | null; bookings: number }[];
  gaming: { kind: string; id: string; title: string; status: string; startsAt: string | null; count: number; href: string }[];
  groups: { id: string; slug: string; name: string; kind: string; status: string; role: string; members: number; coverImage?: string | null }[];
}

/** /community/hosting: every activity this member organises, with who asked to join. */
export interface HostedRequests {
  id: string;
  slug: string;
  title: string;
  status: string;
  startsAt: string | null;
  capacity: number | null;
  spotsTaken: number;
  participants: { id: string; status: string; message: string | null; user: { id: string; name: string; avatarUrl: string | null; city: string | null } }[];
}

export interface ActivityDetail {
  activity: {
    id: string; slug: string; title: string; status: string; scheduleType: string; recurrence: string | null; startsAt: string | null; endsAt: string | null;
    meetingPoint: string | null; capacity: number | null; spotsTaken: number; verification: string; description: string; summary: string | null;
    reviewNotes: string | null; joinMode?: string; chatEnabled?: boolean; coverImage?: string | null;
  };
  sessions: { id: string; startsAt: string; endsAt: string | null; meetingPoint: string | null; status: string; notice: string | null; capacity: number | null; registered: { id: string; attended: boolean; user: Person }[] }[];
  participants: { id: string; status: string; message: string | null; createdAt: string; checkedInAt: string | null; attendedAt?: string | null; user: Person }[];
}

export const hostingKeys = {
  overview: ['account', 'hosting', 'overview'] as const,
  requests: ['account', 'hosting', 'requests'] as const,
  activity: (id: string) => ['account', 'hosting', 'activity', id] as const,
  attendees: (type: string, id: string) => ['account', 'hosting', 'attendees', type, id] as const,
};

export function useHostOverview() {
  return useQuery({ queryKey: hostingKeys.overview, queryFn: () => client.get<HostOverview>('/host/overview') });
}
export function useHostedRequests() {
  return useQuery({ queryKey: hostingKeys.requests, queryFn: () => client.get<HostedRequests[]>('/community/hosting') });
}
export function useActivityDetail(id: string) {
  return useQuery({ queryKey: hostingKeys.activity(id), queryFn: () => client.get<ActivityDetail>(`/host/activities/${encodeURIComponent(id)}`), enabled: !!id });
}
export function useAttendees(type: 'EVENT' | 'ACTIVITY', id: string, enabled = true) {
  return useQuery({
    queryKey: hostingKeys.attendees(type, id),
    queryFn: () => client.get<{ counts: { total: number; checkedIn: number; cancelled: number }; items: ScannedPass[] }>(`/passes/listing/${type}/${encodeURIComponent(id)}`),
    enabled: !!id && enabled,
  });
}

/* ------------------------------- Pure rules ------------------------------- */

export type ManageKind = 'activity' | 'event';
export const isManageKind = (kind: unknown): kind is ManageKind => kind === 'activity' || kind === 'event';

/** The route contract other screens link to ("Manage" on an activity or event page). */
export const manageRoute = (kind: ManageKind, id: string) => `/account/hosting/${kind}/${encodeURIComponent(id)}`;

export type LifecycleAction = 'publish' | 'unpublish' | 'pause' | 'resume' | 'complete' | 'cancel';
export interface ActionSpec { action: LifecycleAction; tone: 'primary' | 'secondary' | 'danger'; confirm: boolean; reason: boolean }

/** What the organiser can do from each state: the same table as the website (and the server's LIFECYCLE). */
export function lifecycleActions(status: string): ActionSpec[] {
  const spec = (action: LifecycleAction, tone: ActionSpec['tone'], confirm = false): ActionSpec => ({ action, tone, confirm, reason: action === 'cancel' || action === 'pause' });
  switch (status) {
    case 'DRAFT':
      return [spec('publish', 'primary'), spec('cancel', 'secondary', true)];
    case 'PUBLISHED':
      return [spec('pause', 'secondary'), spec('complete', 'secondary', true), spec('unpublish', 'secondary'), spec('cancel', 'danger', true)];
    case 'FULL':
      return [spec('pause', 'secondary'), spec('complete', 'secondary', true), spec('cancel', 'danger', true)];
    case 'PAUSED':
      return [spec('resume', 'primary'), spec('cancel', 'danger', true)];
    case 'PENDING_REVIEW':
      return [spec('cancel', 'secondary', true)];
    default:
      return [];
  }
}

export type Decision = 'APPROVED' | 'WAITLIST' | 'DECLINED';

/** Answers offered for one request: as on the website's Participants tab. */
export function decisionsFor(status: string): Decision[] {
  if (status === 'REQUESTED') return ['APPROVED', 'WAITLIST', 'DECLINED'];
  if (status === 'WAITLIST') return ['APPROVED', 'DECLINED'];
  return [];
}

/** Requests still waiting for the organiser across every hosted activity, oldest first. */
export function pendingRequests(rows: HostedRequests[] | undefined) {
  return (rows ?? []).flatMap((activity) => activity.participants.filter((p) => p.status === 'REQUESTED' || p.status === 'WAITLIST').map((p) => ({ ...p, activity: { id: activity.id, title: activity.title } })));
}

/** Dates still worth showing: anything that has not ended more than three hours ago. */
export function upcomingSessions<T extends { startsAt: string }>(sessions: T[], now = Date.now()): T[] {
  return sessions.filter((s) => new Date(s.startsAt).getTime() > now - 3 * 3600_000);
}

export function peopleCount(detail: ActivityDetail | undefined): number {
  if (!detail) return 0;
  return detail.participants.length + detail.sessions.reduce((n, s) => n + s.registered.length, 0);
}

/** "@asha" when there is a username, otherwise the name. */
export const who = (p: Pick<Person, 'name' | 'username'>) => (p.username ? `@${p.username}` : p.name);

/** The edit form: what changed only, as the server expects (capacity null = no limit). */
export interface ActivityEdit { title: string; summary: string; description: string; meetingPoint: string; capacity: number | null; notice: string }
export function editFrom(a: ActivityDetail['activity']): ActivityEdit {
  return { title: a.title, summary: a.summary ?? '', description: a.description ?? '', meetingPoint: a.meetingPoint ?? '', capacity: a.capacity, notice: '' };
}
export function editPatch(a: ActivityDetail['activity'], form: ActivityEdit): Record<string, unknown> {
  const before = editFrom(a);
  const patch: Record<string, unknown> = {};
  for (const key of ['title', 'summary', 'description', 'meetingPoint'] as const) {
    const value = form[key].trim();
    if (value !== before[key]) patch[key] = value;
  }
  if (form.capacity !== before.capacity) patch.capacity = form.capacity;
  if (Object.keys(patch).length && form.notice.trim()) patch.notice = form.notice.trim();
  return patch;
}
/** The server's rules for the edit form, checked first so the sheet can say what to fix. */
export function editProblem(form: ActivityEdit, spotsTaken: number): 'title' | 'description' | 'capacity' | null {
  if (form.title.trim().length < 4) return 'title';
  if (form.description.trim().length < 20) return 'description';
  if (form.capacity !== null && form.capacity < Math.max(1, spotsTaken)) return 'capacity';
  return null;
}

/** A local date and time picked on the phone ("2026-12-20", "18:30") as the ISO time the API stores. */
export function localIso(day: string, time: string): string | null {
  const [y, m, d] = day.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  if (!y || !m || !d || h === undefined || min === undefined || Number.isNaN(h) || Number.isNaN(min)) return null;
  const date = new Date(y, m - 1, d, h, min);
  return Number.isNaN(+date) ? null : date.toISOString();
}

/** Status pill colours shared by the dashboard and the manage screen. */
export function statusTone(status: string): 'success' | 'default' | 'muted' | 'danger' {
  if (['PUBLISHED', 'FULL', 'APPROVED', 'CONFIRMED', 'ACTIVE', 'CHECKED_IN'].includes(status)) return 'success';
  if (['CANCELLED', 'REJECTED', 'DECLINED', 'SUSPENDED'].includes(status)) return 'danger';
  if (['DRAFT', 'ARCHIVED', 'COMPLETED'].includes(status)) return 'muted';
  return 'default';
}

export type HostingTab = 'requests' | 'activities' | 'events' | 'trips' | 'gaming' | 'groups';

/** Which sections to show: requests and activities always, the rest only when there is something in them. */
export function hostingTabs(data: HostOverview | undefined, waiting: number): { key: HostingTab; count: number | null }[] {
  const all: { key: HostingTab; count: number | null }[] = [
    { key: 'requests', count: waiting },
    { key: 'activities', count: data ? data.activities.length : null },
    { key: 'events', count: data ? data.events.length : null },
    { key: 'trips', count: data ? data.trips.length : null },
    { key: 'gaming', count: data ? data.gaming.length : null },
    { key: 'groups', count: data ? data.groups.length : null },
  ];
  return all.filter((tab) => tab.key === 'requests' || tab.key === 'activities' || (tab.count ?? 0) > 0);
}
