'use client';

import Link from 'next/link';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useSession } from '@/lib/session';
import { useUnreadNotifications } from '@/lib/unread';
import { useScrollHide } from '@/lib/useScrollHide';
import { Avatar, Sheet, SmartImage, DsIcon } from '@/components/ds';
import { SiteMenu, type HeaderProps } from '@/components/site/Header';
import { SearchOverlay } from '@/components/site/SearchOverlay';
import { cx } from '@/components/ui';
import type { Tab } from './ExploreCards';

/**
 * Explore's compact action bar.
 *
 * Phones and tablets: this bar replaces the site header on Explore (one bar,
 * no duplicated controls): the emblem and the chosen place, then — in this
 * order — Create & Host, Search, Notifications and Account. Account opens the
 * account sheet (profile first, then the site menu, appearance and sign out),
 * so nothing from the header's menu is lost. The bar slides away while
 * scrolling down and returns on the way up, like the header.
 *
 * Computers: the site header stays (six destinations, search, notifications,
 * account, menu); this bar keeps only what the header does not have: the
 * place and Create & Host, on the same row as the tabs.
 */

const EMBLEM = '/partners/enhakkore-mark.webp';
const EMBLEM_ON_DARK = '/brand/refined/enhakkore-emblem-on-dark-96.png';

const TABS: { value: Tab; label: string }[] = [{ value: 'activities', label: 'Activities' }, { value: 'communities', label: 'Communities' }, { value: 'events', label: 'Events' }];

