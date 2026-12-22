'use client';

import { closesOnRelease, rubberBand, springs } from '@enhakkore/design-tokens/redesign';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { IconButton } from './button';
import { cx } from './base';
import { useBeforePaint, useSpring } from './spring';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** Read out when it opens, and shown at the top. */
  title: string;
  children: ReactNode;
  /** The sheet's main buttons, always in view under the content. */
  footer?: ReactNode;
  /** False: only the content can close it (a step that must be answered). */
  dismissible?: boolean;
  size?: 'auto' | 'tall';
  closeLabel?: string;
}

/** Open sheets lock the page behind them. The page unlocks when the last one closes. */
let locks = 0;
function lockPage() {
  const html = document.documentElement;
  if (locks++ === 0) {
    html.style.setProperty('padding-right', `${window.innerWidth - html.clientWidth}px`);
    html.style.setProperty('overflow', 'hidden');
  }
  return () => {
    if (--locks === 0) {
      html.style.removeProperty('padding-right');
      html.style.removeProperty('overflow');
    }
  };
}

/**
 * A sheet from the bottom on phones and a dialog in the middle on wider screens,
 * from the same code. It is a real <dialog>, so focus stays inside, Escape and
 * Android's back button close it, and focus returns to where it was.
 *
 * It can be caught while it is still moving, dragged, thrown away or put back.
 */
export function Sheet({ open, onClose, title, children, footer, dismissible = true, size = 'auto', closeLabel = 'Close' }: SheetProps) {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  return mounted ? <Panel {...{ open, onClose, title, children, footer, dismissible, size, closeLabel }} onGone={() => setMounted(false)} /> : null;
}

function Panel({ open, onClose, title, children, footer, dismissible, size, closeLabel, onGone }: Omit<SheetProps, 'closeLabel'> & { closeLabel: string; onGone: () => void }) {
  const root = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const latest = useRef({ open, onClose, onGone, dismissible });
  latest.current = { open, onClose, onGone, dismissible };

  // `away` is how far down it is, in pixels: 0 is open, its own height is gone.
  const tall = () => panel.current?.offsetHeight || 1;
  const away = useSpring((y) => {
    root.current?.style.setProperty('--away', `${y}px`);
    root.current?.style.setProperty('--shown', String(Math.max(0, Math.min(1, 1 - y / tall()))));
    // Out of sight is gone: the page is usable at once, without waiting for the spring to rest.
    if (!latest.current.open && y >= tall() - 1) latest.current.onGone();
  }, springs.sheet);

  useBeforePaint(() => {
    const dialog = root.current!;
    if (!dialog.open) dialog.showModal();
    heading.current?.focus({ preventScroll: true });
    away.set(tall());
    const unlock = lockPage();
    return () => { unlock(); dialog.close(); };
  }, [away]);

  useBeforePaint(() => {
    if (open) away.to(0);
    else away.to(tall(), { done: () => latest.current.onGone() });
  }, [open, away]);

  // Dragging. Touch anywhere (the content scrolls first), mouse on the top part only.
  useEffect(() => {
    const box = panel.current!;
    const inBottomSheet = () => getComputedStyle(box).getPropertyValue('--sheet').trim() === 'bottom';
    let from: { x: number; y: number; base: number; inBody: boolean } | null = null;
    let dragging = false;
    let moved = false;
    let trail: { t: number; y: number }[] = [];

    const down = (x: number, y: number, target: EventTarget | null) => {
      if (!inBottomSheet() || !latest.current.open) return;
      if ((target as Element | null)?.closest?.('input, textarea, select, [data-no-drag]')) return;
      const wasMoving = away.moving;
      away.hold(); // caught mid-way
      from = { x, y, base: away.value, inBody: !!body.current?.contains(target as Node) };
      dragging = wasMoving;
      moved = false;
      trail = [{ t: performance.now(), y }];
    };
    const move = (x: number, y: number, e: Event) => {
      if (!from) return;
      const dy = y - from.y;
      if (Math.hypot(dy, x - from.x) >= 6) moved = true;
      if (!dragging) {
        if (Math.hypot(dy, x - from.x) < 6) return;
        const sideways = Math.abs(x - from.x) > Math.abs(dy);
        const scrolls = from.inBody && (dy < 0 || body.current!.scrollTop > 0);
        if (sideways || scrolls) { from = null; away.to(0); return; }
        dragging = true;
        from.y = y;
        return;
      }
      if (e.cancelable) e.preventDefault();
      trail = [...trail.slice(-4), { t: performance.now(), y }];
      const at = from.base + dy;
      // Up, or a sheet that must be answered: it gives a little and no more.
      away.set(at < 0 ? rubberBand(at, 24) : latest.current.dismissible ? at : rubberBand(at, 60));
    };
    const up = () => {
      if (!from) return;
      from = null;
      // Only caught, not moved: it carries on to where it was going.
      if (!dragging || !moved) { dragging = false; away.to(0); return; }
      dragging = false;
      const [a, b] = [trail[0], trail[trail.length - 1]];
      const still = performance.now() - b.t > 80;
      const speed = still ? 0 : ((b.y - a.y) / Math.max(16, b.t - a.t)) * 1000;
      if (latest.current.dismissible && closesOnRelease(away.value, speed, tall())) {
        away.to(tall(), { speed });
        latest.current.onClose();
        // If the page decides to keep it open, it comes back.
        requestAnimationFrame(() => requestAnimationFrame(() => { if (latest.current.open) away.to(0); }));
      } else away.to(0, { speed });
    };

    const touch = (fn: typeof down) => (e: TouchEvent) => fn(e.touches[0].clientX, e.touches[0].clientY, e.target);
    const onDown = touch(down);
    const onMove = (e: TouchEvent) => move(e.touches[0].clientX, e.touches[0].clientY, e);
    const onMouse = (e: MouseEvent) => { if (e.button === 0 && !body.current?.contains(e.target as Node) && !(e.target as Element).closest('button, a, .en-sheet-foot')) down(e.clientX, e.clientY, e.target); };
    const onMouseMove = (e: MouseEvent) => move(e.clientX, e.clientY, e);
    box.addEventListener('touchstart', onDown, { passive: true });
    box.addEventListener('touchmove', onMove, { passive: false });
    box.addEventListener('touchend', up);
    box.addEventListener('touchcancel', up);
    box.addEventListener('mousedown', onMouse);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', up);
    return () => {
      box.removeEventListener('touchstart', onDown);
      box.removeEventListener('touchmove', onMove);
      box.removeEventListener('touchend', up);
      box.removeEventListener('touchcancel', up);
      box.removeEventListener('mousedown', onMouse);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', up);
    };
  }, [away]);

  return (
    <dialog
      ref={root}
      className="en-sheet"
      aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); if (dismissible) onClose(); }}
      // The browser may close it itself on a second Escape. Follow, so page and sheet agree.
      onClose={() => { if (!latest.current.open || root.current?.open) return; if (dismissible) onClose(); else root.current?.showModal(); }}
    >
      <div className="en-sheet-scrim" onClick={dismissible ? onClose : undefined} />
      <div ref={panel} className={cx('en-sheet-panel', size === 'tall' && 'en-sheet-tall')}>
        <div className="en-sheet-top">
          <span className="en-sheet-grab" aria-hidden="true" />
          <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
          {dismissible && <IconButton icon="x" label={closeLabel} onClick={onClose} />}
        </div>
        <div ref={body} className="en-sheet-body">{children}</div>
        {footer && <div className="en-sheet-foot">{footer}</div>}
      </div>
    </dialog>
  );
}
