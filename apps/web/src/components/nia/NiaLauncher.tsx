'use client';

import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { NiaOrb } from './NiaOrb';

// The chat code loads only when someone opens Nia.
const NiaChat = dynamic(() => import('./NiaChat').then((m) => m.NiaChat), { ssr: false, loading: () => <p className="p-6 text-center text-sm text-white/70">Opening Nia…</p> });

const SIZE = 60;
const MARGIN = 12;
const HOLD_MS = 1000;
/** Nia steps aside while the page scrolls and comes back after this long without scrolling. */
const SCROLL_REST_MS = 2000;
const KEY = 'enh.nia.position';

interface Pos { x: number; y: number }

/** Room kept clear at the bottom on phones for the bottom navigation bar. */
const bottomReserve = () => (window.innerWidth < 768 ? 84 : 96); // phones: bottom navigation; computers: the WhatsApp button
const topReserve = () => (window.innerWidth < 768 ? 72 : 88);

function clamp(pos: Pos): Pos {
  const maxX = window.innerWidth - SIZE - MARGIN;
  const maxY = window.innerHeight - SIZE - bottomReserve();
  return { x: Math.min(Math.max(MARGIN, pos.x), Math.max(MARGIN, maxX)), y: Math.min(Math.max(topReserve(), pos.y), Math.max(topReserve(), maxY)) };
}
/** Default: right-hand side, just above the bottom navigation. */
const defaultPos = (): Pos => clamp({ x: window.innerWidth - SIZE - MARGIN - (window.innerWidth >= 768 ? 12 : 0), y: window.innerHeight - SIZE - bottomReserve() - 8 });

function readSaved(): Pos | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as { fx: number; fy: number };
    // Stored as fractions of the screen so it survives rotation and resizes.
    if (typeof value.fx !== 'number' || typeof value.fy !== 'number') return null;
    return clamp({ x: value.fx * window.innerWidth, y: value.fy * window.innerHeight });
  } catch {
    return null;
  }
}
function save(pos: Pos | null) {
  try {
    if (!pos) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify({ fx: pos.x / window.innerWidth, fy: pos.y / window.innerHeight }));
  } catch {
    /* storage unavailable: the position simply is not remembered */
  }
}

/**
 * Nia's floating orb. A short tap opens a compact chat panel beside it; holding
 * it for about a second lets you drag it anywhere on screen (it stays inside
 * the screen and clear of the bottom navigation). The options menu in the panel
 * offers the same move without dragging.
 */
