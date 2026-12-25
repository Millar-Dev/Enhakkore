import type { EventDetail } from '@enhakkore/api-client';
import type { HolderTicket } from '@enhakkore/shared';
import { useQuery } from '@tanstack/react-query';
import { client } from '@/core/api';
import { eventRegistration } from './data';

/**
 * The section tabs on activity and event pages (Overview · Participants/Attendees ·
 * Chat · Recap/Updates), with the same endpoints as the website's ListingTabs:
 *
 * - GET  /experience-chats/subject?type=&id=          whether the viewer may open the chat
 * - GET  /experience-chats/subject/people?type=&id=   participants / attendees
 * - GET  /experience-chats/subject/updates?type=EVENT  the organiser's announcements
 * - POST /experience-chats/open                         opens (creates) the one chat
 * - POST /experience-chats/settings                     organiser chat settings
 * - POST /experience-chats/:id/members/:userId/(silence|role|remove)
 *
 * The server decides everything; these only choose what to show. Answers are
 * cached on the phone, so a page shows the last known state at once and
 * refreshes in the background.
 */

export type ListingKind = 'ACTIVITY' | 'EVENT';
export type ListingTab = 'overview' | 'people' | 'chat' | 'extra';

export interface ChatAccess {
  canOpen: boolean;
  conversationId: string | null;
  reason: 'REMOVED' | 'NOT_ATTENDING' | 'NOT_JOINED' | 'DISABLED' | null;
  history: boolean;
  enabled: boolean;
  canModerate: boolean;
  isOrganiser: boolean;
  lifecycle: string | null;
  readOnly: boolean;
  settings: { chatAccess?: string; chatAfterEnd?: string } | null;
}

export interface ListingPerson {
  id: string;
  name: string;
  avatarUrl: string | null;
  isOrganizer?: boolean;
  moderator?: boolean;
  removed?: boolean;
  silencedUntil?: string | null;
}

export interface ListingPeople {
  count: number;
  visible: boolean;
  conversationId?: string | null;
  items: ListingPerson[];
}

export interface ListingMessage {
  id: string;
  body: string;
  createdAt: string;
  kind?: string;
  author: { name: string };
}

export const listingKey = (kind: ListingKind, id: string) => ['listing', kind, id] as const;

const q = (kind: ListingKind, id: string) => `type=${kind}&id=${encodeURIComponent(id)}`;

export function useChatAccess(kind: ListingKind, id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...listingKey(kind, id ?? ''), 'access'],
    queryFn: () => client.get<ChatAccess>(`/experience-chats/subject?${q(kind, id!)}`),
    enabled: enabled && !!id,
  });
}

export function usePeople(kind: ListingKind, id: string, enabled = true) {
  return useQuery({
    queryKey: [...listingKey(kind, id), 'people'],
    queryFn: () => client.get<ListingPeople>(`/experience-chats/subject/people?${q(kind, id)}`),
    enabled,
  });
}

export function useUpdates(id: string, enabled = true) {
  return useQuery({
    queryKey: [...listingKey('EVENT', id), 'updates'],
    queryFn: () => client.get<{ items: ListingMessage[] }>(`/experience-chats/subject/updates?${q('EVENT', id)}`),
    enabled,
  });
}

export function useRecentMessages(conversationId: string | null) {
  return useQuery({
    queryKey: ['listing', 'recent', conversationId ?? ''],
    queryFn: () => client.get<{ items: ListingMessage[] }>(`/experience-chats/${encodeURIComponent(conversationId!)}/messages?limit=4`),
    enabled: !!conversationId,
  });
}

export const openListingChat = (kind: ListingKind, id: string) => client.post<{ id: string; removed?: boolean }>('/experience-chats/open', { subjectType: kind, subjectId: id });

export const saveChatSettings = (kind: ListingKind, id: string, change: { enabled?: boolean; chatAccess?: string; chatAfterEnd?: string }) =>
  client.post<Record<string, unknown>>('/experience-chats/settings', { subjectType: kind, subjectId: id, ...change });

