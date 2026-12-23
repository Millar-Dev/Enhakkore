import type { HolderTicket, MoneyBack } from '@enhakkore/shared';
import { appRouteFor, isEnhakkoreUrl, PROFILE_FIELDS, type PublicUser } from '@enhakkore/shared';
import { useQuery } from '@tanstack/react-query';
import { client } from '@/core/api';
import { isReady, keepActivity } from '@/core/links';

/**
 * My Account records that used to open the website: trip payments, the
 * wishlist, My experiences, privacy and help. The same endpoints the website
 * pages read (/account/payments, /community/saved, /community/wishlists,
 * /community/my-experiences, PATCH /me), so both always show the same.
 *
 * Every list is a cached query: the last copy shows at once (also offline)
 * and is refreshed in the background.
 */

/* --------------------------------- Links --------------------------------- */

/**
 * Website pages of My Account and the app screens that now do their job.
 * Used until packages/shared lists them in APP_LINK_RULES (shared wins once
 * it does), so old notifications and links already land on the app screen.
 */
export const ACCOUNT_LINKS: readonly { web: string; app: string }[] = [
  { web: '/account/payments', app: '/account/payments' },
  { web: '/account/saved', app: '/account/saved' },
  { web: '/account/experiences', app: '/account/experiences' },
  { web: '/account/hosting', app: '/account/hosting' },
  { web: '/account/host', app: '/account/hosting' },
  { web: '/account/host/new', app: '/host' },
  { web: '/account/host/activities/:id', app: '/account/hosting/activity/:id' },
  { web: '/faq', app: '/account/help' },
  { web: '/contact', app: '/account/help' },
];

const SEGMENT = /^[A-Za-z0-9._~-]{1,120}$/;

function accountLink(path: string): string | null {
  const got = path.split('/').filter(Boolean);
  for (const rule of ACCOUNT_LINKS) {
    const want = rule.web.split('/').filter(Boolean);
    if (want.length !== got.length) continue;
    const params: Record<string, string> = {};
    const ok = want.every((part, i) => {
      if (part.startsWith(':')) {
        if (!SEGMENT.test(got[i]!) || /^\.{1,2}$/.test(got[i]!)) return false;
        params[part.slice(1)] = got[i]!;
        return true;
      }
      return part === got[i];
    });
    if (ok) return rule.app.replace(/:([A-Za-z]+)/g, (_, name: string) => params[name]!);
  }
  return null;
}

/**
 * The app screen for a website path or Enhakkore address the API sends
 * ("/events/x", "/account/applications/R?pay=1"), or null when the app has
 * no such screen yet. Never a website address: a row with no app screen
 * simply does not navigate.
 */
export function appPathFor(link: string | null | undefined): string | null {
  if (!link) return null;
  let path: string;
  if (/^https?:\/\//i.test(link)) {
    let url: URL;
    try {
      url = new URL(link);
    } catch {
      return null;
    }
    if (!isEnhakkoreUrl(url)) return null;
    path = url.pathname;
  } else if (link.startsWith('/') && !link.startsWith('//')) {
    path = link;
  } else {
    return null;
  }
  path = path.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
  const route = appRouteFor(`https://theenhakkore.com${path}`);
  if (route && isReady(route)) return keepActivity(route, link);
  return accountLink(path);
}

/**
 * Where a tapped notification goes: its app screen, or (for a link to another
 * site, a phone number or an email) the phone's own handling. An Enhakkore
 * page the app has no screen for goes nowhere rather than to the website.
 */
export function notificationTarget(link: string | null | undefined): { kind: 'app'; route: string } | { kind: 'external'; url: string } | null {
  if (!link) return null;
  const route = appPathFor(link);
  if (route) return { kind: 'app', route };
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (isEnhakkoreUrl(url) || url.hostname.endsWith('theenhakkore.com')) return null;
  return ['https:', 'tel:', 'mailto:', 'sms:', 'whatsapp:'].includes(url.protocol) ? { kind: 'external', url: url.toString() } : null;
}

/* -------------------------------- Payments -------------------------------- */