export function ExploreBar({ tab, onTab, place, onPlace, searchLabel, onScopedSearch, whatsapp, logoOnDarkUrl, heroPhoto }: {
  tab: Tab;
  onTab: (tab: Tab) => void;
  place: string;
  onPlace: () => void;
  /** "activities", "communities" or "events": the in-place search row in the search overlay. */
  searchLabel: string;
  onScopedSearch: (q: string) => void;
  whatsapp: HeaderProps['whatsapp'];
  logoOnDarkUrl?: string;
  /** The Explore page photo set in the control centre, shown at the top of the Create & Host sheet. */
  heroPhoto?: string;
}) {
  const { user, status } = useSession();
  const unread = useUnreadNotifications();
  const hidden = useScrollHide();
  const [creating, setCreating] = useState(false);
  const [searching, setSearching] = useState(false);
  const [account, setAccount] = useState(false);
  const icon = 'relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ds-ink transition-colors duration-[var(--ds-dur-fast)] hover:bg-ds-surface-sunken focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus';
  const busy = creating || searching || account;

  const placeButton = (
    <button type="button" onClick={onPlace} aria-label={`Location: ${place}. Change`} data-testid="explore-place-button"
      className="inline-flex h-10 min-w-0 max-w-full items-center gap-1.5 rounded-full border border-ds-line bg-ds-surface-raised pl-2.5 pr-2 text-[0.8125rem] font-semibold text-ds-ink transition-colors hover:border-ds-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus">
      <DsIcon.location size={16} className="shrink-0 text-ds-coral-ink max-[419px]:hidden" />
      <span className="truncate" data-testid="explore-place">{place}</span>
      <DsIcon.chevronDown size={15} className="shrink-0 text-ds-ink-muted" />
    </button>
  );
  const createButton = (compact: boolean) => (
    <button type="button" onClick={() => setCreating(true)} aria-haspopup="dialog" aria-label="Create & host" data-testid="explore-create"
      className={cx('inline-flex shrink-0 items-center justify-center gap-1.5 border-2 border-ds-primary font-semibold text-ds-primary-strong transition-[background-color,color,transform] hover:bg-ds-primary hover:text-ds-primary-ink motion-safe:active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus',
        compact ? 'mx-1 h-9 w-9 rounded-[0.7rem] sm:w-auto sm:rounded-full sm:px-3.5' : 'h-10 rounded-full px-4 text-[0.8125rem]')}>
      <DsIcon.plus size={19} strokeWidth={2.3} />
      <span className={cx('text-[0.8125rem]', compact && 'hidden sm:inline')}>Create &amp; host</span>
    </button>
  );

  return (
    <>
      {/* Phones and tablets: the action bar, sticky, in place of the site header. */}
      <div className={cx('sticky top-0 z-50 border-b border-ds-line bg-ds-surface-raised/92 pt-[env(safe-area-inset-top)] backdrop-blur-xl transition-transform duration-[var(--ds-dur-slow)] ease-ds-standard lg:hidden', hidden && !busy && '-translate-y-full')} data-testid="explore-bar">
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-1.5 px-[var(--ds-gutter)]">
          <Link href="/" aria-label="Enhakkore — Explore" className="mr-0.5 flex min-h-11 shrink-0 items-center rounded-ds-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={EMBLEM} alt="" width={54} height={28} className="h-7 w-auto dark:hidden" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logoOnDarkUrl || EMBLEM_ON_DARK} alt="" width={40} height={28} className="hidden h-7 w-auto dark:block" />
          </Link>
          <div className="min-w-0 flex-1">{placeButton}</div>
          {createButton(true)}
          <button type="button" onClick={() => setSearching(true)} aria-label="Search" className={icon} data-testid="explore-search-button"><DsIcon.search size={21} /></button>
          <Link href={status === 'authenticated' ? '/account/notifications' : '/signin?next=/account/notifications'} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} className={icon} data-testid="explore-notifications">
            <DsIcon.bell size={21} />
            {unread > 0 && <span className="absolute right-2.5 top-2.5 h-2.5 w-2.5 rounded-full bg-[#ff4d4f] ring-2 ring-ds-surface-raised" aria-hidden data-testid="explore-unread-dot" />}
          </Link>
          <button type="button" onClick={() => setAccount(true)} aria-haspopup="dialog" aria-label={status === 'authenticated' && user ? 'My account' : 'Account and sign in'} className={cx(icon, '-mr-1.5')} data-testid="explore-account">
            {status === 'authenticated' && user ? <Avatar name={user.name} src={user.avatarUrl} size="xs" /> : <DsIcon.user size={21} />}
          </button>
        </div>
        <div className="mx-auto w-full max-w-7xl px-[var(--ds-gutter)]">
          <TextTabs options={TABS} value={tab} onChange={onTab} label="Explore" even />
        </div>
      </div>

      {/* Computers: the site header is above; tabs, the place and Create & Host share one row. */}
      <div className="mx-auto hidden w-full max-w-7xl items-end gap-4 border-b border-ds-line px-[var(--ds-gutter)] pt-3 lg:flex">
        <TextTabs options={TABS} value={tab} onChange={onTab} label="Explore" size="lg" />
        <div className="ml-auto flex min-w-0 items-center gap-2 pb-2">
          <div className="min-w-0 max-w-[18rem]">{placeButton}</div>
          {createButton(false)}
        </div>
      </div>

      {searching && <SearchOverlay onClose={() => setSearching(false)} scope={{ label: searchLabel, onSearch: onScopedSearch }} />}
      <SiteMenu open={account} onClose={() => setAccount(false)} whatsapp={whatsapp} profileFirst />
      <CreateHostSheet open={creating} onClose={() => setCreating(false)} tab={tab} photo={heroPhoto} />
    </>
  );
}

/**
 * Text tabs with one underline that slides to the chosen tab (no pills); the
 * main row's underline glows softly. A real tablist: arrow keys, Home and End.
 * `even`: equal columns, labels centred (the main row on phones).
 */
