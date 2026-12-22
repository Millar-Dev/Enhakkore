import type { NotificationItem, NotificationPage, NotificationTab } from '@enhakkore/api-client';
import type { PublicUser } from '@enhakkore/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';

/**
 * My Account data: the same endpoints the website's Account Centre uses
 * (/me/notifications, PATCH /me, /me/delete-account), so a change made on the
 * phone shows on the website and the other way round.
 */

export const NOTIFICATION_TABS: readonly NotificationTab[] = ['all', 'unread', 'messages', 'requests', 'updates', 'archived'];
export const NOTIFICATION_PAGE = 30;

export const notificationsKey = (tab?: NotificationTab) => (tab ? ['me', 'notifications', tab] : ['me', 'notifications']);

export function useNotifications(tab: NotificationTab) {
  return useInfiniteQuery({
    queryKey: notificationsKey(tab),
    queryFn: ({ pageParam }) => api.me.notifications({ tab, limit: NOTIFICATION_PAGE, before: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: NotificationPage) => nextBefore(last),
  });
}

/** Where the next page starts: the oldest notification shown, if the server has more. */
export function nextBefore(page: NotificationPage | null | undefined): string | undefined {
  const items = page?.items ?? [];
  return page?.hasMore && items.length ? items[items.length - 1]!.createdAt : undefined;
}

/** Unread counts for the menu and the tabs. Only real numbers; nothing shows until they arrive. */
export function useUnreadCounts() {
  return useQuery({
    queryKey: [...notificationsKey(), 'counts'],
    queryFn: () => api.me.notifications({ tab: 'unread', limit: 1 }).then((page) => page.counts),
  });
}

export function countFor(tab: NotificationTab, counts: NotificationPage['counts'] | undefined): number {
  if (!counts) return 0;
  if (tab === 'unread') return counts.unread;
  if (tab === 'messages' || tab === 'requests' || tab === 'updates') return counts[tab];
  return 0;
}

/** Notifications store website paths ("/account/requests"); turn them into full addresses for openLink. */
export function absoluteLink(link: string | null): string | null {
  if (!link) return null;
  if (/^https?:\/\//i.test(link)) return link;
  if (link.startsWith('/') && !link.startsWith('//')) return `${WEBSITE_URL}${link}`;
  return null;
}

export function iconFor(item: Pick<NotificationItem, 'category' | 'type'>): 'chatbubble-ellipses-outline' | 'mail-unread-outline' | 'notifications-outline' {
  if (item.category === 'MESSAGES') return 'chatbubble-ellipses-outline';
  if (item.category === 'REQUESTS') return 'mail-unread-outline';
  return 'notifications-outline';
}

/** Push and email switches as saved on the account. Push is on and email off unless the member changed them. */
export function channelsOf(user: PublicUser | null): { push: boolean; email: boolean } {
  const saved = user?.notificationPrefs?.channels ?? {};
  return { push: saved.push !== false, email: saved.email === true };
}

export const USERNAME = /^[a-z0-9_.]{3,20}$/;

/** A real calendar date written YYYY-MM-DD, not in the future. The server checks the age rules. */
export function validDob(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d && date.getTime() <= Date.now();
}

/** Typing help: digits only, with the dashes put in as the member types (20010724 → 2001-07-24). */
export function formatDobInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 4) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
}

export interface ProfileForm {
  name: string;
  username: string;
  headline: string;
  bio: string;
  city: string;
  /** YYYY-MM-DD, or empty when none is saved. */
  dob: string;
  hidden: boolean;
}

export function formFrom(user: PublicUser | null): ProfileForm {
  return {
    name: user?.name ?? '',
    username: user?.username ?? '',
    headline: user?.headline ?? '',
    bio: user?.bio ?? '',
    city: user?.city ?? '',
    dob: user?.dateOfBirth ? String(user.dateOfBirth).slice(0, 10) : '',
    hidden: user?.profileVisibility === 'HIDDEN',
  };
}

/** Only what changed is sent, so saving never overwrites something edited on the website meanwhile. */
export function changesOf(user: PublicUser | null, form: ProfileForm) {
  const before = formFrom(user);
  const patch: Record<string, string> = {};
  const name = form.name.trim();
  if (name !== before.name) patch.name = name;
  const username = form.username.trim().toLowerCase();
  if (username && username !== before.username) patch.username = username;
  for (const key of ['headline', 'bio', 'city'] as const) {
    const value = form[key].trim();
    if (value !== before[key]) patch[key] = value;
  }
  // A date of birth can be added once, never changed or cleared here: once saved, corrections go
  // through a request the safety team reviews (POST /me/date-of-birth/correction).
  const dob = form.dob.trim();
  if (dob && !before.dob) patch.dateOfBirth = dob;
  if (form.hidden !== before.hidden) patch.profileVisibility = form.hidden ? 'HIDDEN' : 'MEMBERS';
  return patch;
}

/**
 * The rest of the website's profile form: photo, cover, country, private
 * phone and interests. Kept apart from ProfileForm so each part only sends
 * what changed.
 */
export interface ProfileExtras {
  avatarUrl: string;
  coverImage: string;
  country: string;
  phone: string;
  interests: string[];
}

export function extrasFrom(user: PublicUser | null): ProfileExtras {
  return { avatarUrl: user?.avatarUrl ?? '', coverImage: user?.coverImage ?? '', country: user?.country ?? '', phone: user?.phone ?? '', interests: [...(user?.interests ?? [])] };
}