export type PersonAction = 'restore' | 'mute' | 'unmute' | 'moderator' | 'member' | 'remove';

export function actOnPerson(conversationId: string, userId: string, action: PersonAction) {
  const base = `/experience-chats/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(userId)}`;
  if (action === 'remove' || action === 'restore') return client.post(`${base}/remove`, { restore: action === 'restore' });
  if (action === 'mute' || action === 'unmute') return client.post(`${base}/silence`, { minutes: action === 'mute' ? 24 * 60 : 0 });
  return client.post(`${base}/role`, { role: action === 'moderator' ? 'MODERATOR' : 'MEMBER' });
}

/** Chat shows only to people the server lets in (or who run it). */
export function showChatTab(access: ChatAccess | null | undefined): boolean {
  return !!access && (access.canOpen || access.canModerate);
}

export function listingTabs(access: ChatAccess | null | undefined): ListingTab[] {
  return ['overview', 'people', ...(showChatTab(access) ? (['chat'] as const) : []), 'extra'];
}

/** A tab that disappeared (chat access lost) falls back to Overview. */
export function currentTab(wanted: ListingTab, access: ChatAccess | null | undefined): ListingTab {
  return listingTabs(access).includes(wanted) ? wanted : 'overview';
}

/** The moderation buttons offered on a person, mirroring the website (the server checks each). */
export function personActions(person: ListingPerson, access: ChatAccess | null | undefined, people: ListingPeople | null | undefined): PersonAction[] {
  if (!access?.canModerate || !people?.conversationId || person.isOrganizer) return [];
  if (person.removed) return ['restore'];
  const out: PersonAction[] = [person.silencedUntil ? 'unmute' : 'mute'];
  if (access.isOrganiser || access.settings) out.push(person.moderator ? 'member' : 'moderator');
  out.push('remove');
  return out;
}

/** i18n key (under listing.chat) for the line under "Activity chat" / "Event chat". */
export function chatStatusKey(access: ChatAccess, kind: ListingKind): string {
  if (access.history) return 'history';
  if (!access.enabled) return 'off';
  if (access.readOnly) return 'readOnly';
  return kind === 'EVENT' ? 'forAttendees' : 'forParticipants';
}

/* --------------------------------- Events --------------------------------- */

type PaymentMethod = { name: string; provider: string | null; accountName: string | null; accountNumber: string | null; instructions: string | null };

export interface EventViewer {
  /** Repair 5 (P-5): when an unpaid hold ends (null when it does not lapse), and how to pay while the member owes. Older servers send neither. */
  registration: { status: string; reference: string; amountDue: number; currency?: string; holdExpiresAt?: string | null; paymentInstructions?: string | null; paymentMethods?: PaymentMethod[] } | null;
  isOrganiser: boolean;
}

/** `viewerTickets`: every purchase of this member, with what happened to it (older servers do not send it). */
export type EventWithViewer = EventDetail & { viewer?: EventViewer | null; viewerTickets?: HolderTicket[]; attendeesVisible?: boolean };

export type EventBarState = 'hosting' | 'registered' | 'paymentPending' | 'awaiting' | 'register' | 'external' | 'closed' | 'soldOut' | 'none';

/** What the bottom bar of an event says for the signed-in member (website's EventRegisterBar). */
export function eventBarState(e: EventWithViewer, now = Date.now()): EventBarState {
  const v = e.viewer;
  if (v?.isOrganiser) return 'hosting';
  const reg = v?.registration;
  if (reg?.status === 'CONFIRMED') return 'registered';
  if (reg) return reg.amountDue > 0 ? 'paymentPending' : 'awaiting';
  const mode = eventRegistration(e, now);
  if (mode === 'website') return availableTickets(e.tickets ?? []).length ? 'register' : 'soldOut';
  if (mode === 'external') return 'external';
  if (mode === 'closed') return 'closed';
  return e.status === 'SOLD_OUT' ? 'soldOut' : 'none';
}

type Ticket = NonNullable<EventDetail['tickets']>[number];

