'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Badge, DemoMark, SmartImage, DsIcon, type ImageCategory } from '@/components/ds';
import { cx } from '@/components/ui';

/**
 * Explore's cards. Image-led, one ratio per kind (feature 16:9 on phones and
 * 21:9 wide, cards 4:3), the text under the photo (overlays only where the
 * photo carries the words, with a scrim for legibility). Every fact shown is
 * a real field of the card: date, place, participants and registration
 * status; nothing is filled in when it is missing.
 */

export type Tab = 'activities' | 'communities' | 'events';
export interface Card {
  type: 'ACTIVITY' | 'GATHERING' | 'EVENT' | 'COMMUNITY';
  id: string; slug: string; title: string; href: string; image: string | null; summary: string | null;
  category: string | null; chip: string; city: string | null; country: string | null; countryCode?: string | null; where: string | null;
  startsAt: string | null; recurring: boolean; count: number; countLabel: string; capacity: number | null;
  host: string | null; registration: 'OPEN' | 'FULL' | 'CLOSED' | null; official: boolean; global: boolean;
  /** A demonstration record (only ever true in a local preview). */
  isDemo?: boolean;
  /** Marked featured by the team. Older cached answers may not have it. */
  featured?: boolean;
  /** Only on sort=near answers. */
  distanceKm?: number | null;
}

export const flag = (code: string) => (/^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '🌍');
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' });
const dayMonth = (iso: string) => {
  const d = new Date(iso);
  return {
    day: d.toLocaleString('en-GB', { day: 'numeric', timeZone: 'Africa/Dar_es_Salaam' }),
    month: d.toLocaleString('en-GB', { month: 'short', timeZone: 'Africa/Dar_es_Salaam' }),
  };
};
const SAVE_TYPE: Record<Card['type'], string | null> = { ACTIVITY: 'ACTIVITY', EVENT: 'EVENT', COMMUNITY: 'COMMUNITY', GATHERING: null };

export const imageCat = (c: Card): ImageCategory => (c.type === 'EVENT' ? 'event' : 'community');
export const dateLine = (c: Card) => (c.startsAt ? when(c.startsAt) : c.recurring ? 'Repeats — see the dates' : c.type === 'COMMUNITY' ? null : 'Date to be announced');
export const whereLine = (c: Card) => (c.global ? 'Worldwide' : c.where ?? ([c.city, c.country].filter(Boolean).join(', ') || null));
/** "City, Country" — for cards outside the visitor's country, where the country matters. */
export const placeLine = (c: Card) => (c.global ? 'Worldwide' : [c.city, c.country].filter(Boolean).join(', ') || c.where);
export function countLine(c: Card) {
  return c.count > 0 ? `${c.count.toLocaleString()} ${c.countLabel}${c.capacity ? ` of ${c.capacity}` : ''}` : c.type === 'COMMUNITY' ? 'Be one of the first to join' : c.capacity ? `${c.capacity} places` : null;
}
export function distanceLine(c: Card, home: string) {
  if (c.distanceKm == null) return null;
  if (c.distanceKm < 5) return home ? `In ${home}` : 'Right here';
  return `${c.distanceKm.toLocaleString()} km away`;
}

/** Registration status, only from the card's real `registration` field. */
export function Status({ c, tone = 'solid' }: { c: Card; tone?: 'solid' | 'overlay' }) {
  if (c.registration === 'FULL') return <Badge tone={tone === 'overlay' ? 'overlay' : 'danger'}>Full</Badge>;
  if (c.registration === 'CLOSED') return <Badge tone={tone === 'overlay' ? 'overlay' : 'neutral'}>{c.type === 'EVENT' ? 'Ended' : 'Closed'}</Badge>;
  if (c.registration === 'OPEN') return <Badge tone={tone === 'overlay' ? 'overlay' : 'success'}>{c.type === 'EVENT' ? 'Registration open' : 'Open to join'}</Badge>;
  return null;
}

const LINK = 'group block rounded-ds-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ds-focus';
const ZOOM = 'transition-transform duration-[var(--ds-dur-slow)] ease-ds-standard group-hover:scale-[1.03]';

/* ------------------------------- featured -------------------------------- */

/**
 * The editorial feature: a landscape photo, the title over a soft scrim, a
 * short subtitle, the place and a clear "Explore" action. Never an ad banner:
 * no prices, no urgency.
 */
