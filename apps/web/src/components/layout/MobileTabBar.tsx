'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { haptic } from '@/lib/native';
import { api } from '@/lib/api';
import { cx } from '@/components/ui';
import { DsIcon } from '@/components/ds/icons';
import { useSession } from '@/lib/session';
import { DESTINATIONS, activeDestination } from './destinations';

/**
 * The bottom tab bar for phones and tablets: the six destinations, in thumb
 * reach, always in the same order. Hidden for organiser accounts (they have
 * their own dashboard navigation) and on screens with their own pinned bottom
 * action or composer (checkout, chats, detail pages with a booking bar).
 */

// `/trips/` with the trailing slash matches trip detail (where the booking bar
// lives) without matching `/trips` itself.
const HIDDEN_PREFIXES = ['/book', '/host', '/organizer', '/admin', '/account/groups/', '/account/chats/', '/account/messages/', '/trips/', '/travel/', '/explore/', '/events/', '/experiences/places/', '/design-system'];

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
  useEffect(() => {
    if (status !== 'authenticated') return setDot(false);
    const on = (e: Event) => setDot(((e as CustomEvent<number>).detail ?? 0) > 0);
    window.addEventListener('enh:chats-summary', on);
    void api.get<{ unread: number; requests: number; friendRequests?: number }>('/messages/summary').then((r) => setDot(r.unread + r.requests + (r.friendRequests ?? 0) > 0)).catch(() => undefined);
    return () => window.removeEventListener('enh:chats-summary', on);
  }, [status]);
  return dot;
}

/**
 * Six equal tabs. The active one gets a filled icon on a soft ultramarine pill
 * and a bolder label — never colour alone. Chats shows a coral dot when
 * something new is waiting. Phones and tablets always; computers only where
 * the page asks for it (`everywhere`), since the header carries the same six.
 */
export function MobileTabBar({ everywhere = false }: { everywhere?: boolean }) {
  const pathname = usePathname();
  const visible = useTabBarVisible();
  const dot = useChatsDot();
  if (!visible) return null;
  const current = activeDestination(pathname);

  return (
    <nav
      className={cx(
        'kb-hide fixed inset-x-0 bottom-0 z-40 border-t border-ds-line bg-ds-surface-raised/95 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] backdrop-blur-lg',
        !everywhere && 'lg:hidden',
      )}
      aria-label="Main"
      data-testid="tab-bar"
    >
      <ul className="mx-auto grid max-w-xl grid-cols-6">
        {DESTINATIONS.map((tab) => {
          const active = current?.key === tab.key;
          const Glyph = DsIcon[tab.icon];
          const showDot = tab.key === 'chats' && dot;
          return (
            <li key={tab.key} className="min-w-0">
              <Link
                href={tab.href}
                onClick={() => haptic()}
                aria-current={active ? 'page' : undefined}
                aria-label={showDot ? `${tab.label}, new messages` : undefined}
                className={cx(
                  'group flex h-16 min-w-0 flex-col items-center justify-center gap-0.5',
                  'focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ds-focus',
                  active ? 'text-ds-ink' : 'text-ds-ink-muted hover:text-ds-ink',
                )}
              >
                <span
                  className={cx(
                    'relative inline-flex h-8 w-14 max-w-full items-center justify-center rounded-full',
                    'transition-[background-color,color,transform] duration-[var(--ds-dur-base)] ease-ds-emphasized',
                    active ? 'scale-100 bg-ds-primary-soft text-ds-primary-strong' : 'scale-95 group-active:scale-90',
                  )}
                >
                  <Glyph size={22} filled={active} />
                  {showDot && <span className="absolute right-2.5 top-1 h-2.5 w-2.5 rounded-full bg-ds-coral ring-2 ring-ds-surface-raised" aria-hidden />}
                </span>
                <span className={cx('block max-w-full truncate text-[0.6875rem] leading-tight tracking-[-0.01em] max-[389px]:text-[0.625rem] max-[389px]:tracking-[-0.03em]', active ? 'font-bold' : 'font-medium')}>{tab.label}</span>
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
  return <div className={cx('h-[calc(4rem+env(safe-area-inset-bottom))]', !everywhere && 'lg:hidden')} aria-hidden="true" />;
}
