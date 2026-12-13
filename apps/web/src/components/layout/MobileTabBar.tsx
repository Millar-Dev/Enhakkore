'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { haptic } from '@/lib/native';
import { api } from '@/lib/api';
import { Icon, cx } from '@/components/ui';
import { useSession } from '@/lib/session';

/**
 * Phone tab bar for travellers.
 *
 * Designed for the phone, not shrunk from the desktop nav: six destinations,
 * thumb-reachable, always visible while browsing. Hidden for organizer and
 * admin accounts, which have their own dashboard navigation, and on the
 * checkout and chat screens where it would compete with the primary action.
 */

/** The sections each tab owns, so the right tab stays lit on its detail pages. */
const EXPLORE_PATHS = ['/activities', '/events', '/community', '/experiences/communities', '/experiences/sports', '/experiences/nightlife', '/experiences/entertainment', '/experiences/arts', '/experiences/learning', '/experiences/events', '/experiences/clubs', '/experiences/study-groups', '/experiences/discover', '/experiences/create', '/experiences/host', '/experiences/suggest', '/experiences/c/'];
const under = (p: string, list: string[]) => list.some((x) => p === x || p.startsWith(x.endsWith('/') ? x : `${x}/`));

function TargetIcon({ size = 22 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /></svg>;
}
function PlaneIcon({ size = 22 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M10.5 13.5 3 11l1.5-1.5 7.5 1L16.5 6a2.1 2.1 0 0 1 3 3l-4.5 4.5 1 7.5L14.5 22 12 14.5" /></svg>;
}

/** Explore · Experiences · Chats · Travel · Impact · Predictions. Gaming Hub lives in My Account. */
const TABS: { href: string; label: string; icon: ((p: { size?: number }) => React.ReactNode) | null; chats?: boolean; active: (p: string) => boolean }[] = [
  { href: '/', label: 'Explore', icon: Icon.compass, active: (p) => p === '/' || under(p, EXPLORE_PATHS) },
  { href: '/experiences', label: 'Experiences', icon: Icon.pin, active: (p) => p === '/experiences' || p.startsWith('/experiences/places') },
  { href: '/chats', label: 'Chats', icon: null, chats: true, active: (p) => p.startsWith('/chats') },
  { href: '/travel', label: 'Travel', icon: PlaneIcon, active: (p) => under(p, ['/travel', '/trips', '/destinations', '/private-trips']) },
  { href: '/impact', label: 'Impact', icon: Icon.heart, active: (p) => under(p, ['/impact', '/donate']) },
  { href: '/experiences/predictions', label: 'Predictions', icon: TargetIcon, active: (p) => p.startsWith('/experiences/predictions') },
];

// Screens with their own pinned bottom action, or their own navigation (chat screens type at the bottom).
// `/trips/` with the trailing slash matches trip detail (where the booking bar
// lives) without matching `/trips` itself.
const HIDDEN_PREFIXES = ['/book', '/host', '/organizer', '/admin', '/account/groups/', '/account/chats/', '/account/messages/', '/trips/', '/travel/', '/explore/', '/events/', '/experiences/places/'];

/** Whether the tab bar shows on this route for this account type. */
function useTabBarVisible(): boolean {
  const pathname = usePathname();
  const { user } = useSession();

  if (HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return false;
  if (user && user.role === 'ORGANIZER') return false;
  return true;
}

/**
 * Whether anything new is waiting in Chats: unread messages in any chat, or a
 * message or friend request. Kept up to date by MessageBuzz.
 */
function useChatsDot() {
  const { status } = useSession();
  const [dot, setDot] = useState(false);
  // MessageBuzz (in the root layout) checks Messages and tells us the total.
  useEffect(() => {
    if (status !== 'authenticated') return setDot(false);
    const on = (e: Event) => setDot(((e as CustomEvent<number>).detail ?? 0) > 0);
    window.addEventListener('enh:chats-summary', on);
    void api.get<{ unread: number; requests: number; friendRequests?: number }>('/messages/summary').then((r) => setDot(r.unread + r.requests + (r.friendRequests ?? 0) > 0)).catch(() => undefined);
    return () => window.removeEventListener('enh:chats-summary', on);
  }, [status]);
  return dot;
}

function ChatsIcon({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.6L3 21l1.9-5.6A8.5 8.5 0 1 1 21 11.5Z" />
      <path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01" strokeWidth="2.6" />
    </svg>
  );
}

/**
 * The six-button bottom bar: Explore, Experiences, Chats, Travel, Impact, Predictions.
 * Chats looks like the other buttons and turns pink only when it is open,
 * with a pink dot when something new is waiting. My Account stays at the top right, never here. Phones always;
 * larger screens where the page asks for it (`everywhere`).
 */
export function MobileTabBar({ everywhere = false }: { everywhere?: boolean }) {
  const pathname = usePathname();
  const visible = useTabBarVisible();
  const dot = useChatsDot();

  if (!visible) return null;

  return (
    <nav className={cx('kb-hide fixed inset-x-0 bottom-0 z-40 border-t border-[#e9e4da] bg-white/[0.98] pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_20px_-12px_rgba(0,0,0,0.25)] backdrop-blur', !everywhere && 'md:hidden')} aria-label="Main">
      <ul className="mx-auto grid max-w-2xl grid-cols-6 px-0.5">
        {TABS.map((tab) => {
          const active = tab.active(pathname);
          const TabIcon = tab.icon;
          if (tab.chats) {
            return (
              <li key={tab.href} className="flex items-center justify-center">
                <Link href={tab.href} onClick={() => haptic()} aria-current={active ? 'page' : undefined} aria-label={dot ? 'Chats, new messages' : 'Chats'} className={cx('relative flex h-[3.75rem] w-full min-w-0 flex-col items-center justify-center gap-1 text-[0.625rem] font-semibold tracking-tight max-[359px]:text-[0.5625rem] sm:text-[0.6875rem]', active ? 'text-[#8a6630]' : 'text-[#232838] hover:text-[#0b0e16]')}>
                  <span className={cx('relative inline-flex items-center justify-center rounded-full transition', active && 'bg-[#d4b07a] px-2.5 py-0.5 text-[#0b0d14] shadow-[0_6px_14px_-6px_rgba(212,176,122,0.9)]')}><ChatsIcon size={22} /></span>
                  <span>Chats</span>
                  {dot && <span className="absolute right-[calc(50%-1.1rem)] top-2 h-2.5 w-2.5 rounded-full bg-[#d4b07a] ring-2 ring-white" aria-hidden />}
                </Link>
              </li>
            );
          }
          return (
            <li key={tab.href}>
              <Link href={tab.href} onClick={() => haptic()} aria-current={active ? 'page' : undefined} className={cx('flex h-[3.75rem] min-w-0 flex-col items-center justify-center gap-1 text-[0.625rem] font-semibold tracking-tight max-[389px]:text-[0.5625rem] max-[389px]:tracking-tighter sm:text-[0.6875rem]', active ? 'mx-0.5 my-1 h-[3.25rem] rounded-2xl bg-[#f6ecd6] text-[#8a6630]' : 'text-[#232838] hover:text-[#0b0e16]')}>
                {TabIcon && <TabIcon size={22} />}
                <span className="block max-w-full truncate">{tab.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Matching spacer so page content is never hidden behind the bar — and no dead
 * space is left on the screens where the bar does not render.
 */
export function MobileTabBarSpacer({ everywhere = false }: { everywhere?: boolean }) {
  const visible = useTabBarVisible();
  if (!visible) return null;
  if (everywhere) return <div className="h-[calc(3.75rem+env(safe-area-inset-bottom))] bg-white" aria-hidden="true" />;
  return <div className="h-[calc(3.75rem+env(safe-area-inset-bottom))] md:hidden" aria-hidden="true" />;
}