export function FeatureStory({ c, priority, wide = false }: { c: Card; priority?: boolean; wide?: boolean }) {
  const save = SAVE_TYPE[c.type];
  const subtitle = c.summary || [c.category, dateLine(c)].filter(Boolean).join(' · ');
  return (
    <div className="relative">
      <Link href={c.href} prefetch={false} className={LINK} data-testid="explore-featured-card">
        <div className={cx('relative overflow-hidden rounded-ds-lg bg-ds-surface-sunken', wide ? 'aspect-[16/10] sm:aspect-[21/9]' : 'aspect-[16/10]')}>
          <SmartImage src={c.image} alt="" category={imageCat(c)} priority={priority} sizes="(max-width: 640px) 88vw, (max-width: 1280px) 60vw, 820px" className={ZOOM} />
          <span className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" aria-hidden />
          <span className="absolute inset-x-0 bottom-0 flex items-end gap-3 p-4 text-white md:p-6">
            <span className="min-w-0 flex-1">
              <span className="inline-flex items-center gap-1.5 text-[0.6875rem] font-bold uppercase tracking-[0.16em] text-white/85">
                <span className="h-1.5 w-1.5 rounded-full bg-ds-citrus" aria-hidden />Featured{c.category ? ` · ${c.category}` : ''}
              </span>
              <span className={cx('mt-1 line-clamp-2 block font-display leading-[1.08]', wide ? 'text-[1.5rem] md:text-[2.25rem]' : 'text-[1.375rem] md:text-[1.75rem]')}>{c.title}</span>
              {subtitle && <span className="mt-1 line-clamp-1 block text-[0.8125rem] text-white/85 md:text-[0.875rem]">{subtitle}</span>}
              {placeLine(c) && (
                <span className="mt-1.5 flex items-center gap-1 text-[0.8125rem] text-white/85">
                  <DsIcon.location size={14} className="shrink-0" /><span className="truncate">{c.countryCode ? `${flag(c.countryCode)} ` : ''}{placeLine(c)}</span>
                </span>
              )}
            </span>
            <span className="hidden shrink-0 items-center gap-1.5 rounded-full bg-white px-4 py-2.5 text-[0.8125rem] font-semibold text-[#15171f] transition-transform group-hover:translate-x-0.5 sm:inline-flex">
              Explore <DsIcon.arrowRight size={16} />
            </span>
          </span>
        </div>
      </Link>
      <span className="absolute left-3 top-3 z-[1] flex flex-wrap gap-1">
        {c.isDemo && <DemoMark />}
        {c.official && <Badge tone="overlay">{c.type === 'COMMUNITY' ? 'Official' : 'By Enhakkore'}</Badge>}
      </span>
      {save && <span className="absolute right-2 top-2 z-[2]"><SaveHeart type={save} id={c.id} title={c.title} /></span>}
    </div>
  );
}

/* -------------------------------- cards ---------------------------------- */

/**
 * The activity / event / community card. A 4:3 photo (a date tab on it for
 * dated items), title, place, participants and status, and a clear action:
 * Join where joining is open, otherwise View details. Joining itself happens
 * on the detail page (approval, payment and rules live there).
 */
