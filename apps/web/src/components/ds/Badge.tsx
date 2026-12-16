import type { ReactNode } from 'react';
import { cx } from '@/components/ui';

export type DsBadgeTone = 'neutral' | 'primary' | 'coral' | 'citrus' | 'sky' | 'lavender' | 'success' | 'warning' | 'danger' | 'demo' | 'overlay';

const TONES: Record<DsBadgeTone, string> = {
  neutral: 'bg-ds-surface-sunken text-ds-ink',
  primary: 'bg-ds-primary-soft text-ds-primary-strong',
  coral: 'bg-ds-coral-soft text-ds-coral-ink',
  citrus: 'bg-ds-citrus-soft text-ds-citrus-ink',
  sky: 'bg-ds-sky-soft text-ds-sky-ink',
  lavender: 'bg-ds-lavender-soft text-ds-lavender-ink',
  success: 'bg-ds-success-soft text-ds-success',
  warning: 'bg-ds-warning-soft text-ds-warning',
  danger: 'bg-ds-danger-soft text-ds-danger',
  /* Demo content must never pass for real: ink on white with a dashed edge, legible on any photo. */
  demo: 'border border-dashed border-ds-ink/60 bg-ds-surface-raised text-ds-ink',
  overlay: 'bg-black/55 text-white backdrop-blur-md',
};

/** A small status label. Text is always the meaning; colour only supports it. */
export function Badge({ tone = 'neutral', icon, children, className, title }: { tone?: DsBadgeTone; icon?: ReactNode; children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={cx('inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[0.6875rem] font-semibold tracking-[0.01em]', TONES[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

/** The existing "demo" marking, in the new look: every demo record carries it. */
export function DemoMark({ className, label = 'Demo' }: { className?: string; label?: string }) {
  return (
    <Badge tone="demo" className={className} title="Demonstration content — not a real listing.">
      {label}
    </Badge>
  );
}