export function NiaLauncher() {
  const pathname = usePathname();
  const [pos, setPos] = useState<Pos | null>(null);
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | null>(null);
  const start = useRef<{ px: number; py: number; x: number; y: number; moved: boolean; drag: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setPos(readSaved() ?? defaultPos());
    const onResize = () => setPos((current) => (current ? clamp(current) : defaultPos()));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Close with Escape, and on navigation.
  useEffect(() => setOpen(false), [pathname]);

  // Never in the way of a form: while a field or a form button is under the orb, it fades
  // and lets taps through to the field (hold-to-move still works once it is clear again).
  const [overField, setOverField] = useState(false);
  useEffect(() => {
    if (!pos) return;
    let frame = 0;
    const check = () => {
      frame = 0;
      const points = [[pos.x + SIZE / 2, pos.y + SIZE / 2], [pos.x + 6, pos.y + SIZE / 2], [pos.x + SIZE - 6, pos.y + SIZE / 2], [pos.x + SIZE / 2, pos.y + 6], [pos.x + SIZE / 2, pos.y + SIZE - 6]];
      const hit = points.some(([x, y]) => document.elementsFromPoint(x!, y!).some((el) => el !== button.current && !button.current?.contains(el) && (el.matches('input, select, textarea, button[type=submit]') || !!el.closest('label')?.querySelector('input, select, textarea'))));
      setOverField(hit);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(check); };
    check();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => { window.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule); if (frame) window.cancelAnimationFrame(frame); };
  }, [pos, pathname]);
  // Out of the way while reading: hidden as soon as the page (or any list in it) scrolls,
  // back once scrolling has stopped for two seconds. Never hidden while her panel is open.
  const [scrolling, setScrolling] = useState(false);
  useEffect(() => {
    let rest = 0;
    const onScroll = () => {
      setScrolling(true);
      window.clearTimeout(rest);
      rest = window.setTimeout(() => setScrolling(false), SCROLL_REST_MS);
    };
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => { window.removeEventListener('scroll', onScroll, { capture: true }); window.clearTimeout(rest); };
  }, []);
  useEffect(() => setScrolling(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && (setOpen(false), button.current?.focus());
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const cancelHold = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  }, []);

  const move = useCallback((side: 'left' | 'right' | 'reset') => {
    if (side === 'reset') {
      save(null);
      setPos(defaultPos());
      return;
    }
    setPos((current) => {
      const next = clamp({ x: side === 'left' ? MARGIN : window.innerWidth, y: current?.y ?? defaultPos().y });
      save(next);
      return next;
    });
  }, []);

  if (!pos || pathname.startsWith('/nia') || pathname.startsWith('/admin') || pathname.startsWith('/join') || pathname.startsWith('/signin')) return null;

  const onRight = pos.x + SIZE / 2 > window.innerWidth / 2;
  const lowerHalf = pos.y + SIZE / 2 > window.innerHeight / 2;
  // The panel opens next to the orb: 80% of a phone's width, at most 400px, never the whole screen.
  const width = Math.min(400, Math.round(window.innerWidth * 0.8), window.innerWidth - 2 * MARGIN);
  const height = Math.min(560, Math.round(window.innerHeight * 0.7));
  const panelLeft = Math.min(Math.max(MARGIN, onRight ? pos.x + SIZE - width : pos.x), window.innerWidth - width - MARGIN);
  const panelTop = Math.min(Math.max(MARGIN, lowerHalf ? pos.y - height - 10 : pos.y + SIZE + 10), window.innerHeight - height - MARGIN);

  return (
    <>
      {open && (
        <div
          role="dialog"
          aria-label="Chat with Nia"
          className="fixed z-50 overflow-hidden rounded-3xl bg-[#06152a] shadow-[0_18px_48px_rgba(6,21,42,0.5)] ring-1 ring-[#d4a64a]/40"
          style={{ left: panelLeft, top: panelTop, width, height }}
        >
          <NiaChat variant="panel" onClose={() => { setOpen(false); button.current?.focus(); }} onMove={move} />
        </div>
      )}
      <button
        ref={button}
        type="button"
        aria-label={open ? 'Close Nia' : 'Ask Nia, the Enhakkore assistant. Hold for a second to move.'}
        aria-expanded={open}
        title="Ask Nia (hold to move)"
        data-hidden={scrolling && !open && !dragging ? 'true' : undefined}
        className={`kb-hide fixed z-50 inline-flex items-center justify-center rounded-full bg-[#06152a] shadow-[0_8px_24px_rgba(6,21,42,0.35)] ring-1 ring-[#d4a64a]/50 transition-[transform,opacity] duration-300 ${scrolling && !open && !dragging ? 'pointer-events-none translate-y-3 scale-75 opacity-0' : ''} ${dragging ? 'scale-110 cursor-grabbing ring-2 ring-[#f4d78f]' : 'hover:scale-105'} select-none`}
        style={{ left: pos.x, top: pos.y, width: SIZE, height: SIZE, touchAction: 'none', WebkitTouchCallout: 'none', WebkitUserSelect: 'none', ...(overField && !open && !dragging ? { opacity: 0.25, pointerEvents: 'none' as const } : {}) }}
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          start.current = { px: event.clientX, py: event.clientY, x: pos.x, y: pos.y, moved: false, drag: false };
          setHolding(true);
          timer.current = window.setTimeout(() => {
            if (!start.current || start.current.moved) return;
            start.current.drag = true;
            setDragging(true);
            setHolding(false);
            setOpen(false);
            button.current?.setPointerCapture?.(event.pointerId);
            if ('vibrate' in navigator) navigator.vibrate?.(30);
          }, HOLD_MS);
        }}
        onPointerMove={(event) => {
          const s = start.current;
          if (!s) return;
          const dx = event.clientX - s.px;
          const dy = event.clientY - s.py;
          if (!s.drag) {
            // Moving the finger before the hold completes is a scroll or a cancelled tap.
            if (Math.hypot(dx, dy) > 10) {
              s.moved = true;
              cancelHold();
            }
            return;
          }
          event.preventDefault();
          setPos(clamp({ x: s.x + dx, y: s.y + dy }));
        }}
        onPointerUp={() => {
          const s = start.current;
          start.current = null;
          cancelHold();
          if (s?.drag) {
            setDragging(false);
            setPos((current) => {
              if (current) save(current);
              return current;
            });
            return;
          }
          if (s && !s.moved) setOpen((value) => !value);
        }}
        onPointerCancel={() => {
          start.current = null;
          cancelHold();
          setDragging(false);
        }}
        onKeyDown={(event) => {
          // Keyboard: arrow keys move Nia, Enter/Space opens her.
          const step = event.shiftKey ? 48 : 16;
          const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
          const d = delta[event.key];
          if (!d) return;
          event.preventDefault();
          const next = clamp({ x: pos.x + d[0], y: pos.y + d[1] });
          setPos(next);
          save(next);
        }}
        onClick={(event) => {
          // Pointer taps are handled above; this covers Enter/Space on the keyboard.
          if (event.detail === 0) setOpen((value) => !value);
        }}
      >
        {holding && <span className="nia-hold-ring pointer-events-none absolute inset-[-4px] rounded-full" aria-hidden style={{ animationDuration: `${HOLD_MS}ms` }} />}
        <NiaOrb size={46} state={open ? 'speaking' : 'idle'} />
      </button>
    </>
  );
}