export interface PaidRow { id: string; bookingReference: string; title: string; image: string | null; kind: string; amount: number; currency: string; date: string; status: string; transactionRef: string | null; href: string }
export interface DueRow { bookingReference: string; title: string; image: string | null; kind: string; amount: number; totalOutstanding: number; currency: string; dueDate: string | null; status: string; href: string }
/** Money coming back on a booking: still to be sent, being checked, and returned. */
export interface ReturnRow extends MoneyBack { bookingReference: string; title: string; image: string | null; /** The booking, or for a ticket its event. */ href?: string }
export interface PaymentsData { paid: PaidRow[]; due: DueRow[]; returns?: ReturnRow[] }

export const PAYMENT_TABS = ['due', 'paid', 'returns'] as const;
export type PaymentTab = (typeof PAYMENT_TABS)[number];

export const paymentsKey = ['account', 'payments'] as const;
export function usePayments() {
  return useQuery({ queryKey: paymentsKey, queryFn: () => client.get<PaymentsData>('/account/payments') });
}

/** The booking screen for a payment row: always the app's own booking page, where receipts are sent. */
export function bookingRoute(reference: string): string {
  return `/account/applications/${encodeURIComponent(reference)}`;
}

/** Status words from the server, as keys for translation ("Receipt under verification" → "underVerification"). */
export function paymentStateKey(status: string): 'underVerification' | 'awaiting' | 'refunded' | 'verified' | 'other' {
  const s = status.toLowerCase();
  if (s.includes('verification')) return 'underVerification';
  if (s.includes('awaiting')) return 'awaiting';
  if (s.includes('refund')) return 'refunded';
  if (s.includes('paid') || s.includes('verified')) return 'verified';
  return 'other';
}

/* -------------------------------- Wishlist -------------------------------- */

export interface SavedItem { itemType: string; itemId: string; title: string; href: string; image: string | null; wishlistId: string | null }
export interface Wishlist { id: string; name: string; count: number; cover: string | null }

/** Filter tabs, as on the website: experiences sit with activities, destinations with trips. */
export const SAVED_GROUP: Record<string, SavedTab> = { TRIP: 'TRIP', PLACE: 'PLACE', EVENT: 'EVENT', ACTIVITY: 'ACTIVITY', EXPERIENCE: 'ACTIVITY', COUNTRY: 'TRIP', CITY: 'TRIP', COMMUNITY: 'ACTIVITY' };
export const SAVED_TABS = ['ALL', 'TRIP', 'PLACE', 'EVENT', 'ACTIVITY'] as const;
export type SavedTab = (typeof SAVED_TABS)[number];
/** '' = everything, 'NONE' = not in a list, otherwise a wishlist id. */
export type ListChoice = string;

export const savedKey = ['account', 'saved'] as const;
export const wishlistsKey = ['account', 'wishlists'] as const;
export function useSaved() {
  return useQuery({ queryKey: savedKey, queryFn: () => client.get<SavedItem[]>('/community/saved') });
}
export function useWishlists() {
  return useQuery({ queryKey: wishlistsKey, queryFn: () => client.get<{ items: Wishlist[] }>('/community/wishlists').then((r) => r.items) });
}

export function inList(items: SavedItem[], list: ListChoice): SavedItem[] {
  if (!list) return items;
  if (list === 'NONE') return items.filter((i) => !i.wishlistId);
  return items.filter((i) => i.wishlistId === list);
}

export function inTab(items: SavedItem[], tab: SavedTab): SavedItem[] {
  return tab === 'ALL' ? items : items.filter((i) => SAVED_GROUP[i.itemType] === tab);
}

/** Tabs that have something in them (All always), with counts. */
export function savedTabs(items: SavedItem[]): { key: SavedTab; count: number }[] {
  return SAVED_TABS.map((key) => ({ key, count: inTab(items, key).length })).filter((tab) => tab.key === 'ALL' || tab.count > 0);
}

/** The list tiles: Everything, each named list, then "Not in a list" when anything is unsorted. */
export function wishlistTiles(items: SavedItem[], lists: Wishlist[]): { id: ListChoice; name: string | null; count: number; cover: string | null }[] {
  const unsorted = items.filter((i) => !i.wishlistId);
  return [
    { id: '', name: null, count: items.length, cover: items.find((i) => i.image)?.image ?? null },
    ...lists.map((l) => ({ id: l.id, name: l.name, count: l.count, cover: l.cover ?? items.find((i) => i.wishlistId === l.id && i.image)?.image ?? null })),
    ...(unsorted.length ? [{ id: 'NONE', name: null, count: unsorted.length, cover: unsorted.find((i) => i.image)?.image ?? null }] : []),
  ];
}

