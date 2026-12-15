'use client';

import Link from 'next/link';
import { useRef, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '@/components/ui';
import { DsIcon } from './icons';

const CHIP =
  'inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-[0.8125rem] font-semibold ' +
  'transition-[background-color,border-color,color] duration-[var(--ds-dur-base)] ease-ds-standard ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus';
const OFF = 'border-ds-line bg-ds-surface-raised text-ds-ink hover:border-ds-line-strong';
const ON = 'border-transparent bg-ds-primary-soft text-ds-primary-strong';

/** A static chip (a label, or a link to a filtered view). */
export function Chip({ href, icon, active = false, children, className }: { href?: string; icon?: ReactNode; active?: boolean; children: ReactNode; className?: string }) {
  const cls = cx(CHIP, active ? ON : OFF, className);
  if (href) return <Link href={href} aria-current={active ? 'true' : undefined} className={cls}>{icon}{children}</Link>;
  return <span className={cls}>{icon}{children}</span>;
}

/**
 * A toggle chip for filters. Pressed state is announced (`aria-pressed`) and
 * shown with a check, not by colour alone.
 */
export function FilterChip({ selected, onToggle, icon, children, className, ...rest }: { selected: boolean; onToggle: (next: boolean) => void; icon?: ReactNode; children: ReactNode; className?: string } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'onToggle' | 'aria-pressed'>) {
  return (
    <button type="button" aria-pressed={selected} onClick={() => onToggle(!selected)} className={cx(CHIP, selected ? ON : OFF, className)} {...rest}>
      {selected ? <DsIcon.check size={15} strokeWidth={2.2} /> : icon}
      {children}
    </button>
  );
}

/** A sideways-scrolling row of chips that never drags the page. */
export function ChipRow({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <div role={label ? 'group' : undefined} aria-label={label} className={cx('no-scrollbar -mx-[var(--ds-gutter)] flex gap-2 overflow-x-auto px-[var(--ds-gutter)] py-1', className)}>
      {children}
    </div>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  /** Small count after the label (only real counts). */
  count?: number;
}

/**
 * Segmented tabs (e.g. Activities · Communities · Events). A real tablist:
 * arrow keys move between options, Home/End jump. `idPrefix` links each tab
 * to its panel when the caller renders panels with matching ids.
 */
export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  label,
  idPrefix,
  variant = 'pill',
  kind = 'tabs',
  className,
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  idPrefix?: string;
  /** pill: a filled track (compact screens); underline: a hairline tab bar. */
  variant?: 'pill' | 'underline';
  /** tabs: switches panels (tablist). radio: picks a setting (radiogroup). */
  kind?: 'tabs' | 'radio';
  className?: string;
}) {
  const radio = kind === 'radio';
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (event: KeyboardEvent, index: number) => {
    let next = -1;
    if (event.key === 'ArrowRight') next = (index + 1) % options.length;
    if (event.key === 'ArrowLeft') next = (index - 1 + options.length) % options.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = options.length - 1;
    if (next < 0) return;
    event.preventDefault();
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div
      role={radio ? 'radiogroup' : 'tablist'}
      aria-label={label}
      className={cx(
        'no-scrollbar flex max-w-full overflow-x-auto',
        variant === 'pill' ? 'gap-1 rounded-full bg-ds-surface-sunken p-1' : 'gap-5 border-b border-ds-line',
        className,
      )}
    >
      {options.map((option, index) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => { refs.current[index] = el; }}
            type="button"
            role={radio ? 'radio' : 'tab'}
            id={idPrefix && !radio ? `${idPrefix}-tab-${option.value}` : undefined}
            aria-controls={idPrefix && !radio ? `${idPrefix}-panel-${option.value}` : undefined}
            aria-selected={radio ? undefined : active}
            aria-checked={radio ? active : undefined}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKey(event, index)}
            className={cx(
              'relative inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap text-[0.8125rem] font-semibold',
              'transition-[background-color,color,box-shadow] duration-[var(--ds-dur-base)] ease-ds-standard',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus',
              variant === 'pill'
                ? cx('h-9 flex-1 rounded-full px-4', active ? 'bg-ds-surface-raised text-ds-ink shadow-ds-1' : 'text-ds-ink-muted hover:text-ds-ink')
                : cx('h-11 px-0.5', active ? 'text-ds-ink after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-ds-primary' : 'text-ds-ink-muted hover:text-ds-ink'),
            )}
          >
            {option.icon}
            {option.label}
            {typeof option.count === 'number' && <span className="text-[0.75rem] font-medium text-ds-ink-muted">{option.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
