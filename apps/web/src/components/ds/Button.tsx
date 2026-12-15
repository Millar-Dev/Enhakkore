import Link from 'next/link';
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from '@/components/ui';

export type DsButtonVariant = 'primary' | 'secondary' | 'ghost';
export type DsButtonSize = 'sm' | 'md' | 'lg';

const BASE =
  'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold ' +
  'transition-[background-color,color,border-color,transform,box-shadow] duration-[var(--ds-dur-base)] ease-ds-standard ' +
  'active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45 ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus';

const VARIANTS: Record<DsButtonVariant, string> = {
  primary: 'bg-ds-primary text-ds-primary-ink hover:bg-ds-primary-hover shadow-ds-1',
  secondary: 'border border-ds-line-strong bg-ds-surface-raised text-ds-ink hover:border-ds-ink',
  ghost: 'text-ds-ink hover:bg-ds-surface-sunken',
};

/* 44px and up from "md": thumbs, not cursors. "sm" is for dense desktop rows. */
const SIZES: Record<DsButtonSize, string> = {
  sm: 'h-9 px-3.5 text-[0.8125rem]',
  md: 'h-11 px-5 text-[0.875rem]',
  lg: 'h-12 px-6 text-[0.9375rem]',
};

interface Common {
  variant?: DsButtonVariant;
  size?: DsButtonSize;
  full?: boolean;
  /** Icon before the label. */
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function buttonClass({ variant = 'primary', size = 'md', full, className }: Omit<Common, 'children' | 'icon'>) {
  return cx(BASE, VARIANTS[variant], SIZES[size], full && 'w-full', className);
}

/** The design system button: primary (ultramarine), secondary (outlined), ghost. */
export function Button({ variant, size, full, icon, className, children, type = 'button', ...rest }: Common & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} className={buttonClass({ variant, size, full, className })} {...rest}>
      {icon}
      {children}
    </button>
  );
}

/** The same look for navigation. */
export function ButtonLink({ href, variant, size, full, icon, className, children, ...rest }: Common & { href: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  return (
    <Link href={href} className={buttonClass({ variant, size, full, className })} {...rest}>
      {icon}
      {children}
    </Link>
  );
}

const ICON_VARIANTS = {
  ghost: 'text-ds-ink hover:bg-ds-surface-sunken',
  secondary: 'border border-ds-line bg-ds-surface-raised text-ds-ink hover:border-ds-line-strong',
  primary: 'bg-ds-primary text-ds-primary-ink hover:bg-ds-primary-hover',
  /** Over photography: a dark glass disc. */
  overlay: 'bg-black/45 text-white backdrop-blur-md hover:bg-black/60',
} as const;

/** A round icon-only button. `label` is required: it is the accessible name. */
export function IconButton({
  label,
  variant = 'ghost',
  size = 44,
  className,
  children,
  type = 'button',
  ...rest
}: { label: string; variant?: keyof typeof ICON_VARIANTS; size?: 36 | 40 | 44; className?: string; children: ReactNode } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'>) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cx(
        'relative inline-flex shrink-0 items-center justify-center rounded-full transition-[background-color,color,transform] duration-[var(--ds-dur-fast)] ease-ds-standard active:scale-[0.94]',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus disabled:opacity-45',
        size === 36 ? 'h-9 w-9' : size === 40 ? 'h-10 w-10' : 'h-11 w-11',
        ICON_VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
