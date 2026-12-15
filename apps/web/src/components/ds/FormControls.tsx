'use client';

import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';
import { cx } from '@/components/ui';
import { DsIcon } from './icons';

/**
 * Form controls in the redesign's language: soft wells instead of boxed
 * inputs, tap-to-pick choice cards and chips instead of drop-downs, and a
 * stepper for counts. Every control is a real native input underneath, so
 * `name`, `required`, FormData and browser validation behave exactly as with
 * a plain form.
 *
 * Added for the Travel and Impact redesign (stage "travel"). Import directly
 * from '@/components/ds/FormControls'.
 */

export const fieldClass =
  'block w-full min-w-0 rounded-ds-md border border-ds-line bg-ds-surface-raised px-3.5 text-[0.9375rem] text-ds-ink ' +
  'placeholder:text-ds-ink-faint transition-[border-color,box-shadow] duration-[var(--ds-dur-fast)] ease-ds-standard ' +
  'hover:border-ds-line-strong focus:border-ds-primary focus:outline-none focus:ring-[3px] focus:ring-ds-primary/20 ' +
  'disabled:opacity-50 aria-[invalid=true]:border-ds-danger';

/** A labelled field: label, the control, then a hint or an error. */
export function Field({ label, hint, error, optional, children, className }: { label: ReactNode; hint?: ReactNode; error?: string | null; optional?: boolean; children: ReactNode; className?: string }) {
  return (
    <label className={cx('grid min-w-0 content-start gap-1.5', className)}>
      <span className="text-[0.8125rem] font-semibold text-ds-ink">
        {label}
        {optional && <span className="ml-1 font-normal text-ds-ink-muted">(optional)</span>}
      </span>
      {children}
      {error ? <span className="text-[0.75rem] font-medium text-ds-danger">{error}</span> : hint ? <span className="text-[0.75rem] text-ds-ink-muted">{hint}</span> : null}
    </label>
  );
}

export function TextInput({ className, invalid, ...props }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input aria-invalid={invalid || undefined} className={cx(fieldClass, 'h-12', className)} {...props} />;
}