export function extrasChanges(user: PublicUser | null, form: ProfileExtras): Record<string, string | string[]> {
  const before = extrasFrom(user);
  const patch: Record<string, string | string[]> = {};
  for (const key of ['avatarUrl', 'coverImage', 'country', 'phone'] as const) {
    const value = form[key].trim();
    if (value !== before[key]) patch[key] = value;
  }
  const same = before.interests.length === form.interests.length && before.interests.every((tag, i) => tag === form.interests[i]);
  if (!same) patch.interests = form.interests;
  return patch;
}

/** Adds or removes one interest; a custom one is trimmed, kept to 60 characters and never doubled (any case). */
export function toggleInterest(list: string[], tag: string): string[] {
  const clean = tag.trim().slice(0, 60);
  if (!clean) return list;
  const has = list.find((x) => x.toLowerCase() === clean.toLowerCase());
  if (has) return list.filter((x) => x !== has);
  return list.length >= 80 ? list : [...list, clean];
}

/** Suggested interests first, then the member's own ones that are not in the list. */
export function interestChoices(suggested: readonly string[], chosen: string[]): string[] {
  const lower = new Set(suggested.map((s) => s.toLowerCase()));
  return [...suggested, ...chosen.filter((c) => !lower.has(c.toLowerCase()))];
}

/** The Account Centre menu, in the website's groups. Every item opens a phone screen. */
export interface MenuItem {
  key: string;
  icon: string;
  app: string;
  /** The website page it matches (for reference; the app never opens it). */
  web?: string;
  danger?: boolean;
}

export function menuFor(user: PublicUser | null): { key: string; items: MenuItem[] }[] {
  return [
    {
      key: 'bookings',
      items: [
        { key: 'reservations', icon: 'restaurant-outline', app: '/account/reservations', web: '/account/reservations' },
        { key: 'requests', icon: 'mail-outline', app: '/account/requests', web: '/account/requests' },
        { key: 'trips', icon: 'compass-outline', app: '/account/trips', web: '/account/trips' },
        { key: 'payments', icon: 'card-outline', app: '/account/payments', web: '/account/payments' },
        { key: 'passes', icon: 'ticket-outline', app: '/account/passes', web: '/account/passes' },
        { key: 'saved', icon: 'heart-outline', app: '/account/saved', web: '/account/saved' },
      ],
    },
    { key: 'gaming', items: [{ key: 'gamingHub', icon: 'game-controller-outline', web: '/experiences/gaming', app: '/gaming' }] },
    {
      key: 'experiences',
      items: [
        { key: 'myExperiences', icon: 'list-outline', app: '/account/experiences', web: '/account/experiences' },
        { key: 'studyGroups', icon: 'book-outline', web: '/account/study-groups', app: '/study-groups' },
      ],
    },
    {
      key: 'notifications',
      items: [
        { key: 'notifications', icon: 'notifications-outline', app: '/account/notifications' },
        { key: 'heldPosts', icon: 'hourglass-outline', app: '/account/held-posts', web: '/account/held-posts' },
      ],
    },
    {
      key: 'nearby',
      items: [
        { key: 'friends', icon: 'people-outline', app: '/account/friends' },
        { key: 'nearby', icon: 'location-outline', app: '/nearby' },
      ],
    },
    {
      key: 'host',
      items: [
        { key: 'host', icon: 'flag-outline', app: '/host', web: '/account/host' },
        { key: 'hosting', icon: 'folder-open-outline', app: '/account/hosting', web: '/account/hosting' },
        { key: 'scanner', icon: 'qr-code-outline', web: '/account/scanner', app: '/account/scanner' },
      ],
    },
    {
      key: 'profile',
      items: [
        ...(user?.username ? [{ key: 'publicProfile', icon: 'id-card-outline', app: `/members/${encodeURIComponent(user.username)}` }] : []),
        { key: 'editProfile', icon: 'create-outline', app: '/account/profile' },
        { key: 'privacy', icon: 'shield-checkmark-outline', app: '/account/privacy', web: '/account/profile#privacy' },
        { key: 'settings', icon: 'settings-outline', app: '/account/settings' },
        { key: 'legal', icon: 'document-text-outline', app: '/legal' },
        { key: 'nia', icon: 'sparkles-outline', app: '/nia' },
        { key: 'help', icon: 'help-circle-outline', app: '/account/help', web: '/faq' },
        { key: 'delete', icon: 'trash-outline', app: '/account/delete', danger: true },
      ],
    },
  ];
}

/** The word typed to confirm, as on the website. Kept in English there and here so both accept the same. */
export const CONFIRM_WORD = 'DELETE';

export function canDelete(password: string, typed: string): boolean {
  return password.length > 0 && typed.trim() === CONFIRM_WORD;
}

/** The member's date-of-birth status (GET /me/date-of-birth). */
export interface DobStatus {
  dateOfBirth: string | null;
  locked: boolean;
  ageCategory: 'UNDER16' | 'SIXTEEN_PLUS' | 'UNKNOWN';
  request: { id: string; requestedDob: string; reason: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; note: string | null; createdAt: string; reviewedAt: string | null } | null;
  discoveryPausedUntil: string | null;
}

/** Whether a date of birth is saved and so locked: set once, then only corrected through a reviewed request. */
export function dobLocked(user: PublicUser | null, status?: DobStatus | null): boolean {
  if (status) return status.locked;
  return !!user?.dateOfBirth;
}