/** Removes one saved item from a cached list (the heart), before the server answers. */
export function withoutItem(items: SavedItem[] | undefined, item: Pick<SavedItem, 'itemType' | 'itemId'>): SavedItem[] {
  return (items ?? []).filter((row) => !(row.itemType === item.itemType && row.itemId === item.itemId));
}

/* ----------------------------- My experiences ----------------------------- */

export interface ExperienceItem { kind: string; title: string; href: string; startsAt: string | null; status: string; reference?: string; ticket?: HolderTicket | null }
export interface MyExperiences {
  upcoming: ExperienceItem[];
  past: ExperienceItem[];
  teams: { teamName: string | null; tournament: string; href: string; captain: boolean; inviteCode: string | null; members: string[] }[];
  communities: { name: string; href: string; role: string; status?: string }[];
  eventPlans: { reference: string; status: string; createdAt: string; message: string }[];
  published: { title: string; href: string; status: string; startsAt: string | null }[];
  savedCount: number;
}
export const EXPERIENCE_TABS = ['upcoming', 'past', 'groups', 'hosting'] as const;
export type ExperienceTab = (typeof EXPERIENCE_TABS)[number];

export const experiencesKey = ['account', 'experiences'] as const;
export function useMyExperiences() {
  return useQuery({ queryKey: experiencesKey, queryFn: () => client.get<MyExperiences>('/community/my-experiences') });
}

export function experienceCount(data: MyExperiences | undefined, tab: ExperienceTab): number | null {
  if (!data) return null;
  if (tab === 'upcoming') return data.upcoming.length;
  if (tab === 'past') return data.past.length;
  if (tab === 'groups') return data.teams.length + data.communities.length;
  return data.published.length + data.eventPlans.length;
}

/** "PENDING_PAYMENT" → "pending payment", for a status the app has no words for. */
export const plainStatus = (status: string) => status.replace(/_/g, ' ').toLowerCase();

/** Published activities open their page only once the public can see them, as on the website. */
export const isPublicStatus = (status: string) => ['PUBLISHED', 'FULL', 'COMPLETED'].includes(status);

/* --------------------------------- Privacy -------------------------------- */

export type ProfileField = (typeof PROFILE_FIELDS)[number];
export type Visibility = 'PUBLIC' | 'MEMBERS' | 'PRIVATE';
export const VISIBILITIES: readonly Visibility[] = ['PUBLIC', 'MEMBERS', 'PRIVATE'];

/** Who can see each part, as saved; "Members" unless the member chose otherwise (the website's default). */
export function visibilityOf(user: PublicUser | null): Record<ProfileField, Visibility> {
  const saved = user?.profileFields ?? {};
  return Object.fromEntries(PROFILE_FIELDS.map((field) => [field, (VISIBILITIES as readonly string[]).includes(saved[field] ?? '') ? (saved[field] as Visibility) : 'MEMBERS'])) as Record<ProfileField, Visibility>;
}

/* ---------------------------------- Help ---------------------------------- */

/** The website's FAQ, in the same order, with the app screen each answer points to. */
export const FAQ_KEYS = ['free', 'enquiry', 'trip', 'publish', 'gaming', 'business', 'donate', 'privacy'] as const;
export const FAQ_LINKS: Partial<Record<(typeof FAQ_KEYS)[number], string>> = {
  enquiry: '/account/requests',
  trip: '/travel',
  publish: '/host',
  gaming: '/gaming',
  donate: '/impact/donate',
  privacy: '/legal/privacy',
};

/** A WhatsApp chat with the team: the WhatsApp app itself, never a web page. */
export function whatsappChat(digits: string, message?: string): string {
  const phone = digits.replace(/\D/g, '');
  return `whatsapp://send?phone=${phone}${message ? `&text=${encodeURIComponent(message)}` : ''}`;
}
