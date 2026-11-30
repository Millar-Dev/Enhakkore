'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon, cx } from '@/components/ui';
import { useSession } from '@/lib/session';

/**
 * Phone tab bar for travellers.
 *
 * Designed for the phone, not shrunk from the desktop nav: five destinations,
 * thumb-reachable, always visible while browsing. Hidden for organizer and
 * admin accounts, which have their own dashboard navigation, and on the
 * checkout and chat screens where it would compete with the primary action.
 */

const TABS = [
  { href: '/', label: 'Home', icon: Icon.home, exact: true },
  { href: '/explore', label: 'Explore', icon: Icon.pin },
  { href: '/experiences', label: 'Experiences', icon: Icon.users },
  { href: '/travel', label: 'Travel', icon: Icon.compass },
  { href: '/impact', label: 'Impact', icon: Icon.heart },
];

// Screens with their own pinned bottom action, or their own navigation.
// `/trips/` with the trailing slash matches trip detail (where the booking bar
// lives) without matching `/trips` itself.
const HIDDEN_PREFIXES = ['/book', '/organizer', '/admin', '/account/groups/', '/trips/', '/travel/', '/explore/', '/events/', '/activities/'];

/** Whether the tab bar shows on this route for this account type. */
function useTabBarVisible(): boolean {
  const pathname = usePathname();
  const { user } = useSession();

  if (HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return false;
  if (user && user.role === 'ORGANIZER') return false;
  return true;
}

export function MobileTabBar({ everywhere = false }: { everywhere?: boolean }) {
  const pathname = usePathname();
  const visible = useTabBarVisible();

  if (!visible) return null;

  if (everywhere) {
    // Explore: light bar with icons on every screen size; the active one in pink.
    return (
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-[#ebebeb] bg-white pb-[env(safe-area-inset-bottom)]" aria-label="Main">
        <ul className="mx-auto grid max-w-xl grid-cols-5">
          {TABS.map((tab) => {
            const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href);
            const TabIcon = tab.icon;
            return (
              <li key={tab.href}>
                <Link href={tab.href} aria-current={active ? 'page' : undefined} className={cx('flex h-[3.75rem] min-w-0 flex-col items-center justify-center gap-1 text-[0.625rem] font-medium tracking-tight max-[359px]:text-[0.5625rem] max-[359px]:tracking-tighter sm:text-[0.6875rem]', active ? 'text-[#FF385C]' : 'text-[#717171] hover:text-[#222]')}>
                  <TabIcon size={24} />
                  <span className="block max-w-full truncate px-0.5">{tab.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    );
  }

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 rounded-t-2xl border-t border-line bg-white/[0.97] pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-12px_rgba(4,18,30,0.35)] backdrop-blur-xl md:hidden"
      aria-label="Main"
    >
      <ul className="grid grid-cols-5">
        {TABS.map((tab) => {
          const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href);
          const TabIcon = tab.icon;
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'mx-auto my-1.5 flex h-[3.25rem] w-[min(100%,4.75rem)] min-w-0 flex-col items-center justify-center gap-0.5 truncate rounded-2xl px-0.5 text-[0.625rem] font-semibold tracking-wide transition-colors',
                  active ? 'bg-clay-400 text-acacia-700 shadow-[0_6px_16px_-8px_rgba(212,164,59,0.9)]' : 'text-ink-soft',
                )}
              >
                <TabIcon size={21} />
                {tab.label}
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
  return <div className="h-[calc(3.75rem+env(safe-area-inset-bottom))] bg-[#030b17] md:hidden" aria-hidden="true" />;
}
