'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A messaging screen laid out like WhatsApp: a header bar at the top, the
 * conversation scrolling in the middle, and the typing bar fixed to the
 * bottom. On phones it covers the whole screen (no site header or bottom
 * navigation in the way); on computers it sits inside the account page.
 */
export function ChatFrame({
  title,
  subtitle,
  backHref,
  avatar,
  menu,
  banner,
  children,
  composer,
  scrollKey,
}: {
  title: string;
  subtitle?: ReactNode;
  backHref: string;
  avatar?: ReactNode;
  menu?: { label: string; onClick?: () => void; href?: string; danger?: boolean }[];
  banner?: ReactNode;
  children: ReactNode;
  composer?: ReactNode;
  /** Changes when a new message arrives, to scroll to the bottom. */
  scrollKey?: string | number;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const stick = useRef(true);

  // Stay at the bottom while the reader is at the bottom; leave them alone if they scrolled up to read.
  useEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [scrollKey]);

  // While the chat is open on a phone, the page behind it does not scroll.
  useEffect(() => {
    const phone = window.matchMedia('(max-width: 767px)').matches;
    if (!phone) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = before;
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[60] flex h-[100dvh] flex-col bg-[#efeae2] md:relative md:inset-auto md:z-auto md:h-[calc(100dvh-9rem)] md:min-h-[32rem] md:overflow-hidden md:rounded-2xl md:border md:border-line">
      <header className="flex shrink-0 items-center gap-2 bg-[#06152a] px-2 pb-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] text-white md:pt-2">
        <Link href={backHref} aria-label="Back" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-white/10">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>
        </Link>
        {avatar}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-bold leading-tight">{title}</h1>
          {subtitle && <p className="truncate text-xs text-white/70">{subtitle}</p>}
        </div>
        {menu && menu.length > 0 && (
          <div className="relative">
            <button type="button" aria-label="Chat options" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="inline-flex h-11 w-11 items-center justify-center rounded-full text-xl hover:bg-white/10">⋮</button>
            {open && (
              <>
                <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
                <ul className="absolute right-0 top-12 z-20 w-56 overflow-hidden rounded-xl bg-white py-1 text-sm text-ink shadow-xl">
                  {menu.map((item) => (
                    <li key={item.label}>
                      {item.href ? (
                        <Link href={item.href} onClick={() => setOpen(false)} className="block min-h-11 px-4 py-3 hover:bg-sand">{item.label}</Link>
                      ) : (
                        <button type="button" onClick={() => { setOpen(false); item.onClick?.(); }} className={`block min-h-11 w-full px-4 text-left hover:bg-sand ${item.danger ? 'text-danger' : ''}`}>{item.label}</button>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </header>
      {banner && <div className="shrink-0">{banner}</div>}
      <div
        ref={list}
        onScroll={(event) => {
          const el = event.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 [background-image:radial-gradient(rgba(6,21,42,0.05)_1px,transparent_1px)] [background-size:18px_18px]"
        aria-live="polite"
      >
        {children}
      </div>
      {composer && <div className="shrink-0 bg-[#f0f2f5] px-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] pt-2">{composer}</div>}
    </div>
  );
}

/** The typing bar: a rounded box that grows with the text, attachment and voice buttons, and a round send button. */
export function Composer({
  value,
  onChange,
  onSend,
  disabled,
  placeholder = 'Message',
  extras,
  above,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  disabled?: boolean;
  placeholder?: string;
  extras?: ReactNode;
  above?: ReactNode;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [value]);
  return (
    <form onSubmit={(event) => { event.preventDefault(); if (value.trim()) onSend(); }} className="mx-auto max-w-3xl">
      {above}
      <div className="flex items-end gap-2">
        <div className="flex min-h-12 min-w-0 flex-1 items-end gap-0.5 rounded-3xl bg-white px-1.5 shadow-sm">
          {extras}
          <textarea
            ref={area}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            rows={1}
            maxLength={2000}
            placeholder={placeholder}
            aria-label="Message"
            className="max-h-36 min-h-12 min-w-0 flex-1 resize-none bg-transparent px-2 py-3 text-[0.9375rem] leading-6 outline-none"
            onKeyDown={(event) => {
              // Enter sends on computers; on phones the return key adds a line, as in WhatsApp.
              if (event.key === 'Enter' && !event.shiftKey && window.matchMedia('(hover: hover)').matches) {
                event.preventDefault();
                if (value.trim()) onSend();
              }
            }}
          />
        </div>
        <button disabled={disabled || !value.trim()} aria-label="Send" className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#06152a] text-[#f4d78f] shadow disabled:opacity-40">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z" /></svg>
        </button>
      </div>
    </form>
  );
}

/** One message bubble: mine on the right in navy, others on the left in white, with name, time and ticks. */
export function Bubble({ mine, author, time, children, onTap, tone, footer }: { mine: boolean; author?: ReactNode; time: string; children: ReactNode; onTap?: () => void; tone?: 'announcement'; footer?: ReactNode }) {
  return (
    <div className={`mb-1.5 flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div
        role={onTap ? 'button' : undefined}
        tabIndex={onTap ? 0 : undefined}
        onClick={onTap}
        onKeyDown={(event) => onTap && (event.key === 'Enter' || event.key === ' ') && onTap()}
        className={`relative max-w-[82%] rounded-2xl px-3 pb-1.5 pt-2 text-[0.9375rem] shadow-sm md:max-w-[65%] ${tone === 'announcement' ? 'bg-[#fff1c9] text-ink' : mine ? 'rounded-br-md bg-[#06152a] text-white' : 'rounded-bl-md bg-white text-ink'}`}
      >
        {author && !mine && <p className="mb-0.5 text-xs font-bold text-[#b8862b]">{author}</p>}
        <div className="whitespace-pre-line [overflow-wrap:anywhere]">{children}</div>
        <p className={`mt-0.5 text-right text-[0.6875rem] ${mine && tone !== 'announcement' ? 'text-white/60' : 'text-ink-faint'}`}>{time}</p>
        {footer}
      </div>
    </div>
  );
}

export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
export function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}
export function DayDivider({ iso }: { iso: string }) {
  return <p className="my-3 text-center"><span className="rounded-lg bg-white/80 px-3 py-1 text-xs font-semibold text-ink-muted shadow-sm">{dayLabel(iso)}</span></p>;
}
