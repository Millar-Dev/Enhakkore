'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { cx } from '@/components/ui';
import { DsIcon } from './icons';

/* ------------------------------- Skeleton -------------------------------- */

/**
 * Placeholder while content loads. Use it only on a first visit with nothing
 * cached: revisits show the saved content at once and refresh quietly.
 */
export function Skeleton({ className, rounded = 'md' }: { className?: string; rounded?: 'sm' | 'md' | 'lg' | 'full' }) {
  return (
    <span
      aria-hidden
      className={cx(
        'enh-shimmer block',
        rounded === 'full' ? 'rounded-full' : rounded === 'lg' ? 'rounded-ds-lg' : rounded === 'sm' ? 'rounded-ds-sm' : 'rounded-ds-md',
        className,
      )}
    />
  );
}

/** A card-shaped skeleton matching PhotoCard. */
export function CardSkeleton({ className }: { className?: string }) {
  return (
    <div className={cx('w-full', className)} aria-hidden>
      <Skeleton className="aspect-[4/3] w-full" />
      <Skeleton className="mt-3 h-3 w-1/3" rounded="sm" />
      <Skeleton className="mt-2 h-4 w-4/5" rounded="sm" />
      <Skeleton className="mt-2 h-3 w-1/2" rounded="sm" />
    </div>
  );
}

/* ------------------------------- Avatar ---------------------------------- */

const AVATAR_SIZE = { xs: 'h-7 w-7 text-[0.625rem]', sm: 'h-9 w-9 text-[0.6875rem]', md: 'h-11 w-11 text-[0.8125rem]', lg: 'h-16 w-16 text-base' } as const;
const AVATAR_TONES = ['bg-ds-primary-soft text-ds-primary-strong', 'bg-ds-coral-soft text-ds-coral-ink', 'bg-ds-sky-soft text-ds-sky-ink', 'bg-ds-lavender-soft text-ds-lavender-ink', 'bg-ds-citrus-soft text-ds-citrus-ink'];

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
}

/**
 * A person or a group. Falls back to initials on a tint picked from the name
 * when there is no photo or the photo fails to load.
 */
export function Avatar({ name, src, size = 'md', className, ring = false }: { name: string; src?: string | null; size?: keyof typeof AVATAR_SIZE; className?: string; ring?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) % 997;
  const cls = cx('inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold', AVATAR_SIZE[size], ring && 'ring-2 ring-ds-surface-raised', className);
  if (src && !failed) {
    // eslint-disable-next-line @next/next/no-img-element
    // The ref check catches a photo that failed before hydration attached onError.
    return <img ref={(img) => { if (img && img.complete && img.naturalWidth === 0) setFailed(true); }} src={src} alt={name} loading="lazy" onError={() => setFailed(true)} className={cx(cls, 'object-cover')} />;
  }
  return <span role="img" aria-label={name} className={cx(cls, AVATAR_TONES[hash % AVATAR_TONES.length])}>{initials(name)}</span>;
}

/* ------------------------------ EmptyState ------------------------------- */

/** Nothing to show yet — say why and offer the next step. No illustration filler. */
export function EmptyState({ icon, title, body, action, className }: { icon?: ReactNode; title: string; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col items-center px-6 py-10 text-center', className)}>
      <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-ds-surface-sunken text-ds-ink-muted" aria-hidden>
        {icon ?? <DsIcon.search size={22} />}
      </span>
      <p className="mt-3 text-[0.9375rem] font-semibold text-ds-ink">{title}</p>
      {body && <p className="mt-1 max-w-sm text-[0.8125rem] text-ds-ink-muted">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* -------------------------------- Toast ---------------------------------- */

type ToastItem = { id: number; message: string; tone: 'neutral' | 'success' | 'danger' };
const EVENT = 'enh:ds-toast';
let seq = 0;

/** Shows a short confirmation ("Saved", "Link copied"). Needs a <Toaster /> on the page. */
export function toast(message: string, tone: ToastItem['tone'] = 'neutral') {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<ToastItem>(EVENT, { detail: { id: (seq += 1), message, tone } }));
}

/** Where toasts appear: above the bottom navigation on phones, bottom-centre elsewhere. Announced politely. */
export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    const on = (event: Event) => {
      const item = (event as CustomEvent<ToastItem>).detail;
      setItems((list) => [...list.slice(-2), item]);
      window.setTimeout(() => setItems((list) => list.filter((x) => x.id !== item.id)), 3200);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return (
    <div aria-live="polite" role="status" className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-[80] flex flex-col items-center gap-2 px-4 md:bottom-6">
      {items.map((item) => (
        <div
          key={item.id}
          className={cx(
            'animate-rise pointer-events-auto inline-flex max-w-md items-center gap-2 rounded-full px-4 py-2.5 text-[0.8125rem] font-semibold shadow-ds-3',
            item.tone === 'danger' ? 'bg-ds-danger text-ds-surface-raised' : 'bg-ds-ink text-ds-surface',
          )}
        >
          {item.tone === 'success' && <DsIcon.check size={16} strokeWidth={2.4} />}
          {item.message}
        </div>
      ))}
    </div>
  );
}