export function TextTabs<T extends string>({ options, value, onChange, label, size = 'md', even = false, testPrefix = 'explore-tab' }: {
  options: { value: T; label: string }[]; value: T; onChange: (value: T) => void; label: string; size?: 'sm' | 'md' | 'lg'; even?: boolean; testPrefix?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const labels = useRef<(HTMLSpanElement | null)[]>([]);
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null);
  const index = Math.max(0, options.findIndex((t) => t.value === value));
  useLayoutEffect(() => {
    const measure = () => {
      const btn = refs.current[index]; const text = labels.current[index];
      if (btn && text) setBar({ left: btn.offsetLeft + text.offsetLeft - 6, width: text.offsetWidth + 12 });
    };
    measure();
    window.addEventListener('resize', measure);
    // Web fonts can change the widths after first paint.
    void document.fonts?.ready.then(measure);
    return () => window.removeEventListener('resize', measure);
  }, [index, options.length]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const n = options.length;
    const next = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className={cx('relative flex', even ? 'justify-between' : size === 'lg' ? 'gap-8' : size === 'sm' ? 'gap-5' : 'gap-6')} data-testid={`${testPrefix}s`}>
      {options.map((t, i) => {
        const active = t.value === value;
        return (
          <button key={t.value} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" aria-selected={active} tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.value)} onKeyDown={(e) => onKey(e, i)} data-testid={`${testPrefix}-${t.value}`}
            className={cx('relative whitespace-nowrap tracking-[-0.01em] transition-colors duration-[var(--ds-dur-base)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus',
              even && 'flex-1 text-center',
              size === 'lg' ? 'h-12 text-[1.0625rem] font-bold' : size === 'sm' ? 'h-11 text-[0.875rem] font-semibold' : 'h-11 text-[0.9375rem] font-bold',
              active ? (size === 'sm' ? 'text-ds-primary-strong' : 'text-ds-ink') : 'text-ds-ink-muted hover:text-ds-ink')}>
            <span ref={(el) => { labels.current[i] = el; }}>{t.label}</span>
          </button>
        );
      })}
      <span aria-hidden className={cx('pointer-events-none absolute -bottom-px left-0 rounded-full bg-ds-primary transition-[transform,width] duration-[var(--ds-dur-slow)] ease-ds-emphasized', size === 'sm' ? 'h-[2px]' : 'h-[3px] shadow-[0_0_14px_2px_var(--ds-primary-glow,transparent)]')}
        style={bar ? { width: bar.width, transform: `translateX(${bar.left}px)` } : { width: 0 }} />
    </div>
  );
}

/* ----------------------------- Create & Host ----------------------------- */

interface CreateOption { key: string; title: string; body: string; href: string; icon: ReactNode }

