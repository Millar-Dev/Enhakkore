'use client';

import { Children, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { DsIcon } from '@/components/ds';
import { cx } from '@/components/ui';

/**
 * Explore's horizontal carousels (Featured, Upcoming, Around you, Worldwide).
 *
 * Geometry, with no negative margins: the scroller spans its container and
 * its inline padding is the page gutter, so the first card starts one gutter
 * from the left edge and, scrolled to the end, the last card ends one gutter
 * from the right edge. scroll-padding-inline is the gutter too, so snapped
 * cards line up with the page text. Card width comes from the container:
 * (track − gaps) / cards-per-view, with a fractional cards-per-view so the
 * next card deliberately peeks (about 15–20% of a card on phones).
 *
 * Motion: native scrolling (touch momentum, trackpad, horizontal wheel) with
 * mandatory start snapping, so a swipe always settles on a card start (or the
 * very end). overscroll-behavior-x: contain keeps the page from sliding
 * sideways. Arrow buttons scroll by one card (smooth, or instant with reduced
 * motion), are disabled at the ends and are real buttons. Dots follow the
 * actual scroll position and are decorative (the arrows are the control).
 */

export interface CarouselPer { base: number; sm?: number; md?: number; lg?: number }

function stepOf(el: HTMLElement) {
  const first = el.children[0] as HTMLElement | undefined;
  const second = el.children[1] as HTMLElement | undefined;
  return first ? (second ? second.offsetLeft - first.offsetLeft : first.offsetWidth) : el.clientWidth;
}

export function useCarousel() {
  const ref = useRef<HTMLUListElement>(null);
  const [state, setState] = useState({ canPrev: false, canNext: false, positions: 1, active: 0 });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const step = stepOf(el);
    const max = Math.max(0, el.scrollWidth - el.clientWidth);
    const x = el.scrollLeft;
    const positions = max <= 1 || step <= 0 ? 1 : Math.floor(max / step) + 1 + (max % step > 2 ? 1 : 0);
    const active = max <= 1 ? 0 : x >= max - 2 ? positions - 1 : Math.min(positions - 1, Math.round(x / step));
    const next = { canPrev: x > 2, canNext: x < max - 2, positions, active };
    setState((s) => (s.canPrev === next.canPrev && s.canNext === next.canNext && s.positions === positions && s.active === active ? s : next));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const onScroll = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    measure();
    return () => { el.removeEventListener('scroll', onScroll); ro.disconnect(); cancelAnimationFrame(frame); };
  }, [measure]);
  const go = useCallback((dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dir * stepOf(el), behavior: reduce ? 'auto' : 'smooth' });
  }, []);
  return { ref, ...state, prev: () => go(-1), next: () => go(1) };
}
export type CarouselApi = ReturnType<typeof useCarousel>;

export function CarouselTrack({ api, label, per, children, className, testId }: { api: CarouselApi; label: string; per: CarouselPer; children: ReactNode; className?: string; testId?: string }) {
  const vars = { '--per-base': per.base, '--per-sm': per.sm ?? per.base, '--per-md': per.md ?? per.sm ?? per.base, '--per-lg': per.lg ?? per.md ?? per.sm ?? per.base } as CSSProperties;
  return (
    <ul
      ref={api.ref}
      aria-label={label}
      data-testid={testId ?? 'explore-carousel'}
      style={{ ...vars, paddingInline: 'var(--ds-gutter)', scrollPaddingInline: 'var(--ds-gutter)' }}
      className={cx(
        'no-scrollbar flex snap-x snap-mandatory gap-[var(--rail-gap)] overflow-x-auto overscroll-x-contain py-2 [--rail-gap:0.75rem] [-webkit-overflow-scrolling:touch] md:[--rail-gap:1rem]',
        '[--per:var(--per-base)] sm:[--per:var(--per-sm)] md:[--per:var(--per-md)] lg:[--per:var(--per-lg)]',
        className,
      )}
    >
      {Children.map(children, (child) => child && (
        <li className="shrink-0 snap-start" style={{ width: 'calc((100% - var(--rail-gap) * (var(--per) - 1)) / var(--per))' }} data-testid="carousel-item">
          {child}
        </li>
      ))}
    </ul>
  );
}

const ARROW = 'inline-flex h-9 w-9 items-center justify-center rounded-full border border-ds-line-strong/70 bg-ds-surface-raised text-ds-ink shadow-ds-1 transition-[opacity,border-color,transform] duration-[var(--ds-dur-base)] hover:border-ds-primary motion-safe:active:scale-90 disabled:pointer-events-none disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus';

/** Previous / next, one card at a time. Hidden on phones (swipe), shown from md up. */
export function CarouselArrows({ api, label, className }: { api: CarouselApi; label: string; className?: string }) {
  if (!api.canPrev && !api.canNext) return null;
  return (
    <div className={cx('hidden items-center gap-1.5 md:flex', className)}>
      <button type="button" className={ARROW} onClick={api.prev} disabled={!api.canPrev} aria-label={`Previous: ${label}`} data-testid="carousel-prev">
        <DsIcon.back size={17} />
      </button>
      <button type="button" className={ARROW} onClick={api.next} disabled={!api.canNext} aria-label={`Next: ${label}`} data-testid="carousel-next">
        <DsIcon.chevronRight size={18} strokeWidth={2.2} />
      </button>
    </div>
  );
}

/** Position dots: they follow the real scroll position; hidden when everything fits. */
export function CarouselDots({ api }: { api: CarouselApi }) {
  if (api.positions <= 1) return null;
  return (
    <div className="mt-1.5 flex justify-center gap-1.5" aria-hidden data-testid="carousel-dots">
      {Array.from({ length: api.positions }, (_, i) => (
        <span key={i} data-active={i === api.active ? '1' : undefined} className={cx('h-1.5 rounded-full transition-[width,background-color] duration-[var(--ds-dur-base)] ease-ds-standard', i === api.active ? 'w-4 bg-ds-primary' : 'w-1.5 bg-ds-line-strong')} />
      ))}
    </div>
  );
}
