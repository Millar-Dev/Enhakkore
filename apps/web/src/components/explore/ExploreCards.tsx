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

const STAR = <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="m12 2.8 2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8L12 2.8Z" /></svg>;

/**
 * The editorial feature: a landscape photo, a Featured pill, the title, a
 * short subtitle, the place and a round "Explore" arrow. Never an ad banner:
 * no prices, no urgency.
 */
export function FeatureStory({ c, priority }: { c: Card; priority?: boolean }) {
  const save = SAVE_TYPE[c.type];
  const subtitle = c.summary || [c.category, dateLine(c)].filter(Boolean).join(' · ');
  return (
    <div className="relative h-full">
      <Link href={c.href} prefetch={false} className={cx(LINK, 'h-full')} data-testid="explore-featured-card" aria-label={`Explore ${c.title}`}>
        <div className="relative aspect-[16/10] overflow-hidden rounded-ds-lg bg-ds-ground ring-1 ring-inset ring-white/10 sm:aspect-[2/1] lg:aspect-[3/1]">
          <SmartImage src={c.image} alt="" category={imageCat(c)} priority={priority} sizes="(max-width: 640px) 90vw, (max-width: 1280px) 88vw, 1200px" className={ZOOM} />
          <span className="absolute inset-0 bg-gradient-to-r from-black/75 via-black/35 to-transparent" aria-hidden />
          <span className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/60 to-transparent" aria-hidden />
          <span className="absolute inset-0 flex flex-col justify-between p-4 text-white sm:p-6 lg:p-8">
            <span className="flex flex-wrap items-center gap-1.5 pr-12">
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-ds-primary/70 bg-black/45 px-3 py-1 text-[0.75rem] font-semibold text-[#f5c160] backdrop-blur-md">
                {STAR}Featured
              </span>
              {c.isDemo && <DemoMark />}
              {c.official && <Badge tone="overlay">{c.type === 'COMMUNITY' ? 'Official' : 'By Enhakkore'}</Badge>}
            </span>
            <span className="flex items-end gap-3">
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 text-[1.375rem] font-bold leading-[1.1] tracking-[-0.01em] sm:text-[1.875rem] lg:text-[2.5rem]">{c.title}</span>
                {subtitle && <span className="mt-1 line-clamp-1 text-[0.875rem] text-white/85 lg:text-[1rem]">{subtitle}</span>}
                {placeLine(c) && (
                  <span className="mt-1.5 flex items-center gap-1 text-[0.8125rem] text-white/90 lg:text-[0.875rem]">
                    <DsIcon.location size={15} className="shrink-0 text-ds-primary-strong" /><span className="truncate">{placeLine(c)}</span>
                  </span>
                )}
              </span>
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-ds-primary text-ds-primary-ink shadow-ds-2 transition-transform duration-[var(--ds-dur-base)] motion-safe:group-hover:translate-x-0.5 lg:h-14 lg:w-14" aria-hidden>
                <DsIcon.arrowRight size={22} strokeWidth={2.2} />
              </span>
            </span>
          </span>
        </div>
      </Link>
      {save && <span className="absolute right-2.5 top-2.5 z-[2]"><SaveHeart type={save} id={c.id} title={c.title} /></span>}
    </div>
  );
}

/* -------------------------------- cards ---------------------------------- */

/**
 * The activity / event / community card: the photo carries the words (a
 * scrim for legibility), a date tab and the save heart on top, then title,
 * place, participants and — for dated items — the registration status and
 * a Join (open) or View action. Joining itself happens on the detail page
 * (approval, payment and rules live there), so the action opens it.
 */
export function ExploreCard({ c, priority, lead, showAction = true, shape = 'card' }: { c: Card; priority?: boolean; /** Replaces the place line (distance, or the country for worldwide). */ lead?: ReactNode; showAction?: boolean; /** card 4:3 (Upcoming, listings) · wide 16:10 (Around you, Worldwide) */ shape?: 'card' | 'wide' }) {
  const save = SAVE_TYPE[c.type];
  const date = c.startsAt ? dayMonth(c.startsAt) : null;
  const count = c.count > 0 ? `${c.count.toLocaleString()} ${c.countLabel}` : null;
  const open = c.registration === 'OPEN';
  const action = c.type === 'COMMUNITY' ? 'View' : open ? (c.type === 'EVENT' ? 'Register' : 'Join') : 'View';
  return (
    <div className="relative h-full transition-transform duration-[var(--ds-dur-base)] ease-ds-standard motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[0.985]" data-testid="explore-card-inner">
      <Link href={c.href} prefetch={false} className={LINK} aria-label={`${c.title}${c.startsAt ? `, ${dateLine(c)}` : ''}`}>
        <div className={cx('relative overflow-hidden rounded-ds-lg bg-ds-ground shadow-ds-1 ring-1 ring-inset ring-white/10', shape === 'wide' ? 'aspect-[16/10]' : 'aspect-[4/3]')}>
          <SmartImage src={c.image} alt="" category={imageCat(c)} priority={priority} sizes="(max-width: 640px) 80vw, (max-width: 1024px) 45vw, 300px" className={ZOOM} />
          <span className="absolute inset-x-0 bottom-0 h-[70%] bg-gradient-to-t from-black/85 via-black/45 to-transparent" aria-hidden />
          <span className="absolute inset-x-0 bottom-0 flex items-end gap-2 p-3 text-white">
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-[0.9375rem] font-bold leading-snug [text-shadow:0_1px_2px_rgb(0_0_0/0.4)]">{c.title}</span>
              <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[0.75rem] text-white/90">
                <DsIcon.location size={13} className="shrink-0 text-ds-primary-strong" />
                <span className="truncate">{lead ?? whereLine(c) ?? 'Place to be announced'}</span>
              </span>
              {(count || (showAction && c.registration && !open)) && (
                <span className="mt-1 flex min-w-0 items-center gap-2 text-[0.75rem] text-white/90">
                  {count && <span className="inline-flex items-center gap-1"><DsIcon.people size={14} className="shrink-0" />{count}</span>}
                  {showAction && c.registration && !open && <Status c={c} tone="overlay" />}
                </span>
              )}
            </span>
            {showAction && (
              <span className={cx('inline-flex h-8 shrink-0 items-center rounded-full border px-3.5 text-[0.8125rem] font-semibold backdrop-blur-sm transition-colors',
                open || c.type === 'COMMUNITY' ? 'border-ds-primary text-ds-primary-strong group-hover:bg-ds-primary group-hover:text-ds-primary-ink' : 'border-white/50 text-white group-hover:border-white')}>
                {action}
              </span>
            )}
          </span>
        </div>
      </Link>
      <span className="pointer-events-none absolute left-2.5 top-2.5 z-[1] flex flex-wrap items-start gap-1">
        {date && (
          <span className="grid min-w-[2.6rem] place-items-center rounded-ds-sm bg-white px-1.5 py-1 text-center leading-none text-[#0c1526] shadow-ds-1">
            <span className="text-[0.5625rem] font-bold uppercase tracking-[0.1em] text-[#9a5f00]">{date.month}</span>
            <span className="mt-0.5 text-[1.0625rem] font-bold">{date.day}</span>
          </span>
        )}
        {c.isDemo && <DemoMark />}
        {c.official && <Badge tone="overlay">{c.type === 'COMMUNITY' ? 'Official' : 'By Enhakkore'}</Badge>}
      </span>
      {save && <span className="absolute right-1.5 top-1.5 z-[2]"><SaveHeart type={save} id={c.id} title={c.title} /></span>}
    </div>
  );
}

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
