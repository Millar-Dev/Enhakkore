'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '@/components/ui';
import { IconButton } from './Button';
import { DsIcon } from './icons';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * The one sheet for the website.
 *
 * - Phones: a bottom sheet that rises from the bottom edge, with a grab bar,
 *   respecting the safe area and the on-screen keyboard.
 * - Tablets and computers: a centred dialog (`desktop="center"`) or a panel
 *   from the right edge (`desktop="side"`).
 *
 * Accessible as a modal dialog: focus moves in and is trapped, Esc and the
 * backdrop close it, focus returns to whatever opened it, and the page behind
 * does not scroll. Motion follows the motion tokens (none with reduced motion).
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  desktop = 'center',
  size = 'md',
  initialFocus,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  /** Sticky actions at the bottom (e.g. "Clear" and "Show 24 results"). */
  footer?: ReactNode;
  desktop?: 'center' | 'side';
  size?: 'sm' | 'md' | 'lg';
  /** CSS selector inside the sheet to focus first (default: the first control). */
  initialFocus?: string;
}) {
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => setMounted(true), []);

  // Open / close with a short exit animation.
  useEffect(() => {
    if (open) {
      opener.current = document.activeElement;
      setVisible(true);
      return;
    }
    if (!visible) return;
    const t = window.setTimeout(() => setVisible(false), 200);
    return () => window.clearTimeout(t);
  }, [open, visible]);

  // Focus in, trap, Esc, scroll lock, focus back.
  useEffect(() => {
    if (!open) return;
    const node = panel.current;
    const first = (initialFocus && node?.querySelector<HTMLElement>(initialFocus)) || node?.querySelector<HTMLElement>(FOCUSABLE) || node;
    window.requestAnimationFrame(() => first?.focus());
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (items.length === 0) { event.preventDefault(); node.focus(); return; }
      const firstItem = items[0]!;
      const lastItem = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === firstItem) { event.preventDefault(); lastItem.focus(); }
      else if (!event.shiftKey && document.activeElement === lastItem) { event.preventDefault(); firstItem.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = prevOverflow;
      const back = opener.current as HTMLElement | null;
      if (back && typeof back.focus === 'function') back.focus();
    };
  }, [open, onClose, initialFocus]);

  if (!mounted || (!open && !visible)) return null;
  const shown = open && visible;

  return createPortal(
    <div className={cx('fixed inset-0 z-[70] flex items-end justify-center md:p-6', desktop === 'side' ? 'md:items-stretch md:justify-end md:p-0' : 'md:items-center')}>
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close"
        onClick={onClose}
        className={cx('absolute inset-0 bg-ds-scrim transition-opacity duration-[var(--ds-dur-base)] ease-ds-standard', shown ? 'opacity-100' : 'opacity-0')}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={cx(
          'relative flex max-h-[min(88svh,100%)] w-full flex-col bg-ds-surface-raised text-ds-ink shadow-ds-3 outline-none',
          'rounded-t-[1.25rem] pb-[env(safe-area-inset-bottom)]',
          'transition-[transform,opacity] duration-[var(--ds-dur-slow)] ease-ds-standard',
          shown ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0 md:translate-y-3',
          desktop === 'side'
            ? cx('md:h-full md:max-h-none md:rounded-none md:pb-0', size === 'lg' ? 'md:w-[34rem]' : 'md:w-[26rem]', shown ? 'md:translate-x-0' : 'md:translate-x-8 md:translate-y-0')
            : cx('md:rounded-ds-lg md:pb-0', size === 'sm' ? 'md:max-w-sm' : size === 'lg' ? 'md:max-w-2xl' : 'md:max-w-lg'),
        )}
      >
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-ds-line md:hidden" aria-hidden />
        <div className="flex items-start gap-3 px-5 pb-2 pt-3 md:pt-5">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-[1.0625rem] font-bold leading-snug">{title}</h2>
            {description && <p id={descId} className="mt-0.5 text-[0.8125rem] text-ds-ink-muted">{description}</p>}
          </div>
          <IconButton label="Close" onClick={onClose} size={40} className="-mr-2 -mt-1">
            <DsIcon.close size={20} />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">{children}</div>
        {footer && <div className="flex shrink-0 items-center gap-2 border-t border-ds-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
