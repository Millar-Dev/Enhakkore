'use client';

import {
  Children,
  Fragment,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { touchScreen, usePinnedWhileTyping } from '@/lib/keyboard';

/**
 * The one drop-down used across Enhakkore, in place of the browser's own
 * `<select>` (which on phones opens a full-screen system list). It takes the
 * same props and `<option>` / `<optgroup>` children as a native select, so
 * forms, `name`/`defaultValue` GET filters and `onChange={(e) => e.target.value}`
 * handlers keep working. The list opens as a light card anchored under the
 * field (above it when there is no room), with search for long lists and full
 * keyboard support.
 */

interface Opt { value: string; label: string; disabled: boolean; group?: string }

type Props = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'children' | 'multiple'> & {
  children?: ReactNode;
  onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
  /** Show a search box from this many options (default 9). */
  searchAt?: number;
};

const textOf = (node: ReactNode): string => {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
};

function collect(children: ReactNode, out: Opt[], group?: string) {
  Children.forEach(children, (child) => {
    if (!isValidElement<{ children?: ReactNode; value?: unknown; label?: string; disabled?: boolean }>(child)) return;
    if (child.type === Fragment) return collect(child.props.children, out, group);
    if (child.type === 'optgroup') return collect(child.props.children, out, child.props.label ?? group);
    if (child.type === 'option') {
      const label = textOf(child.props.children).trim();
      out.push({ value: child.props.value === undefined ? label : String(child.props.value), label, disabled: !!child.props.disabled, group });
    }
  });
}

const LAYOUT = /^(?:[a-z0-9]+:)*(?:w-|min-w-|max-w-|flex-1|flex-none|flex-auto|grow|shrink|basis-|col-span|row-span|self-|justify-self|order-|m[trblxy]?-|-m[trblxy]?-)/;

export function Select({ children, value, defaultValue, onChange, name, id, className = '', disabled, required, form, searchAt = 9, style, ...rest }: Props) {
  const options = useMemo(() => { const out: Opt[] = []; collect(children, out); return out; }, [children]);
  const controlled = value !== undefined;
  const first = options.find((o) => !o.disabled)?.value ?? '';
  const [inner, setInner] = useState<string>(() => String(defaultValue ?? first));
  const current = controlled ? String(value ?? '') : inner;
  // An uncontrolled select with no default shows its first option, like the browser does.
  useEffect(() => { if (!controlled && defaultValue === undefined && !options.some((o) => o.value === inner) && first) setInner(first); }, [controlled, defaultValue, options, inner, first]);

  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<CSSProperties>({});
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const hidden = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const chosen = options.find((o) => o.value === current);
  const pinned = usePinnedWhileTyping(panel, open);

  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? options.filter((o) => `${o.label} ${o.group ?? ''}`.toLowerCase().includes(n)) : options;
  }, [q, options]);

  const place = useCallback(() => {
    const el = trigger.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const width = Math.min(Math.max(r.width, 224), vw - 16);
    const left = Math.min(Math.max(8, r.left), vw - width - 8);
    const below = vh - r.bottom - 12;
    const above = r.top - 12;
    const up = below < 240 && above > below;
    const maxHeight = Math.max(160, Math.min(360, up ? above : below));
    setPos(up ? { left, width, bottom: vh - r.top + 6, maxHeight } : { left, width, top: r.bottom + 6, maxHeight });
  }, []);

  useLayoutEffect(() => { if (open) place(); }, [open, place]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || trigger.current?.contains(t)) return;
      setOpen(false);
    };
    const reflow = () => place();
    document.addEventListener('mousedown', away);
    document.addEventListener('touchstart', away);
    window.addEventListener('resize', reflow);
    window.addEventListener('scroll', reflow, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('touchstart', away);
      window.removeEventListener('resize', reflow);
      window.removeEventListener('scroll', reflow, true);
    };
  }, [open, place]);
  useEffect(() => { if (open) setActive(Math.max(0, rows.findIndex((r) => r.value === current))); }, [open, rows, current]);
  useEffect(() => { listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const pick = (v: string) => {
    setOpen(false);
    setQ('');
    trigger.current?.focus();
    if (v === current) return;
    if (!controlled) setInner(v);
    const input = hidden.current;
    if (input) input.value = v;
    if (onChange && input) {
      // Handlers read e.target.value / e.currentTarget.value / e.currentTarget.form, as with a native select.
      const event = { target: input, currentTarget: input, type: 'change', preventDefault() {}, stopPropagation() {}, persist() {} } as unknown as ChangeEvent<HTMLSelectElement>;
      onChange(event);
    }
  };

  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') { setOpen(false); return; }
    if (!open && ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); setOpen(true); return; }
    if (!open) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(rows.length - 1, a + 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    if (e.key === 'Enter' && rows[active] && !rows[active]!.disabled) { e.preventDefault(); pick(rows[active]!.value); }
  };

  const tokens = className.split(/\s+/).filter(Boolean);
  const layout = tokens.filter((t) => LAYOUT.test(t));
  const look = tokens.filter((t) => !LAYOUT.test(t));
  const block = tokens.some((t) => t === 'field' || t === 'w-full') || layout.some((t) => t.startsWith('w-') || t.startsWith('flex-1'));
  const dark = /bg-(?:white\/|black|\[#0|\[#1|zone-|night|ink\b)|text-white/.test(className);
  let lastGroup: string | undefined;

  return (
    <span className={`relative ${block ? 'block' : 'inline-block'} ${layout.join(' ')}`} style={style}>
      <button
        ref={trigger}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-required={required || undefined}
        onClick={() => { setOpen((o) => !o); setQ(''); }}
        onKeyDown={keys}
        {...(rest as Record<string, unknown>)}
        className={`${look.join(' ')} ${look.length ? '' : 'field'} inline-flex w-full items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60`}
      >
        <span className={`min-w-0 truncate ${chosen && chosen.value !== '' ? '' : 'opacity-70'}`}>{chosen?.label || 'Choose…'}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden className={`shrink-0 opacity-60 transition-transform ${open ? 'rotate-180' : ''}`}><path d="m6 9 6 6 6-6" /></svg>
      </button>
      <input
        ref={hidden}
        name={name}
        form={form}
        value={current}
        required={required}
        onChange={() => undefined}
        tabIndex={-1}
        aria-hidden
        onFocus={() => trigger.current?.focus()}
        className="pointer-events-none absolute bottom-0 left-1/2 h-px w-px opacity-0"
      />
      {open && typeof document !== 'undefined' && createPortal(
        <div
          ref={panel}
          onKeyDown={keys}
          data-keyboard-managed
          style={{ position: 'fixed', zIndex: 1000, ...pos, ...pinned }}
          className={`flex flex-col overflow-hidden rounded-2xl p-1.5 text-[0.9375rem] shadow-[0_18px_48px_-12px_rgba(17,17,17,.35)] ring-1 ${dark ? 'bg-ds-ground text-white ring-white/10' : 'bg-ds-surface-raised text-ds-ink ring-black/5'}`}
        >
          {options.length >= searchAt && (
            <label className={`mb-1 flex h-10 shrink-0 items-center gap-2 rounded-xl px-3 ${dark ? 'bg-white/10' : 'bg-ds-surface-sunken'}`}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden className="opacity-60"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
              <input autoFocus={!touchScreen()} type="search" enterKeyHint="search" value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} placeholder="Search…" aria-label="Search the list" className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:opacity-60" />
            </label>
          )}
          <ul id={listId} ref={listRef} role="listbox" aria-label={(rest['aria-label'] as string | undefined) ?? 'Options'} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {rows.length === 0 && <li className="px-3 py-3 text-sm opacity-70">Nothing found</li>}
            {rows.map((o, i) => {
              const head = o.group && o.group !== lastGroup ? o.group : null;
              lastGroup = o.group ?? lastGroup;
              const on = o.value === current;
              return (
                <li key={`${o.value}-${i}`}>
                  {head && <p className="px-3 pb-1 pt-2 text-[0.6875rem] font-bold uppercase tracking-wider opacity-60">{head}</p>}
                  <button
                    type="button"
                    role="option"
                    data-i={i}
                    aria-selected={on}
                    disabled={o.disabled}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(o.value)}
                    className={`flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm disabled:opacity-40 ${i === active ? (dark ? 'bg-white/10' : 'bg-ds-surface-sunken') : ''} ${on ? (dark ? 'font-bold text-ds-primary-strong' : 'font-bold text-ds-primary-strong') : ''}`}
                  >
                    <span className="min-w-0 flex-1">{o.label || '—'}</span>
                    {on && <span aria-hidden>✓</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>,
        document.body,
      )}
    </span>
  );
}