const svg = (d: ReactNode) => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>;
const I = {
  run: svg(<><circle cx="14" cy="4.5" r="1.8" /><path d="m6 20 3.5-5 3 2.5L14 13l3 2.5h3M9 10.5 11.5 8l3 2-1.5 3" /></>),
  spark: svg(<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" />),
  people: svg(<><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.2a3 3 0 0 1 0 5.6M17.5 14a5.5 5.5 0 0 1 3 5" /></>),
  moon: svg(<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />),
  glass: svg(<><path d="M7 3h10l-1 7a4 4 0 0 1-8 0L7 3ZM12 14v7M8.5 21h7" /></>),
  flag: svg(<><path d="M5 21V4M5 4h11l-2 4 2 4H5" /></>),
  group: svg(<><circle cx="12" cy="7.5" r="3" /><path d="M6 20a6 6 0 0 1 12 0M4 11.5a2.3 2.3 0 1 1 2-3.6M20 11.5a2.3 2.3 0 1 0-2-3.6" /></>),
  book: svg(<><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15Z" /><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5" /></>),
  ticket: svg(<><path d="M3 8a2 2 0 0 0 0 4v0a2 2 0 0 1 0 4v2h18v-2a2 2 0 0 1 0-4 2 2 0 0 1 0-4V6H3v2Z" /><path d="M14 6v12" strokeDasharray="2 2" /></>),
  grid: svg(<><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><path d="M16.5 13.5v6M13.5 16.5h6" /></>),
};

/**
 * Every option opens an existing creation flow, unchanged: the host builder
 * (/host, which keeps its own review, visibility and approval rules), the
 * Social & Nightlife composer, the community request (reviewed by the team)
 * and group creation inside a community.
 */
const CREATE: Record<Tab, { intro: string; options: CreateOption[] }> = {
  activities: {
    intro: 'Host something people can join. Some kinds are checked by the team before they go live.',
    options: [
      { key: 'sports', title: 'Sports & fitness', body: 'Runs, matches, rides and workouts', href: '/host?group=sports', icon: I.run },
      { key: 'activities', title: 'Activity', body: 'Creative sessions and things to do together', href: '/host?group=activities', icon: I.spark },
      { key: 'meetups', title: 'Meetup', body: 'Hangouts, networking and interest groups', href: '/host?group=meetups', icon: I.people },
      { key: 'nightlife', title: 'Nightlife', body: 'Nights out and parties · 18+', href: '/host?group=nightlife', icon: I.moon },
      { key: 'gathering', title: 'Social get-together', body: 'House party, rooftop, brunch — live as soon as you publish', href: '/experiences/nightlife/new', icon: I.glass },
    ],
  },
  communities: {
    intro: 'Main communities are created by Enhakkore. Request a new one, or start a group inside a community.',
    options: [
      { key: 'request', title: 'Request a community', body: 'Suggest a new community — the team reviews every request', href: '/experiences/suggest', icon: I.flag },
      { key: 'group', title: 'Start a group', body: 'Pick a community, then create a group for your area or purpose', href: '/experiences/communities', icon: I.group },
      { key: 'study', title: 'Study group', body: 'An academic or professional learning group', href: '/experiences/study-groups/new', icon: I.book },
    ],
  },
  events: {
    intro: 'Concerts, conferences, exhibitions and more. Events are checked by the team before they go live.',
    options: [
      { key: 'event', title: 'Create an event', body: 'Concerts, conferences, festivals and workshops', href: '/host?group=events', icon: I.ticket },
    ],
  },
};

export function CreateHostSheet({ open, onClose, tab, photo }: { open: boolean; onClose: () => void; tab: Tab; photo?: string }) {
  const set = CREATE[tab];
  return (
    <Sheet open={open} onClose={onClose} title="Create & host" description={set.intro}>
      {photo && (
        <div className="relative mb-3 aspect-[3/1] overflow-hidden rounded-ds-md bg-ds-surface-sunken" aria-hidden>
          <SmartImage src={photo} alt="" sizes="(max-width: 640px) 100vw, 480px" />
          <span className="absolute inset-0 bg-gradient-to-r from-black/45 to-transparent" />
          <span className="absolute bottom-2.5 left-3 text-[0.6875rem] font-bold uppercase tracking-[0.16em] text-white">{tab === 'activities' ? 'Activities' : tab === 'communities' ? 'Communities' : 'Events'}</span>
        </div>
      )}
      <ul className="grid gap-2 pt-1" data-testid="explore-create-sheet">
        {set.options.map((o) => (
          <li key={o.key}>
            <Link href={o.href} onClick={onClose} data-testid={`create-${o.key}`}
              className="group flex min-h-[4.25rem] items-center gap-3 rounded-ds-md border border-ds-line bg-ds-surface-raised p-3 transition-[border-color,transform] duration-[var(--ds-dur-base)] hover:border-ds-primary active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-ds-sm bg-ds-primary-soft text-ds-primary-strong">{o.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[0.9375rem] font-semibold text-ds-ink">{o.title}</span>
                <span className="block text-[0.8125rem] leading-snug text-ds-ink-muted">{o.body}</span>
              </span>
              <DsIcon.chevronRight size={18} className="shrink-0 text-ds-ink-faint transition-transform group-hover:translate-x-0.5" />
            </Link>
          </li>
        ))}
      </ul>
      <Link href="/host" onClick={onClose} data-testid="create-all" className="mt-4 flex min-h-11 items-center justify-center gap-2 rounded-full text-[0.875rem] font-semibold text-ds-primary-strong hover:bg-ds-primary-soft">
        {I.grid}<span>All ways to host, and your drafts</span>
      </Link>
    </Sheet>
  );
}
