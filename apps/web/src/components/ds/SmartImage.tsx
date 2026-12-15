'use client';

import Image, { type ImageLoader, type ImageProps } from 'next/image';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { API_URL } from '@/lib/api';
import { cx } from '@/components/ui';
import { DsIcon } from './icons';

/* ------------------------------------------------------------------------
   Where an image may be resized
   ------------------------------------------------------------------------ */

const OPTIMISED_HOSTS = ['res.cloudinary.com', 'images.unsplash.com', 'localhost', '127.0.0.1'];
const API_WIDTHS = [160, 320, 480, 640, 960, 1280, 1920];

const API_ORIGIN = (() => {
  try {
    return new URL(API_URL).origin;
  } catch {
    return '';
  }
})();

/** Asks our API for a copy close to the width the browser needs, not the 2000px original. */
const apiUploadLoader: ImageLoader = ({ src, width }) => `${src}?w=${API_WIDTHS.find((w) => w >= width) ?? API_WIDTHS[API_WIDTHS.length - 1]}`;

function isApiUpload(src: string): boolean {
  if (!API_ORIGIN || !src.startsWith(`${API_ORIGIN}/uploads/`)) return false;
  return /\.(webp|jpe?g|png|avif)$/i.test(src);
}

/**
 * How next/image should treat a source: our API's uploads get the API's own
 * resizer, our site and the allowed hosts go through the optimiser, anything
 * else (a link pasted in the control centre, Wikimedia, Google) is shown as-is
 * rather than failing in the optimiser.
 */
export function imageStrategy(src: string, unoptimized?: boolean): { loader?: ImageLoader; unoptimized: boolean } {
  if (unoptimized !== undefined) return { unoptimized };
  if (isApiUpload(src)) return { loader: apiUploadLoader, unoptimized: false };
  if (!/^https?:\/\//.test(src)) return { unoptimized: false };
  try {
    const u = new URL(src);
    const ok = OPTIMISED_HOSTS.includes(u.hostname) && (!['localhost', '127.0.0.1'].includes(u.hostname) || u.port === '4000');
    return { unoptimized: !ok };
  } catch {
    return { unoptimized: true };
  }
}

/* ------------------------------------------------------------------------
   Fallback
   ------------------------------------------------------------------------ */

export type ImageCategory = 'food' | 'stay' | 'venue' | 'attraction' | 'event' | 'community' | 'travel' | 'impact' | 'person' | 'default';

/** Maps the codebase's section keys and category names to a placeholder style. */
export function categoryFor(value?: string | null): ImageCategory {
  const v = (value ?? '').toUpperCase();
  if (!v) return 'default';
  if (/FOOD|RESTAURANT|CAF|CUISINE|DINING|BAR/.test(v)) return 'food';
  if (/STAY|HOTEL|LODGE|RESORT|APARTMENT|VILLA|GUEST|HOSTEL/.test(v)) return 'stay';
  if (/VENUE|HALL|ROOFTOP|SPACE/.test(v)) return 'venue';
  if (/ATTRACTION|PARK|BEACH|MUSEUM|VIEW|NATURE|HERITAGE/.test(v)) return 'attraction';
  if (/EVENT|CONCERT|FESTIVAL|VOTING/.test(v)) return 'event';
  if (/COMMUNIT|GROUP|CLUB|ACTIVIT/.test(v)) return 'community';
  if (/TRIP|TRAVEL|TOUR|SAFARI|DESTINATION/.test(v)) return 'travel';
  if (/IMPACT|PROJECT|DONAT|WSC/.test(v)) return 'impact';
  return 'default';
}

const FALLBACK: Record<ImageCategory, { tone: string; icon: ReactNode }> = {
  food: { tone: 'bg-ds-coral-soft text-ds-coral-ink', icon: <DsIcon.food size={28} /> },
  stay: { tone: 'bg-ds-sky-soft text-ds-sky-ink', icon: <DsIcon.stay size={28} /> },
  venue: { tone: 'bg-ds-lavender-soft text-ds-lavender-ink', icon: <DsIcon.venue size={28} /> },
  attraction: { tone: 'bg-ds-citrus-soft text-ds-citrus-ink', icon: <DsIcon.attraction size={28} /> },
  event: { tone: 'bg-ds-lavender-soft text-ds-lavender-ink', icon: <DsIcon.ticket size={28} /> },
  community: { tone: 'bg-ds-primary-soft text-ds-primary-strong', icon: <DsIcon.people size={28} /> },
  travel: { tone: 'bg-ds-sky-soft text-ds-sky-ink', icon: <DsIcon.travel size={28} /> },
  impact: { tone: 'bg-ds-coral-soft text-ds-coral-ink', icon: <DsIcon.impact size={28} /> },
  person: { tone: 'bg-ds-surface-sunken text-ds-ink-muted', icon: <DsIcon.user size={28} /> },
  default: { tone: 'bg-ds-surface-sunken text-ds-ink-muted', icon: <DsIcon.image size={28} /> },
};

/**
 * What shows when a photo is missing or fails: a quiet tinted ground with the
 * category's line icon (and an optional short label). Never the browser's
 * broken-image box, never a stock photo standing in for the real place.
 */
export function ImageFallback({ category = 'default', label, className, fill = true }: { category?: ImageCategory; label?: string; className?: string; fill?: boolean }) {
  const look = FALLBACK[category];
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cx(
        'flex flex-col items-center justify-center gap-1.5 overflow-hidden',
        'bg-[radial-gradient(120%_80%_at_20%_0%,rgb(255_255_255/0.55),transparent_60%)]',
        fill && 'absolute inset-0',
        look.tone,
        className,
      )}
    >
      <span className="opacity-80">{look.icon}</span>
      {label && <span className="max-w-[80%] truncate text-[0.6875rem] font-semibold opacity-80">{label}</span>}
    </span>
  );
}