export function TextArea({ className, invalid, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  return <textarea aria-invalid={invalid || undefined} className={cx(fieldClass, 'min-h-[6.5rem] py-3 leading-relaxed', className)} {...props} />;
}

/**
 * A tap-to-pick card around a native radio (or checkbox). The checked state is
 * shown by the border, the tint and a tick — never by colour alone.
 */
export function ChoiceCard({
  title,
  description,
  aside,
  icon,
  className,
  type = 'radio',
  ...input
}: { title: ReactNode; description?: ReactNode; aside?: ReactNode; icon?: ReactNode; className?: string; type?: 'radio' | 'checkbox' } & Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'title'>) {
  return (
    <label
      className={cx(
        'group relative flex min-w-0 cursor-pointer items-start gap-3 rounded-ds-md border border-ds-line bg-ds-surface-raised p-3.5',
        'transition-[border-color,background-color,box-shadow] duration-[var(--ds-dur-base)] ease-ds-standard hover:border-ds-line-strong',
        'has-[:checked]:border-ds-primary has-[:checked]:bg-ds-primary-soft/60 has-[:checked]:shadow-ds-1',
        'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ds-focus',
        'has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-55',
        className,
      )}
    >
      <input type={type} className="peer sr-only" {...input} />
      <span
        aria-hidden
        className={cx(
          'mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center border-2 border-ds-line-strong text-transparent',
          type === 'radio' ? 'rounded-full' : 'rounded-[0.375rem]',
          'peer-checked:border-ds-primary peer-checked:bg-ds-primary peer-checked:text-ds-primary-ink',
        )}
      >
        <DsIcon.check size={13} strokeWidth={3} />
      </span>
      {icon && <span className="mt-0.5 shrink-0 text-ds-ink-muted" aria-hidden>{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block text-[0.9375rem] font-semibold leading-snug text-ds-ink">{title}</span>
        {description && <span className="mt-0.5 block text-[0.8125rem] leading-snug text-ds-ink-muted">{description}</span>}
      </span>
      {aside && <span className="shrink-0 text-right text-[0.875rem] font-semibold text-ds-ink">{aside}</span>}
    </label>
  );
}

/** A compact chip around a native radio or checkbox (for short options). */
export function ChoiceChip({ children, className, type = 'radio', ...input }: { children: ReactNode; className?: string; type?: 'radio' | 'checkbox' } & Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return (
    <label
      className={cx(
        'relative inline-flex min-h-10 shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-full border border-ds-line bg-ds-surface-raised px-3.5 text-[0.8125rem] font-semibold text-ds-ink',
        'transition-[background-color,border-color,color] duration-[var(--ds-dur-base)] ease-ds-standard hover:border-ds-line-strong',
        'has-[:checked]:border-transparent has-[:checked]:bg-ds-primary-soft has-[:checked]:text-ds-primary-strong',
        'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ds-focus',
        'has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50',
        className,
      )}
    >
      <input type={type} className="peer sr-only" {...input} />
      <DsIcon.check size={14} strokeWidth={2.4} className="hidden peer-checked:block" />
      {children}
    </label>
  );
}

/**
 * A − n + stepper for a count. `onChange` gets the next value, already kept
 * within [min, max]. Pass `name` to submit the value with a form.
 */
export function Stepper({ value, onChange, min = 1, max = 99, label, unit, name, decrementLabel, incrementLabel }: { value: number; onChange: (next: number) => void; min?: number; max?: number; label: string; unit?: (n: number) => string; name?: string; decrementLabel?: string; incrementLabel?: string }) {
  const btn =
    'inline-flex h-11 w-11 items-center justify-center rounded-full border border-ds-line-strong bg-ds-surface-raised text-ds-ink transition-[background-color,transform] duration-[var(--ds-dur-fast)] ' +
    'hover:bg-ds-surface-sunken active:scale-[0.94] disabled:pointer-events-none disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus';
  return (
    <div role="group" aria-label={label} className="inline-flex items-center gap-3">
      <button type="button" className={btn} aria-label={decrementLabel ?? `Fewer ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M5 12h14" /></svg>
      </button>
      <output aria-live="polite" className="min-w-[4.5rem] text-center">
        <span className="block text-[1.25rem] font-bold leading-none tabular-nums text-ds-ink">{value}</span>
        {unit && <span className="mt-0.5 block text-[0.6875rem] font-medium text-ds-ink-muted">{unit(value)}</span>}
      </output>
      <button type="button" className={btn} aria-label={incrementLabel ?? `More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        <DsIcon.plus size={18} strokeWidth={2.2} />
      </button>
      {name && <input type="hidden" name={name} value={value} />}
    </div>
  );
}

/** A tick-box line (terms, consent) with the box drawn in the system's style. */
export function CheckLine({ children, className, ...input }: { children: ReactNode; className?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return (
    <label className={cx('relative flex cursor-pointer items-start gap-3 text-[0.8125rem] leading-snug text-ds-ink-muted', className)}>
      <input type="checkbox" className="peer sr-only" {...input} />
      <span
        aria-hidden
        className="mt-px inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[0.375rem] border-2 border-ds-line-strong text-transparent transition-colors peer-checked:border-ds-primary peer-checked:bg-ds-primary peer-checked:text-ds-primary-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ds-focus"
      >
        <DsIcon.check size={13} strokeWidth={3} />
      </span>
      <span>{children}</span>
    </label>
  );
}

/** A numbered step in a vertical stepper: the number, a title, then the step's content. */
export function FormStep({ n, title, hint, children, last = false }: { n: number; title: string; hint?: ReactNode; children: ReactNode; last?: boolean }) {
  return (
    <fieldset className="relative grid grid-cols-[2rem_1fr] gap-x-3">
      <legend className="sr-only">{title}</legend>
      <span aria-hidden className="relative z-[1] inline-flex h-8 w-8 items-center justify-center rounded-full bg-ds-ink text-[0.8125rem] font-bold text-ds-surface">{n}</span>
      {!last && <span aria-hidden className="absolute bottom-0 left-4 top-9 w-px -translate-x-1/2 bg-ds-line" />}
      <div className={cx('min-w-0', last ? 'pb-0' : 'pb-6')}>
        <p className="pt-1 text-[0.9375rem] font-bold text-ds-ink" aria-hidden>{title}</p>
        {hint && <p className="mt-0.5 text-[0.8125rem] text-ds-ink-muted">{hint}</p>}
        <div className="mt-3">{children}</div>
      </div>
    </fieldset>
  );
}
