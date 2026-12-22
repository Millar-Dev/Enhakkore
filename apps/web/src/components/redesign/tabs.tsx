'use client';

import Link from 'next/link';
import { badgeCount, destinations, moveInRow, springs, type Destination } from '@enhakkore/design-tokens/redesign';
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, cx, type RedesignIcon } from './base';
import { useBeforePaint, useSpring } from './spring';

/** The marker that glides to the chosen item. A new choice mid-glide turns it around. */
function useMarker(chosen: string, items: number) {
  const row = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);
  const left = useSpring((x) => { if (mark.current) mark.current.style.transform = `translateX(${x}px)`; }, springs.marker);
  const width = useSpring((w) => { if (mark.current) mark.current.style.width = `${Math.max(0, w)}px`; }, springs.marker);
  useBeforePaint(() => {
    const box = row.current;
    if (!box) return;
    const place = (glide: boolean) => {
      const el = box.querySelector<HTMLElement>('[data-chosen="true"]');
      if (mark.current) mark.current.style.opacity = el ? '1' : '0';
      if (!el) return;
      if (glide && placed.current) { left.to(el.offsetLeft); width.to(el.offsetWidth); } else { left.set(el.offsetLeft); width.set(el.offsetWidth); }
      placed.current = true;
      // Bring it into view inside its own row only, never by scrolling the page.
      const edge = el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2;
      if (box.scrollWidth > box.clientWidth) box.scrollTo({ left: edge, behavior: 'auto' });
    };
    place(true);
    const watch = new ResizeObserver(() => { if (!left.moving) place(false); });
    watch.observe(box);
    return () => watch.disconnect();
  }, [chosen, items, left, width]);
  return { row, mark };
}

export interface TabItem<K extends string> { key: K; label: string; count?: number }

/**
 * Tabs for the content below them. Arrow keys move and choose, Home and End jump.
 * Give the content `role="tabpanel"` with `tabPanel(id, key)`.
 */
export function Tabs<K extends string>({ id, label, items, chosen, onChoose }: { id: string; label: string; items: readonly TabItem<K>[]; chosen: K; onChoose: (key: K) => void }) {
  const { row, mark } = useMarker(chosen, items.length);
  const keys = (e: KeyboardEvent) => {
    const next = moveInRow(e.key, items.findIndex((i) => i.key === chosen), items.length, getComputedStyle(e.currentTarget).direction === 'rtl');
    if (next === null) return;
    e.preventDefault();
    onChoose(items[next].key);
    row.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus({ preventScroll: true });
  };
  return (
    <div ref={row} className="en-tabs" role="tablist" aria-label={label} onKeyDown={keys}>
      {items.map((i) => {
        const on = i.key === chosen;
        const badge = badgeCount(i.count);
        return (
          <button key={i.key} type="button" role="tab" id={`${id}-${i.key}`} aria-controls={`${id}-panel`} aria-selected={on} data-chosen={on} tabIndex={on ? 0 : -1} onClick={() => onChoose(i.key)}>
            {/* The bold copy holds the width, so nothing shifts when a tab is chosen. */}
            <span className="en-tab-word" data-word={i.label}>{i.label}</span>
            {badge && <span className="en-badge">{badge}</span>}
          </button>
        );
      })}
      <span ref={mark} className="en-tabs-mark" aria-hidden="true" />
    </div>
  );
}
export const tabPanel = (id: string, key: string) => ({ role: 'tabpanel', id: `${id}-panel`, 'aria-labelledby': `${id}-${key}`, tabIndex: 0 }) as const;

/** Two to four views of the same thing, such as Discover, Upcoming and Recaps. A choice, so radio buttons underneath. */
export function Segments<K extends string>({ label, items, chosen, onChoose }: { label: string; items: readonly TabItem<K>[]; chosen: K; onChoose: (key: K) => void }) {
  const name = useId();
  const { row, mark } = useMarker(chosen, items.length);
  return (
    <div ref={row} className="en-segments" role="radiogroup" aria-label={label}>
      <span ref={mark} className="en-segments-mark" aria-hidden="true" />
      {items.map((i) => (
        <label key={i.key} data-chosen={i.key === chosen}>
          <input type="radio" name={name} className="en-only-read" checked={i.key === chosen} onChange={() => onChoose(i.key)} />
          {i.label}
        </label>
      ))}
    </div>
  );
}

/** Filters. Each is on or off by itself. */
export function Chip({ on, onToggle, icon, children }: { on: boolean; onToggle: () => void; icon?: RedesignIcon; children: ReactNode }) {
  return <button type="button" className="en-chip" aria-pressed={on} onClick={onToggle}>{icon && <Icon name={icon} size={18} />}{children}</button>;
}
export function ChipRow({ label, children, wrap }: { label: string; children: ReactNode; wrap?: boolean }) {
  return <div className={cx('en-chips', wrap && 'en-chips-wrap')} role="group" aria-label={label}>{children}</div>;
}

/**
 * The six main destinations: a bottom bar on phones, a row at the top on wider
 * screens. Always six and always separate; the list lives in the shared tokens.
 */
export function MainNav({ current, href, counts, label = 'Main' }: { current: Destination['key']; href: (key: Destination['key']) => string; counts?: Partial<Record<Destination['key'], number>>; label?: string }) {
  return (
    <nav className="en-nav" aria-label={label}>
      {destinations.map((d) => {
        const badge = badgeCount(counts?.[d.key]);
        return (
          <Link key={d.key} href={href(d.key)} aria-current={d.key === current ? 'page' : undefined} aria-label={badge ? `${d.label}, ${badge} unread` : undefined}>
            <span className="en-nav-icon"><Icon name={d.icon} filled={d.key === current} size={24} />{badge && <span className="en-badge en-badge-corner">{badge}</span>}</span>
            <span>{d.label}</span>
            {badge && <span className="en-badge en-nav-count">{badge}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
