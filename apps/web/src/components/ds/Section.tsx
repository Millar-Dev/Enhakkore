import Link from 'next/link';
import type { ReactNode } from 'react';
import { cx } from '@/components/ui';
import { DsIcon } from './icons';

/**
 * A titled group of content with an optional "View all". Grouping is done by
 * whitespace and a small title, not by a box. The "View all" link names its
 * section for screen readers ("View all: Upcoming near you").
 */
export function Section({
  title,
  context,
  viewAllHref,
  onViewAll,
  viewAllLabel = 'View all',
  children,
  className,
  id,
}: {
  title: string;
  /** One quiet line under the title, e.g. "In Arusha, this week". */
  context?: ReactNode;
  viewAllHref?: string;
  /** For an in-page "View all" state (e.g. Explore's full-screen listing). */
  onViewAll?: () => void;
  viewAllLabel?: string;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  const action = viewAllHref ? (
    <Link href={viewAllHref} aria-label={`${viewAllLabel}: ${title}`} className={ACTION}>
      {viewAllLabel}
      <DsIcon.chevronRight size={16} strokeWidth={2.2} />
    </Link>
  ) : onViewAll ? (
    <button type="button" onClick={onViewAll} aria-label={`${viewAllLabel}: ${title}`} className={ACTION}>
      {viewAllLabel}
      <DsIcon.chevronRight size={16} strokeWidth={2.2} />
    </button>
  ) : null;
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section id={id} aria-labelledby={headingId} className={cx('py-5 md:py-7', className)}>
      <div className="mb-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id={headingId} className="truncate text-[1.0625rem] font-bold tracking-[-0.01em] text-ds-ink md:text-[1.1875rem]">{title}</h2>
          {context && <p className="mt-0.5 truncate text-[0.8125rem] text-ds-ink-muted">{context}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

const ACTION =
  '-mr-2 inline-flex min-h-11 shrink-0 items-center gap-0.5 rounded-full px-2 text-[0.8125rem] font-semibold text-ds-primary-strong ' +
  'hover:bg-ds-primary-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus';

/** A horizontal rail of cards that snaps, scrolls inside itself, and grids up on wide screens when asked. */
export function Rail({ children, className, label, gridFrom }: { children: ReactNode; className?: string; label?: string; /** Becomes a grid of this many columns from lg up. */ gridFrom?: 3 | 4 | 5 }) {
  return (
    <ul
      aria-label={label}
      className={cx(
        'no-scrollbar -mx-[var(--ds-gutter)] flex snap-x snap-mandatory gap-3 overflow-x-auto px-[var(--ds-gutter)] pb-1 md:gap-4',
        gridFrom === 3 && 'lg:mx-0 lg:grid lg:grid-cols-3 lg:overflow-visible lg:px-0',
        gridFrom === 4 && 'lg:mx-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:px-0',
        gridFrom === 5 && 'lg:mx-0 lg:grid lg:grid-cols-5 lg:overflow-visible lg:px-0',
        className,
      )}
    >
      {children}
    </ul>
  );
}
