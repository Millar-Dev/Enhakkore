'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { cx } from '@/components/ui';
import { Avatar } from '@/components/ds/Feedback';
import { ButtonLink } from '@/components/ds/Button';
import { Sheet } from '@/components/ds/Sheet';
import { ThemeToggle } from '@/components/ds/ThemeToggle';
import { DsIcon } from '@/components/ds/icons';
import { DESTINATIONS, activeDestination } from '@/components/layout/destinations';
import { useScrollHide } from '@/lib/useScrollHide';
import { useUnreadNotifications } from '@/lib/unread';
import { SearchOverlay } from './SearchOverlay';
import { homeFor, useSession } from '@/lib/session';
import { SocialIcon } from './SocialIcon';

export interface HeaderProps {
  logoUrl: string;
  /** The logo prepared for dark backgrounds (the original artwork with a light outline). */
  logoOnDarkUrl?: string;
  brandName: string;
  nav: { label: string; href: string }[];
  whatsapp: { label: string; display: string; href: string }[];
  hostHref?: string;
  /** Explore: phones and tablets use the page's own action bar instead; computers keep this bar. */
  hideBelowLg?: boolean;
}

/** What sits inside each main destination — the computer dropdowns. */
const SUBNAV: Record<string, { label: string; href: string }[]> = {
  '/': [
    { label: 'Activities', href: '/' },
    { label: 'Communities', href: '/?tab=communities' },
    { label: 'Events', href: '/?tab=events' },
  ],
  '/experiences': [
    { label: 'Restaurants & Cuisine', href: '/experiences?section=FOOD' },
    { label: 'Hotels & Stays', href: '/experiences?section=STAYS' },
    { label: 'Venues & Spaces', href: '/experiences?section=VENUES' },
    { label: 'Places & Attractions', href: '/experiences?section=ATTRACTIONS' },
  ],
  '/travel': [
    { label: 'Upcoming trips', href: '/travel' },
    { label: 'Completed trips', href: '/travel?tab=completed' },
    { label: 'Plan a private trip', href: '/private-trips' },
    { label: 'Catering & lunchboxes', href: '/catering' },
  ],
  '/impact': [
    { label: 'WSC — We Save Children', href: '/impact' },
    { label: 'Our projects', href: '/impact#projects' },
    { label: 'Get involved', href: '/impact#volunteer' },
    { label: 'Donate', href: '/donate' },
  ],
};

/** Everything that is not one of the six destinations, reachable from the menu. */
const MORE = [
  { label: 'Discover', href: '/discovery', icon: 'explore' as const, note: 'Ideas near you and beyond' },
  { label: 'Gaming Hub', href: '/experiences/gaming', icon: 'predictions' as const, note: 'Tournaments and gaming groups' },
  { label: 'Partner With Us', href: '/partner', icon: 'people' as const, note: 'Organisers, venues and brands' },
  { label: 'Donate', href: '/donate', icon: 'impact' as const, note: 'Support WSC projects' },
];

/** The official emblem (navy E, globe and aeroplane) — the supplied artwork, never redrawn. */
const EMBLEM = '/partners/enhakkore-mark.webp';
/** The same artwork prepared for dark grounds (light outline). */
const EMBLEM_ON_DARK = '/brand/refined/enhakkore-emblem-on-dark-96.png';

/**
 * The site header: one light bar for every screen size.
 *
 * Computers: the official emblem, the six destinations (with their
 * dropdowns), search, Discover, notifications, the menu and the account.
 * Phones and tablets: emblem, search, notifications, account and the menu;
 * the six destinations live in the bottom tab bar, in thumb reach. The menu
 * is a sheet (bottom on phones, side panel on computers). The bar slides away
 * while scrolling down and returns on the way up.
 */
