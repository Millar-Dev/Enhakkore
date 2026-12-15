import type { ReactNode } from 'react';
import { BackLink } from '@/components/ui/BackLink';
import { cx } from '@/components/ui';
import { DsIcon } from './icons';

/**
 * The compact contextual header that replaces oversized page headings. The
 * navigation already says which destination you are in, so this only adds
 * context: where (a city or country), what (a short title), and the page's
 * own actions. One line on phones; the title never exceeds 1.375rem.
 */
export function ContextHeader({
  title,
  context,
  contextIcon,
  back,
  actions,
  children,
  sticky = false,
  className,
}: {
  title: string;
  /** A short line above the title, e.g. "Dar es Salaam, Tanzania" or "Explore". */
  context?: ReactNode;
  contextIcon?: ReactNode;
  /** Shows a back button; a string is the fallback when there is no history. */
  back?: string | true;
  /** Icon buttons or a small button, right-aligned. */
  actions?: ReactNode;
  /** A row under the title (chips, segmented tabs, a search field). */
  children?: ReactNode;
  sticky?: boolean;
  className?: string;
}) {
  return (
    <header
      className={cx(
        'bg-ds-surface/95 text-ds-ink',
        sticky && 'sticky top-0 z-30 border-b border-ds-line backdrop-blur-md',
        className,
      )}
    >
      <div className="mx-auto flex min-h-14 w-full max-w-7xl items-center gap-2 px-[var(--ds-gutter)] py-2">
        {back && (
          <BackLink
            fallback={typeof back === 'string' ? back : '/'}
            className="-ml-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ds-ink hover:bg-ds-surface-sunken"
          >
            <DsIcon.back size={22} />
          </BackLink>
        )}
        <div className="min-w-0 flex-1">
          {context && (
            <p className="flex items-center gap-1 truncate text-[0.75rem] font-medium text-ds-ink-muted">
              {contextIcon ?? null}
              <span className="truncate">{context}</span>
            </p>
          )}
          <h1 className="truncate text-[1.125rem] font-bold leading-tight tracking-[-0.01em] md:text-[1.375rem]">{title}</h1>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      </div>
      {children && <div className="mx-auto w-full max-w-7xl px-[var(--ds-gutter)] pb-3">{children}</div>}
    </header>
  );
}
