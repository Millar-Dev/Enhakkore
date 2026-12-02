'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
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

const TABS = [
  { href: '/', label: 'Home', icon: Icon.home, exact: true },
  { href: '/explore', label: 'Explore', icon: Icon.pin },
  { href: '/experiences', label: 'Experiences', icon: Icon.users },
  { href: '/travel', label: 'Travel', icon: Icon.compass },
  { href: '/chats', label: 'Chats', icon: null, chats: true },
  { href: '/impact', label: 'Impact', icon: Icon.heart },
];

// Screens with their own pinned bottom action, or their own navigation (chat screens type at the bottom).
// `/trips/` with the trailing slash matches trip detail (where the booking bar
// lives) without matching `/trips` itself.
const HIDDEN_PREFIXES = ['/book', '/organizer', '/admin', '/account/groups/', '/account/chats/', '/account/messages/', '/trips/', '/travel/', '/explore/', '/events/'];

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
 * message request. Checked on load, every 45 seconds and when the tab regains focus.
 */
function useChatsDot() {
  const { status } = useSession();
  const [dot, setDot] = useState(false);
  useEffect(() => {
    if (status !== 'authenticated') return setDot(false);
    let live = true;
    const check = () => api.get<{ unread: number; requests: number }>('/messages/summary').then((r) => live && setDot(r.unread + r.requests > 0)).catch(() => undefined);
    void check();
    const timer = setInterval(check, 45_000);
    const onFocus = () => document.visibilityState === 'visible' && void check();
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onFocus);
    };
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
 * The six-button bottom bar: Home, Explore, Experiences, Travel, Chats, Impact.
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
    <nav className={cx('fixed inset-x-0 bottom-0 z-40 border-t border-[#ebebeb] bg-white/[0.98] pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_20px_-12px_rgba(0,0,0,0.25)] backdrop-blur', !everywhere && 'md:hidden')} aria-label="Main">
      <ul className="mx-auto grid max-w-2xl grid-cols-6 px-1">
        {TABS.map((tab) => {
          const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href);
          const TabIcon = tab.icon;
          if (tab.chats) {
            return (
              <li key={tab.href} className="flex items-center justify-center">
                <Link href={tab.href} aria-current={active ? 'page' : undefined} aria-label={dot ? 'Chats, new messages' : 'Chats'} className={cx('relative flex h-[3.75rem] w-full min-w-0 flex-col items-center justify-center gap-1 text-[0.625rem] font-semibold tracking-tight max-[359px]:text-[0.5625rem] sm:text-[0.6875rem]', active ? 'text-[#E31C5F]' : 'text-[#484848] hover:text-[#222]')}>
                  <span className={cx('relative inline-flex items-center justify-center rounded-full transition', active && 'bg-[#E31C5F] px-2.5 py-0.5 text-white shadow-[0_6px_14px_-6px_rgba(227,28,95,0.9)]')}><ChatsIcon size={22} /></span>
                  <span>Chats</span>
                  {dot && <span className="absolute right-[calc(50%-1.1rem)] top-2 h-2.5 w-2.5 rounded-full bg-[#FF385C] ring-2 ring-white" aria-hidden />}
                </Link>
              </li>
            );
          }
          return (
            <li key={tab.href}>
              <Link href={tab.href} aria-current={active ? 'page' : undefined} className={cx('flex h-[3.75rem] min-w-0 flex-col items-center justify-center gap-1 text-[0.625rem] font-semibold tracking-tight max-[359px]:text-[0.5625rem] max-[359px]:tracking-tighter sm:text-[0.6875rem]', active ? 'text-[#E31C5F]' : 'text-[#484848] hover:text-[#222]')}>
                {TabIcon && <TabIcon size={22} />}
                <span className="block max-w-full truncate px-0.5">{tab.label}</span>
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
