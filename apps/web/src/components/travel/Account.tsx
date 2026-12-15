import Link from 'next/link';
import type { ReactNode } from 'react';
import { Badge, type DsBadgeTone } from '@/components/ds/Badge';
import { SmartImage } from '@/components/ds/SmartImage';
import { Skeleton } from '@/components/ds/Feedback';
import { DsIcon } from '@/components/ds/icons';
import { cx } from '@/components/ui';

/** Status → badge tone, the same meaning as before: green confirmed/paid, amber pending, red closed, neutral done. */
export function statusTone(state: string): DsBadgeTone {
  if (['CONFIRMED', 'ACCEPTED', 'PAID', 'VALID', 'UPCOMING', 'APPROVED'].includes(state)) return 'success';
  if (['PENDING', 'PENDING_PAYMENT', 'DUE', 'APPLIED', 'AWAITING_PAYMENT', 'RECEIPT_SUBMITTED', 'UNDER_VERIFICATION'].includes(state)) return 'warning';
  if (['DECLINED', 'CANCELLED', 'REFUNDED', 'EXPIRED', 'REJECTED', 'WITHDRAWN'].includes(state)) return 'danger';
  if (['COMPLETED', 'CHECKED_IN', 'USED'].includes(state)) return 'neutral';
  return 'neutral';
}

/**
 * One booking, payment or request in the member's travel pages: a photo, the
 * title, a status badge and a few facts, the whole row a link.
 */
export function RecordRow({ href, image, kind, title, status, tone = 'neutral', lines, right, footer }: { href: string; image?: string | null; kind?: string; title: string; status?: string; tone?: DsBadgeTone; lines: (ReactNode | null | undefined | false)[]; right?: ReactNode; footer?: ReactNode }) {
  const shown = lines.filter(Boolean);
  return (
    <article className="relative flex gap-3.5 rounded-ds-lg bg-ds-surface-raised p-3 shadow-ds-1 transition-shadow duration-[var(--ds-dur-base)] hover:shadow-ds-2 md:gap-4 md:p-3.5">
      {image !== undefined && (
        <div className="relative h-[5.5rem] w-[5.5rem] shrink-0 overflow-hidden rounded-ds-md bg-ds-surface-sunken md:h-28 md:w-36">
          <SmartImage src={image} alt="" category="travel" sizes="144px" />
        </div>
      )}
      <div className={cx('min-w-0 flex-1 py-0.5', image === undefined && 'px-1.5')}>
        <div className="flex flex-wrap items-center gap-1.5">
          {kind && <span className="text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-primary-strong">{kind}</span>}
          {status && <Badge tone={tone}>{status}</Badge>}
        </div>
        <h3 className="mt-1 line-clamp-2 text-[1rem] font-bold leading-snug text-ds-ink">
          <Link href={href} className="after:absolute after:inset-0 after:rounded-ds-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-ds-focus">{title}</Link>
        </h3>
        {shown.length > 0 && <div className="mt-1 grid gap-0.5 text-[0.8125rem] text-ds-ink-muted">{shown.map((line, index) => <p key={index} className="flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">{line}</p>)}</div>}
        {footer && <div className="relative z-[1] mt-2">{footer}</div>}
      </div>
      {right ? <div className="hidden shrink-0 flex-col items-end justify-center text-right sm:flex">{right}</div> : <DsIcon.chevronRight size={18} className="hidden shrink-0 self-center text-ds-ink-faint sm:block" />}
    </article>
  );
}

export function RecordList({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cx('mt-4 grid gap-3 lg:grid-cols-2', className)}>{children}</ul>;
}

/** First visit only: the shape of the list while it loads (revisits show the saved copy instead). */
export function RecordListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <ul className="mt-4 grid gap-3 lg:grid-cols-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, index) => (
        <li key={index} className="flex gap-4 rounded-ds-lg bg-ds-surface-raised p-3.5 shadow-ds-1">
          <Skeleton className="h-[5.5rem] w-[5.5rem] shrink-0 md:h-28 md:w-36" />
          <span className="flex flex-1 flex-col gap-2 py-1"><Skeleton className="h-3 w-1/4" rounded="sm" /><Skeleton className="h-4 w-3/4" rounded="sm" /><Skeleton className="h-3 w-1/2" rounded="sm" /></span>
        </li>
      ))}
    </ul>
  );
}

/** Nothing here yet — say so plainly, and offer the next step. */
export function RecordEmpty({ title, body, links }: { title: string; body?: string; links?: { href: string; label: string; primary?: boolean }[] }) {
  return (
    <div className="mt-4 flex flex-col items-center rounded-ds-lg bg-ds-surface-raised px-6 py-10 text-center shadow-ds-1">
      <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-ds-sky-soft text-ds-sky-ink" aria-hidden><DsIcon.travel size={22} /></span>
      <p className="mt-3 text-[0.9375rem] font-semibold text-ds-ink">{title}</p>
      {body && <p className="mt-1 max-w-sm text-[0.8125rem] text-ds-ink-muted">{body}</p>}
      {links?.length ? (
        <p className="mt-4 flex flex-wrap justify-center gap-2">
          {links.map((link, index) => (
            <Link key={link.href} href={link.href} className={cx('inline-flex h-11 items-center rounded-full px-5 text-[0.875rem] font-semibold', index === 0 || link.primary ? 'bg-ds-primary text-ds-primary-ink hover:bg-ds-primary-hover' : 'border border-ds-line-strong text-ds-ink hover:border-ds-ink')}>{link.label}</Link>
          ))}
        </p>
      ) : null}
    </div>
  );
}

/** A short explanation under the page title. */
export function PageNote({ children }: { children: ReactNode }) {
  return <p className="mb-4 max-w-2xl text-[0.875rem] leading-relaxed text-ds-ink-muted">{children}</p>;
}

export function LoadError({ error }: { error: string }) {
  return <p role="alert" className="mt-4 rounded-ds-md bg-ds-danger-soft px-4 py-3 text-[0.875rem] text-ds-danger">{error}</p>;
}