export function ExploreCard({ c, priority, lead, showAction = true }: { c: Card; priority?: boolean; /** Replaces the place line (distance, or the country for worldwide). */ lead?: ReactNode; showAction?: boolean }) {
  const save = SAVE_TYPE[c.type];
  const date = c.startsAt ? dayMonth(c.startsAt) : null;
  const count = countLine(c);
  const open = c.registration === 'OPEN';
  const action = c.type === 'COMMUNITY' ? 'View community' : open ? (c.type === 'EVENT' ? 'Register' : 'Join') : 'View details';
  return (
    <div className="relative flex h-full flex-col" data-testid="explore-card-inner">
      <Link href={c.href} prefetch={false} className={cx(LINK, 'flex flex-1 flex-col')}>
        <div className="relative aspect-[4/3] overflow-hidden rounded-ds-md bg-ds-surface-sunken">
          <SmartImage src={c.image} alt="" category={imageCat(c)} priority={priority} sizes="(max-width: 640px) 76vw, (max-width: 1024px) 40vw, 300px" className={ZOOM} />
          {date && (
            <span className="absolute bottom-2.5 left-2.5 grid min-w-[2.75rem] place-items-center rounded-ds-sm bg-ds-surface-raised/95 px-2 py-1 text-center leading-none text-ds-ink shadow-ds-1 backdrop-blur">
              <span className="text-[1.0625rem] font-bold">{date.day}</span>
              <span className="mt-0.5 text-[0.625rem] font-bold uppercase tracking-[0.12em] text-ds-coral-ink">{date.month}</span>
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col pt-2.5">
          <p className="truncate text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-primary-strong">
            {c.type === 'COMMUNITY' ? c.category ?? 'Community' : dateLine(c)}
          </p>
          <h3 className="mt-0.5 line-clamp-2 text-[0.9375rem] font-semibold leading-snug text-ds-ink">{c.title}</h3>
          <p className="mt-1 flex min-w-0 items-center gap-1 text-[0.8125rem] text-ds-ink-muted">
            <DsIcon.location size={14} className="shrink-0" />
            <span className="truncate">{lead ?? whereLine(c) ?? 'Place to be announced'}</span>
          </p>
          {(count || c.registration) && (
            <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[0.75rem] text-ds-ink-muted">
              {count && <span className="inline-flex items-center gap-1"><DsIcon.people size={14} className="shrink-0" />{count}</span>}
              <Status c={c} />
            </div>
          )}
          {showAction && (
            <span className={cx('mt-3 inline-flex h-9 w-fit items-center gap-1 rounded-full px-3.5 text-[0.8125rem] font-semibold transition-colors',
              open || c.type === 'COMMUNITY' ? 'bg-ds-primary text-ds-primary-ink group-hover:bg-ds-primary-hover' : 'border border-ds-line-strong text-ds-ink group-hover:border-ds-ink')}>
              {action}<DsIcon.chevronRight size={15} strokeWidth={2.2} />
            </span>
          )}
        </div>
      </Link>
      <span className="absolute left-2.5 top-2.5 z-[1] flex flex-wrap gap-1">
        {c.isDemo && <DemoMark />}
        {c.official && <Badge tone="overlay">{c.type === 'COMMUNITY' ? 'Official' : 'By Enhakkore'}</Badge>}
      </span>
      {save && <span className="absolute right-1.5 top-1.5 z-[2]"><SaveHeart type={save} id={c.id} title={c.title} /></span>}
    </div>
  );
}

/** A sideways carousel on phones and tablets; a grid on computers. */
export function CardRail({ label, children, cols = 4 }: { label: string; children: ReactNode; cols?: 3 | 4 }) {
  return (
    <ul aria-label={label} className={cx(
      'no-scrollbar -mx-[var(--ds-gutter)] flex snap-x snap-mandatory scroll-px-[var(--ds-gutter)] gap-3 overflow-x-auto px-[var(--ds-gutter)] pb-1 md:gap-4',
      'lg:mx-0 lg:grid lg:overflow-visible lg:px-0', cols === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4',
    )}>
      {children}
    </ul>
  );
}
export const railItem = 'w-[76%] shrink-0 snap-start sm:w-[42%] md:w-[31%] lg:w-auto';

/* ---------------------- saved hearts (one request) ---------------------- */

const savedState = { ids: new Set<string>(), loaded: false, listeners: new Set<() => void>() };
export function SaveSync() {
  const { status } = useSession();
  useEffect(() => {
    if (status !== 'authenticated' || savedState.loaded) return;
    savedState.loaded = true;
    void api.get<string[]>('/community/saved/ids').then((ids) => { savedState.ids = new Set(ids); savedState.listeners.forEach((f) => f()); }).catch(() => { savedState.loaded = false; });
  }, [status]);
  return null;
}

const HEART = 'inline-flex h-10 w-10 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md transition-[background-color,transform] hover:bg-black/55 active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';
function HeartIcon({ on }: { on: boolean }) {
  return <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden fill={on ? 'var(--ds-accent-coral)' : 'none'} stroke={on ? 'var(--ds-accent-coral)' : 'currentColor'} strokeWidth="1.9" strokeLinejoin="round"><path d="M12 20.5s-7.5-4.6-9.2-9.4C1.6 7.6 3.9 4.5 7.2 4.5c2 0 3.6 1.1 4.8 2.8 1.2-1.7 2.8-2.8 4.8-2.8 3.3 0 5.6 3.1 4.4 6.6-1.7 4.8-9.2 9.4-9.2 9.4Z" /></svg>;
}
export function SaveHeart({ type, id, title }: { type: string; id: string; title: string }) {
  const { status } = useSession();
  const key = `${type}:${id}`;
  const [, tick] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const f = () => tick((n) => n + 1); savedState.listeners.add(f); return () => { savedState.listeners.delete(f); }; }, []);
  const on = savedState.ids.has(key);
  if (status !== 'authenticated') return <Link href="/signin" aria-label={`Sign in to save ${title}`} className={HEART}><HeartIcon on={false} /></Link>;
  return (
    <button type="button" disabled={busy} aria-pressed={on} aria-label={on ? `Remove ${title} from saved` : `Save ${title}`} data-testid="explore-save" className={HEART}
      onClick={async (e) => {
        e.preventDefault(); e.stopPropagation();
        setBusy(true);
        try {
          const r = await api.post<{ saved: boolean }>('/community/saved', { itemType: type, itemId: id });
          if (r.saved) savedState.ids.add(key); else savedState.ids.delete(key);
          savedState.listeners.forEach((f) => f());
        } catch { /* left as it was */ } finally { setBusy(false); }
      }}><HeartIcon on={on} /></button>
  );
}
