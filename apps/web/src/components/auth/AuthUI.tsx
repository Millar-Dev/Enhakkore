import type { InputHTMLAttributes, ReactNode } from 'react';

/*
 * Small building blocks shared by the account forms, on the design-system
 * tokens (light and dark). The `night` prop is kept so existing callers keep
 * compiling; the forms now share one look on the light auth shell.
 */

export function AuthTitle({ title, subtitle }: { title: string; subtitle?: ReactNode; night?: boolean }) {
  return (
    <div className="mb-6">
      <h1 className="text-[1.75rem] font-bold leading-tight tracking-tight text-ds-ink sm:text-[2rem] [overflow-wrap:anywhere]">{title}</h1>
      {subtitle && <p className="mt-2 text-[0.9375rem] leading-relaxed text-ds-ink-muted">{subtitle}</p>}
    </div>
  );
}

export function AuthField({ label, error, hint, trailing, night, ...props }: { label: string; error?: string; hint?: ReactNode; trailing?: ReactNode; night?: boolean } & InputHTMLAttributes<HTMLInputElement>) {
  const id = props.id ?? `f-${props.name ?? label.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[0.8125rem] font-semibold text-ds-ink">{label}</label>
      <div className="relative">
        <input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          className={`h-12 w-full rounded-ds-md border bg-ds-surface-sunken px-4 text-[1rem] text-ds-ink outline-none transition duration-[var(--ds-dur-fast)] ease-ds-standard placeholder:text-ds-ink-muted focus:border-ds-primary focus:bg-ds-surface-raised focus:ring-2 focus:ring-ds-primary/25 ${error ? 'border-ds-danger' : 'border-ds-line'} ${trailing ? 'pr-16' : ''}`}
          {...props}
        />
        {trailing && <span className="absolute inset-y-0 right-2 flex items-center">{trailing}</span>}
      </div>
      {error ? <p id={`${id}-error`} className="mt-1.5 text-[0.8125rem] text-ds-danger">{error}</p> : hint ? <p id={`${id}-hint`} className="mt-1.5 text-[0.8125rem] text-ds-ink-muted">{hint}</p> : null}
    </div>
  );
}

export const AUTH_PRIMARY = 'inline-flex h-12 w-full items-center justify-center rounded-full bg-ds-primary px-6 text-[0.9375rem] font-bold text-ds-primary-ink shadow-ds-1 transition duration-[var(--ds-dur-fast)] ease-ds-standard hover:bg-ds-primary-hover active:scale-[.98] disabled:opacity-60';
export const AUTH_SECONDARY = 'inline-flex h-12 w-full items-center justify-center rounded-full border border-ds-line-strong bg-ds-surface-raised px-6 text-[0.9375rem] font-semibold text-ds-ink transition duration-[var(--ds-dur-fast)] ease-ds-standard hover:border-ds-ink';
export const AUTH_LINK = 'inline-flex min-h-10 items-center font-semibold text-ds-primary-strong hover:underline';

/* Kept for existing callers: the same actions as the AUTH_* set. */
export const NIGHT_PRIMARY = AUTH_PRIMARY;
export const NIGHT_SECONDARY = AUTH_SECONDARY;
export const NIGHT_LINK = AUTH_LINK;

/* Shared notice styles for the forms. */
export const AUTH_ERROR = 'rounded-ds-md border border-ds-danger/30 bg-ds-danger-soft px-4 py-3 text-[0.875rem] text-ds-danger';
export const AUTH_NOTE = 'rounded-ds-md bg-ds-surface-sunken px-4 py-3 text-[0.875rem] text-ds-ink';