export const availableTickets = (tickets: Ticket[]) => tickets.filter((t) => t.remaining === null || t.remaining === undefined || t.remaining > 0);

/** Up to 20 per registration, and never more than are left. */
export function maxQuantity(ticket: Ticket | undefined): number {
  if (!ticket) return 1;
  const left = ticket.remaining ?? 20;
  return Math.max(1, Math.min(20, left));
}

export interface RegisterInput {
  ticketId: string;
  quantity: number;
  name: string;
  phone: string;
  email?: string;
  /** The price and currency the member was shown (repair 4 B5): the API refuses when the ticket's price is no longer this. */
  shownPrice?: number;
  shownCurrency?: string;
}

export interface RegisterResult {
  reference: string;
  status: string;
  chatId?: string | null;
  amountDue: number;
  currency: string;
  paymentInstructions: string | null;
  paymentMethods: PaymentMethod[];
  /** Repair 5 (P-5): when an unpaid hold ends, from the server, in the event's time zone. */
  holdExpiresAt?: string | null;
  timezone?: string;
}

/** POST /community/events/:slug/register, exactly as the website's form sends it. */
export const registerForEvent = (slug: string, input: RegisterInput) =>
  client.post<RegisterResult>(`/community/events/${encodeURIComponent(slug)}/register`, { ...input, email: input.email ?? '', website: '' });

/** The new price when the API refused a registration because the ticket's price changed (code price_changed), else null. */
export function priceChange(error: unknown): { ticketId: string; price: number; currency: string } | null {
  const e = error as { code?: string; details?: { ticketId?: unknown; price?: unknown; currency?: unknown } } | null;
  if (!e || e.code !== 'price_changed' || !e.details) return null;
  const { ticketId, price, currency } = e.details;
  return typeof ticketId === 'string' && typeof price === 'number' && typeof currency === 'string' ? { ticketId, price, currency } : null;
}

/** The register form's own checks, before anything is sent (the server checks again). */
export function registerProblem(input: { ticketId: string; name: string; phone: string; email: string }): 'ticket' | 'name' | 'phone' | 'email' | null {
  if (!input.ticketId) return 'ticket';
  if (input.name.trim().length < 2) return 'name';
  if (input.phone.replace(/\D/g, '').length < 7) return 'phone';
  if (input.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) return 'email';
  return null;
}

/* ---------------------------- Activity sessions ---------------------------- */

export interface ActivitySession {
  id: string;
  startsAt: string;
  meetingPoint: string | null;
  route: string | null;
  status: string;
  notice: string | null;
  registered: number;
  spacesLeft: number | null;
  past: boolean;
  viewerRegistered: boolean;
}

export interface ActivitySessions {
  upcoming: ActivitySession[];
  past: ActivitySession[];
  timezone: string;
}

export const sessionsKey = (slug: string) => ['activity', slug, 'sessions'] as const;

export function useActivitySessions(slug: string) {
  return useQuery({ queryKey: sessionsKey(slug), queryFn: () => client.get<ActivitySessions>(`/public/activities/${encodeURIComponent(slug)}/sessions`) });
}

export const registerSession = (id: string) => client.post(`/community/sessions/${encodeURIComponent(id)}/register`, {});
export const cancelSession = (id: string) => client.post(`/community/sessions/${encodeURIComponent(id)}/cancel`, {});

export type SessionButton = 'cancelled' | 'registered' | 'full' | 'register';

export function sessionButton(s: ActivitySession): SessionButton {
  if (s.status === 'CANCELLED') return 'cancelled';
  if (s.viewerRegistered) return 'registered';
  if (s.spacesLeft === 0) return 'full';
  return 'register';
}

/** ?tab= on a listing link (the website's names) → the tab to open. */
export function tabFromParam(raw: string | undefined | null): ListingTab {
  if (raw === 'chat') return 'chat';
  if (raw === 'participants' || raw === 'attendees' || raw === 'people') return 'people';
  if (raw === 'recap' || raw === 'updates') return 'extra';
  return 'overview';
}