/* ------------------------------------------------------------------------
   SmartImage
   ------------------------------------------------------------------------ */

type Status = 'loading' | 'loaded' | 'error';

export interface DsSmartImageProps extends Omit<ImageProps, 'src' | 'alt' | 'placeholder' | 'onError' | 'onLoad'> {
  src?: string | null;
  alt: string;
  /** Picks the fallback's icon and tint. */
  category?: ImageCategory;
  /** Short text shown in the fallback (e.g. the place's category). */
  fallbackLabel?: string;
  /** Classes for the wrapper (size, radius, aspect ratio). */
  wrapperClassName?: string;
}

/**
 * Progressive, failure-proof photo for cards and galleries.
 *
 * - A shimmer holds the space until the photo arrives, then it fades in.
 * - Lazy by default (`priority` for the first photo on screen); always pass
 *   `sizes` that match the layout so phones download phone-sized images.
 * - Any failure (404, a revoked Google photo, a dead hotlink) swaps to a
 *   category placeholder. Errors that happen before hydration are caught too.
 *
 * Renders a positioned wrapper that fills its parent (`fill`, the default) —
 * give the parent a size or aspect ratio.
 */
export function SmartImage({ src, alt, category = 'default', fallbackLabel, wrapperClassName, className, fill = true, unoptimized, sizes, priority, ...rest }: DsSmartImageProps) {
  const [status, setStatus] = useState<Status>(src ? 'loading' : 'error');
  const ref = useRef<HTMLImageElement | null>(null);
  useEffect(() => setStatus(src ? 'loading' : 'error'), [src]);
  // An image that finished (or failed) before React attached its handlers.
  useEffect(() => {
    const img = ref.current;
    if (!img || !img.complete) return;
    setStatus(img.naturalWidth > 0 ? 'loaded' : 'error');
  }, [src]);

  const strategy = src ? imageStrategy(src, unoptimized) : null;
  return (
    <span className={cx(fill ? 'absolute inset-0 block overflow-hidden' : 'relative inline-block overflow-hidden', wrapperClassName)}>
      {status === 'loading' && <span className="enh-shimmer absolute inset-0" aria-hidden />}
      {status === 'error' || !src || !strategy ? (
        <ImageFallback category={category} label={fallbackLabel} />
      ) : (
        <Image
          ref={ref}
          src={src}
          alt={alt}
          fill={fill}
          sizes={sizes ?? (fill ? '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw' : undefined)}
          priority={priority}
          loading={priority ? undefined : 'lazy'}
          loader={strategy.loader}
          unoptimized={strategy.unoptimized}
          onLoad={() => setStatus('loaded')}
          onError={() => setStatus('error')}
          className={cx(
            'object-cover transition-[opacity,filter,transform] duration-[var(--ds-dur-slow)] ease-ds-standard',
            status === 'loaded' ? 'opacity-100 blur-0' : 'opacity-0 blur-sm',
            className,
          )}
          {...rest}
        />
      )}
    </span>
  );
}
