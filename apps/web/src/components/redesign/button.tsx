'use client';

import Link from 'next/link';
import { badgeCount, holdToDelete } from '@enhakkore/design-tokens/redesign';
import { useEffect, useRef, useState, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import { Dots, Icon, cx, type RedesignIcon } from './base';
import { lessMotion } from './spring';

interface Look {
  /** main: the one main action on a screen. quiet: everything else. text: the least. danger: removes something. */
  kind?: 'main' | 'quiet' | 'text' | 'danger';
  /** large is 48 high, small is 44. */
  size?: 'large' | 'small';
  icon?: RedesignIcon;
  full?: boolean;
  children: ReactNode;
}
const look = ({ kind = 'main', size = 'large', full }: Partial<Look>, className?: string) => cx('en-btn', `en-btn-${kind}`, size === 'small' && 'en-btn-small', full && 'en-btn-full', className);

export type ButtonProps = Look & { busy?: boolean; busyLabel?: string } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>;

/**
 * While `busy` it keeps its width and its focus, ignores presses and says so.
 * It is not `disabled` then, because a disabled button drops keyboard focus.
 */
export function Button({ kind, size, icon, full, busy, busyLabel = 'Loading', className, children, onClick, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={look({ kind, size, full }, className)}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={(e) => (busy ? e.preventDefault() : onClick?.(e))}
      {...rest}
    >
      <span className="en-btn-in">{icon && <Icon name={icon} size={20} />}{children}</span>
      {busy && <span className="en-btn-busy"><Dots label={busyLabel} /></span>}
    </button>
  );
}

/** Goes to another page. Looks like a button, works like a link. */
export function ButtonLink({ kind, size, icon, full, className, children, href, ...rest }: Look & { href: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'children'>) {
  return (
    <Link href={href} className={look({ kind, size, full }, className)} {...rest}>
      <span className="en-btn-in">{icon && <Icon name={icon} size={20} />}{children}</span>
    </Link>
  );
}

/** A picture-only button. `label` is what a screen reader says. */
export function IconButton({ icon, label, count, filled, className, type = 'button', ...rest }: { icon: RedesignIcon; label: string; count?: number; filled?: boolean } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  const badge = badgeCount(count);
  return (
    <button type={type} aria-label={badge ? `${label}, ${badge}` : label} className={cx('en-icon-btn', className)} {...rest}>
      <Icon name={icon} filled={filled} size={24} />
      {badge && <span className="en-badge en-badge-corner" aria-hidden="true">{badge}</span>}
    </button>
  );
}

export interface ToggleButtonProps {
  icon: Extract<RedesignIcon, 'heart' | 'bookmark' | 'star' | 'bell'>;
  on: boolean;
  onChange: (on: boolean) => void;
  /** Says what it does and stays the same; the pressed state carries on or off. */
  label: string;
  /** drop: a drop lands and the shape fills from there. fill: it fills from the bottom. */
  effect?: 'drop' | 'fill';
  count?: number;
  disabled?: boolean;
  className?: string;
}

/**
 * Like, save, follow. The page owns `on`. Tapping again mid-way turns it around
 * at once: the old animation is dropped, never queued.
 */
export function ToggleButton({ icon, on, onChange, label, effect = 'fill', count, disabled, className }: ToggleButtonProps) {
  const [taps, setTaps] = useState(0);
  const press = (e: MouseEvent) => {
    e.stopPropagation();
    setTaps((n) => n + 1);
    if (!on && !lessMotion()) navigator.vibrate?.(8);
    onChange(!on);
  };
  return (
    <button type="button" disabled={disabled} aria-pressed={on} aria-label={count === undefined ? label : `${label}, ${count}`} className={cx('en-toggle', `en-toggle-${effect}`, className)} onClick={press}>
      <span className="en-toggle-art" data-play={taps > 0 ? (on ? 'on' : 'off') : undefined} key={taps}>
        <Icon name={icon} size={25} />
        <Icon name={icon} filled size={25} className="en-toggle-paint" />
        {effect === 'drop' && taps > 0 && on && (
          <svg className="en-splash" viewBox="-40 -40 80 80" aria-hidden="true">
            <path className="en-splash-drop" d="M0-7C0-7 4.2-1.5 4.2 1.2A4.2 4.2 0 0 1-4.2 1.2C-4.2-1.5 0-7 0-7Z" />
            <circle className="en-splash-ring" r="23" /><circle className="en-splash-ring en-late" r="30" />
          </svg>
        )}
      </span>
      {count !== undefined && <span className="en-toggle-count" aria-hidden="true">{count}</span>}
    </button>
  );
}

/**
 * Deletes after a deliberate one-second hold. Letting go early cancels, and the
 * bar runs back from where it was. Space or Enter can be held in the same way.
 * Someone who cannot hold (a screen reader or a switch sends a single click)
 * gets a second step instead: press once, then press again to confirm.
 */
export function HoldButton({ children, confirmLabel, hint, onConfirm, icon = 'trash-2', full, disabled }: { children: ReactNode; confirmLabel: string; hint: string; onConfirm: () => void; icon?: RedesignIcon; full?: boolean; disabled?: boolean }) {
  const [holding, setHolding] = useState(false);
  const [asked, setAsked] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const byHand = useRef(false);
  const start = () => {
    if (disabled || holding) return;
    byHand.current = true;
    setHolding(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setHolding(false);
      navigator.vibrate?.(16);
      onConfirm();
    }, holdToDelete);
  };
  const stop = () => {
    clearTimeout(timer.current);
    setHolding(false);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!asked) return;
    const t = setTimeout(() => setAsked(false), 5000);
    return () => clearTimeout(t);
  }, [asked]);
  const held = (e: { key: string }) => e.key === ' ' || e.key === 'Enter';
  return (
    <button
      type="button"
      disabled={disabled}
      title={hint}
      className={look({ kind: 'danger', full }, 'en-hold')}
      data-holding={holding || undefined}
      onPointerDown={(e) => e.button === 0 && start()}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => { if (held(e)) { e.preventDefault(); if (!e.repeat) start(); } }}
      onKeyUp={(e) => { if (held(e)) { e.preventDefault(); stop(); byHand.current = false; } }}
      onBlur={stop}
      onClick={() => {
        // A finger or a key already went through start(); only assistive technology clicks without one.
        if (byHand.current) { byHand.current = false; return; }
        if (asked) { setAsked(false); onConfirm(); } else setAsked(true);
      }}
    >
      <span className="en-hold-bar" aria-hidden="true" />
      <span className="en-btn-in"><Icon name={icon} size={20} />{asked ? confirmLabel : children}</span>
      <span className="en-only-read" aria-live="polite">{asked ? confirmLabel : ''}</span>
    </button>
  );
}