export function Header({ logoOnDarkUrl, brandName, nav, whatsapp, hideBelowLg = false }: HeaderProps) {
  const pathname = usePathname();
  const { user, status } = useSession();
  const unread = useUnreadNotifications();
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [dropdown, setDropdown] = useState<string | null>(null);
  const hidden = useScrollHide();
  const current = activeDestination(pathname);
  const wordmark = (brandName || 'Enhakkore').split(/\s+/)[0]!.toUpperCase();

  useEffect(() => {
    setOpen(false);
    setDropdown(null);
  }, [pathname]);
  useEffect(() => {
    if (!dropdown) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setDropdown(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dropdown]);

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const staff = user && (user.role === 'ADMIN' || user.role === 'STAFF');
  const accountHref = status === 'authenticated' && user ? (staff ? '/admin' : homeFor(user.role)) : '/signin';
  // The stored menu (`nav`) is kept for older settings but no longer drives the bar: the six destinations do.
  void nav;
  const icon = 'relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ds-ink transition-colors duration-[var(--ds-dur-fast)] hover:bg-ds-surface-sunken focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus';
  const unreadBadge = unread > 0 && (
    <span className="absolute right-1 top-1 min-w-[1.125rem] rounded-full bg-ds-danger px-1 text-center text-[0.625rem] font-bold leading-[1.125rem] text-ds-surface-raised">{unread > 9 ? '9+' : unread}</span>
  );

  const brand = (
    <Link href="/" aria-label={`${brandName} — home`} className="flex min-h-11 shrink-0 items-center gap-2 rounded-ds-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus" data-testid="header-logo">
      {/* Light theme: the navy artwork. Dark theme: the same artwork with its light outline. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={EMBLEM} alt="" width={62} height={32} className="h-8 w-auto dark:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={logoOnDarkUrl || EMBLEM_ON_DARK} alt="" width={45} height={32} className="hidden h-8 w-auto dark:block" />
      <span className="hidden flex-col leading-none sm:flex">
        <span className="text-[0.875rem] font-bold tracking-[0.22em] text-ds-ink">{wordmark}</span>
        <span className="mt-1 text-[0.5rem] font-semibold tracking-[0.3em] text-ds-ink-muted">TRAVEL &amp; IMPACT</span>
      </span>
    </Link>
  );

  return (
    <>
      <header
        className={cx(
          'sticky top-0 z-50 border-b border-ds-line bg-ds-surface-raised/92 pt-[env(safe-area-inset-top)] text-ds-ink backdrop-blur-xl transition-transform duration-[var(--ds-dur-slow)] ease-ds-standard',
          hidden && !open && !searching && !dropdown && '-translate-y-full',
          hideBelowLg && 'max-lg:hidden',
        )}
        data-testid="site-header"
      >
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-2 px-[var(--ds-gutter)] lg:h-16 lg:gap-4">
          {brand}

          {/* The six destinations — computers. */}
          <nav className="ml-4 hidden flex-1 items-center gap-1 lg:flex" aria-label="Primary">
            {DESTINATIONS.map((item) => {
              const children = SUBNAV[item.href];
              const active = current?.key === item.key;
              const Glyph = DsIcon[item.icon];
              return (
                <div key={item.key} className="relative" onMouseEnter={() => children && setDropdown(item.href)} onMouseLeave={() => setDropdown(null)}>
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'relative inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-[0.875rem] font-semibold transition-colors duration-[var(--ds-dur-fast)]',
                      'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus',
                      active ? 'bg-ds-primary-soft text-ds-primary-strong' : 'text-ds-ink-muted hover:bg-ds-surface-sunken hover:text-ds-ink',
                    )}
                  >
                    <Glyph size={18} filled={active} />
                    {item.label}
                  </Link>
                  {children && (
                    <button
                      type="button"
                      className="sr-only focus:not-sr-only focus:absolute focus:-right-1 focus:top-3 focus:rounded focus:bg-ds-surface-raised focus:px-1 focus:text-xs focus:text-ds-ink"
                      aria-expanded={dropdown === item.href}
                      aria-label={`Show ${item.label} menu`}
                      onClick={() => setDropdown(dropdown === item.href ? null : item.href)}
                    >
                      ▾
                    </button>
                  )}
                  {children && dropdown === item.href && (
                    <div className="absolute left-0 top-full z-50 pt-2">
                      <ul className="enh-fade-in w-64 overflow-hidden rounded-ds-md border border-ds-line bg-ds-surface-raised p-1.5 shadow-ds-3">
                        {children.map((child) => (
                          <li key={child.href}>
                            <Link href={child.href} className="flex min-h-10 items-center rounded-ds-sm px-3 text-[0.875rem] text-ds-ink hover:bg-ds-surface-sunken">{child.label}</Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-0.5">
            <button type="button" onClick={() => setSearching(true)} aria-label="Search" className={icon}>
              <DsIcon.search size={21} />
            </button>
            <Link href="/discovery" aria-label="Discover" title="Discover" aria-current={isActive('/discovery') ? 'page' : undefined} className={cx(icon, 'max-lg:!hidden', isActive('/discovery') && 'bg-ds-primary-soft text-ds-primary-strong')}>
              <DsIcon.location size={21} />
            </Link>
            <Link href={status === 'authenticated' ? '/account/notifications' : '/signin?next=/account/notifications'} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} className={icon}>
              <DsIcon.bell size={21} />
              {unreadBadge}
            </Link>
            {status === 'authenticated' && user ? (
              <Link href={accountHref} aria-label={staff ? 'Control centre' : 'My account'} className="ml-1 inline-flex min-h-11 items-center gap-2 rounded-full py-1 pl-1 pr-1 hover:bg-ds-surface-sunken lg:pr-3">
                <Avatar name={user.name} src={user.avatarUrl} size="xs" />
                <span className="hidden text-[0.8125rem] font-semibold lg:inline">{staff ? 'Control centre' : user.name.split(' ')[0]}</span>
              </Link>
            ) : (
              <>
                <Link href="/signin?next=/account" aria-label="Sign in" className={cx(icon, 'lg:!hidden')}>
                  <DsIcon.user size={21} />
                </Link>
                <ButtonLink href="/join" size="sm" className="ml-1 max-lg:!hidden">Join / Sign in</ButtonLink>
              </>
            )}
            <button type="button" onClick={() => setOpen(true)} aria-label="Menu" aria-expanded={open} className={cx(icon, '-mr-2 lg:mr-0')} data-testid="header-menu">
              <DsIcon.menu size={22} />
            </button>
          </div>
        </div>
      </header>
      {searching && <SearchOverlay onClose={() => setSearching(false)} />}

      {/* The menu: everything beyond the six destinations, appearance and the account. */}
      <SiteMenu open={open} onClose={() => setOpen(false)} whatsapp={whatsapp} />
    </>
  );
}

/**
 * The menu sheet: everything beyond the six destinations, appearance and the
 * account. The header opens it from its menu button; Explore's action bar
 * opens it from the account button (`profileFirst` puts the profile on top).
 */
export function SiteMenu({ open, onClose, whatsapp, profileFirst = false }: { open: boolean; onClose: () => void; whatsapp: HeaderProps['whatsapp']; profileFirst?: boolean }) {
  const pathname = usePathname();
  const { user, status, signOut } = useSession();
  const current = activeDestination(pathname);
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const staff = user && (user.role === 'ADMIN' || user.role === 'STAFF');
  const accountHref = status === 'authenticated' && user ? (staff ? '/admin' : homeFor(user.role)) : '/signin';
  return (
    <Sheet open={open} onClose={onClose} title={profileFirst ? 'Account & menu' : 'Menu'} desktop="side">
      {profileFirst && (
        <div className="mb-4" data-testid="menu-profile">
          {status === 'authenticated' && user ? (
            <Link href={accountHref} className="flex min-h-16 items-center gap-3 rounded-ds-md border border-ds-line bg-ds-surface-raised p-3 hover:border-ds-line-strong">
              <Avatar name={user.name} src={user.avatarUrl} size="md" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.9375rem] font-semibold text-ds-ink">{user.name}</span>
                <span className="block text-[0.8125rem] text-ds-primary-strong">{staff ? 'Open the control centre' : 'View my account'}</span>
              </span>
              <DsIcon.chevronRight size={18} className="text-ds-ink-faint" />
            </Link>
          ) : (
            <ButtonLink href="/join" full>Join / Sign in</ButtonLink>
          )}
        </div>
      )}
      <nav aria-label="Menu" className="-mx-2 grid">
        <p className="px-2 pb-1 pt-1 text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted lg:hidden">Destinations</p>
        <ul className="grid grid-cols-3 gap-1 pb-3 lg:hidden">
          {DESTINATIONS.map((item) => {
            const Glyph = DsIcon[item.icon];
            const active = current?.key === item.key;
            return (
              <li key={item.key}>
                <Link href={item.href} aria-current={active ? 'page' : undefined} className={cx('flex min-h-16 flex-col items-center justify-center gap-1 rounded-ds-md text-[0.75rem] font-semibold', active ? 'bg-ds-primary-soft text-ds-primary-strong' : 'text-ds-ink hover:bg-ds-surface-sunken')}>
                  <Glyph size={22} filled={active} />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
        <p className="px-2 pb-1 pt-1 text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted">More</p>
        <ul className="divide-y divide-ds-line">
          {MORE.map((item) => {
            const Glyph = DsIcon[item.icon];
            return (
              <li key={item.href}>
                <Link href={item.href} aria-current={isActive(item.href) ? 'page' : undefined} className="flex min-h-14 items-center gap-3 rounded-ds-sm px-2 hover:bg-ds-surface-sunken">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-ds-surface-sunken text-ds-ink"><Glyph size={18} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[0.9375rem] font-semibold text-ds-ink">{item.label}</span>
                    <span className="block truncate text-[0.75rem] text-ds-ink-muted">{item.note}</span>
                  </span>
                  <DsIcon.chevronRight size={18} className="text-ds-ink-faint" />
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="mt-5">
        <p className="pb-2 text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted">Appearance</p>
        <ThemeToggle />
      </div>
      <div className="mt-6 grid gap-2">
        {status === 'authenticated' && user ? (
          <>
            {!profileFirst && <ButtonLink href={accountHref} full>{staff ? 'Control centre' : 'My account'}</ButtonLink>}
            <button type="button" onClick={signOut} className="h-11 text-[0.875rem] font-semibold text-ds-ink-muted hover:text-ds-ink">Sign out</button>
          </>
        ) : profileFirst ? null : (
          <ButtonLink href="/join" full>Join / Sign in</ButtonLink>
        )}
        {whatsapp[0] && (
          <a href={whatsapp[0].href} target="_blank" rel="noreferrer noopener" className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-ds-line text-[0.875rem] font-semibold text-ds-ink hover:border-ds-line-strong">
            <span className="text-ds-success"><SocialIcon platform="whatsapp" size={18} /></span> {whatsapp[0].display}
          </a>
        )}
      </div>
    </Sheet>
  );
}

export { SUBNAV };
