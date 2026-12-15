import Link from 'next/link';
import type { ReactNode } from 'react';
import { cx } from '@/components/ui';
import { SmartImage } from './SmartImage';
import type { ImageCategory } from './imageUtils';
import { DemoMark } from './Badge';
import { DsIcon } from './icons';

export interface MediaCardProps {
  href: string;
  title: string;
  image?: string | null;
  /** Short line above the title: a category or a date. */
  eyebrow?: string | null;
  /** Where (city, country) — shown with a pin. */
  location?: string | null;
  /** Further facts, each only if real (never invented ratings or prices). */
  meta?: (string | null | undefined | false)[];
  /** Badges over the photo (top-left). */
  badges?: ReactNode;
  /** A control over the photo (top-right), e.g. Save. Rendered outside the link. */
  action?: ReactNode;
  category?: ImageCategory;
  /** Demo records always carry the demo mark. */
  isDemo?: boolean;
  /** Load this photo first (the first card on screen). */
  priority?: boolean;
  className?: string;
  prefetch?: boolean;
}

function Meta({ location, meta, tone = 'muted' }: { location?: string | null; meta?: MediaCardProps['meta']; tone?: 'muted' | 'light' }) {
  const lines = (meta ?? []).filter(Boolean) as string[];
  if (!location && lines.length === 0) return null;
  return (
    <p className={cx('mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.8125rem]', tone === 'light' ? 'text-white/85' : 'text-ds-ink-muted')}>
      {location && (
        <span className="inline-flex min-w-0 items-center gap-1">
          <DsIcon.location size={14} className="shrink-0" />
          <span className="truncate">{location}</span>
        </span>
      )}
      {lines.map((line) => (
        <span key={line} className="truncate">{line}</span>
      ))}
    </p>
  );
}

function Overlays({ badges, isDemo, action }: Pick<MediaCardProps, 'badges' | 'isDemo' | 'action'>) {
  return (
    <>
      {(badges || isDemo) && (
        <span className="absolute left-2.5 top-2.5 z-[1] flex flex-wrap gap-1">
          {isDemo && <DemoMark />}
          {badges}
        </span>
      )}
      {action && <span className="absolute right-1.5 top-1.5 z-[2]">{action}</span>}
    </>
  );
}

const LINK = 'group block rounded-ds-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ds-focus';
const ZOOM = 'transition-transform duration-[var(--ds-dur-slow)] ease-ds-standard group-hover:scale-[1.03]';

/**
 * Editorial feature: a large photo with the title set over a soft scrim.
 * For the one story that leads a section (Featured, Worth discovering).
 */
export function FeatureCard({ href, title, image, eyebrow, location, meta, badges, action, category, isDemo, priority, className, prefetch }: MediaCardProps) {
  return (
    <div className={cx('relative', className)}>
      <Link href={href} prefetch={prefetch} className={LINK}>
        <div className="relative aspect-[4/5] overflow-hidden rounded-ds-lg bg-ds-surface-sunken sm:aspect-[16/10]">
          <SmartImage src={image} alt="" category={category} priority={priority} sizes="(max-width: 640px) 100vw, (max-width: 1280px) 66vw, 800px" className={ZOOM} />
          <span className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/75 via-black/30 to-transparent" aria-hidden />
          <span className="absolute inset-x-0 bottom-0 p-4 text-white md:p-6">
            {eyebrow && <span className="block text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-white/85">{eyebrow}</span>}
            <span className="mt-1 block font-display text-[1.5rem] leading-[1.1] md:text-[1.875rem]">{title}</span>
            <Meta location={location} meta={meta} tone="light" />
          </span>
        </div>
      </Link>
      <Overlays badges={badges} isDemo={isDemo} action={action} />
    </div>
  );
}

/**
 * Horizontal photo card: a photo rail item, title and facts beneath the
 * photo, no box. Width is set by the rail (`className`).
 */
export function PhotoCard({ href, title, image, eyebrow, location, meta, badges, action, category, isDemo, priority, className, prefetch }: MediaCardProps) {
  return (
    <div className={cx('relative', className)}>
      <Link href={href} prefetch={prefetch} className={LINK}>
        <div className="relative aspect-[4/3] overflow-hidden rounded-ds-md bg-ds-surface-sunken">
          <SmartImage src={image} alt="" category={category} priority={priority} sizes="(max-width: 640px) 78vw, (max-width: 1024px) 40vw, 320px" className={ZOOM} />
        </div>
        <div className="pt-2.5">
          {eyebrow && <p className="truncate text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-primary-strong">{eyebrow}</p>}
          <h3 className="mt-0.5 line-clamp-2 text-[0.9375rem] font-semibold leading-snug text-ds-ink">{title}</h3>
          <Meta location={location} meta={meta} />
        </div>
      </Link>
      <Overlays badges={badges} isDemo={isDemo} action={action} />
    </div>
  );
}

/**
 * Compact location card: a small square photo beside the name and place —
 * for dense lists ("Around you", search results). A hairline separates rows.
 */
export function CompactCard({ href, title, image, eyebrow, location, meta, badges, category, isDemo, className, prefetch }: Omit<MediaCardProps, 'action' | 'priority'>) {
  return (
    <Link href={href} prefetch={prefetch} className={cx(LINK, 'flex items-center gap-3 py-2.5', className)}>
      <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-ds-sm bg-ds-surface-sunken">
        <SmartImage src={image} alt="" category={category} sizes="64px" />
      </span>
      <span className="min-w-0 flex-1">
        {eyebrow && <span className="block truncate text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-primary-strong">{eyebrow}</span>}
        <span className="block truncate text-[0.9375rem] font-semibold text-ds-ink">{title}</span>
        <Meta location={location} meta={meta} />
        {(isDemo || badges) && <span className="mt-1 flex flex-wrap gap-1">{isDemo && <DemoMark />}{badges}</span>}
      </span>
      <DsIcon.chevronRight size={18} className="shrink-0 text-ds-ink-faint" />
    </Link>
  );
}

/**
 * Two-column tile: a square photo with the name over it — for destination
 * grids and category grids (two across on phones, more on wide screens).
 */
export function TileCard({ href, title, image, eyebrow, location, badges, action, category, isDemo, priority, className, prefetch }: Omit<MediaCardProps, 'meta'>) {
  return (
    <div className={cx('relative', className)}>
      <Link href={href} prefetch={prefetch} className={LINK}>
        <div className="relative aspect-square overflow-hidden rounded-ds-md bg-ds-surface-sunken">
          <SmartImage src={image} alt="" category={category} priority={priority} sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 240px" className={ZOOM} />
          <span className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/70 to-transparent" aria-hidden />
          <span className="absolute inset-x-0 bottom-0 p-3 text-white">
            {eyebrow && <span className="block truncate text-[0.625rem] font-bold uppercase tracking-[0.12em] text-white/85">{eyebrow}</span>}
            <span className="block truncate text-[0.9375rem] font-semibold leading-tight">{title}</span>
            {location && <span className="block truncate text-[0.75rem] text-white/85">{location}</span>}
          </span>
        </div>
      </Link>
      <Overlays badges={badges} isDemo={isDemo} action={action} />
    </div>
  );
}
