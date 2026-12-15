'use client';

import Link from 'next/link';
import { BackLink } from '@/components/ui/BackLink';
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
  backExact = false,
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
  /** Back always leads to backHref (the page that opened the chat). */
  backExact?: boolean;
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
    <div className="fixed inset-0 z-[60] flex h-[100dvh] flex-col bg-ds-surface text-ds-ink md:relative md:inset-auto md:z-auto md:h-[calc(100dvh-9rem)] md:min-h-[32rem] md:overflow-hidden md:rounded-ds-lg md:border md:border-ds-line md:shadow-ds-2">
      <header className="flex shrink-0 items-center gap-2 border-b border-ds-line bg-ds-surface-raised/95 px-2 pb-2 backdrop-blur-xl pt-[calc(env(safe-area-inset-top)+0.5rem)] text-ds-ink md:pt-2">
        <BackLink fallback={backHref} exact={backExact} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-ds-surface-sunken">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>
        </BackLink>
        {avatar}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[1rem] font-bold leading-tight tracking-tight">{title}</h1>
          {subtitle && <p className="truncate text-[0.8125rem] text-ds-ink-muted">{subtitle}</p>}
        </div>
        {menu && menu.length > 0 && (
          <div className="relative">
            <button type="button" aria-label="Chat options" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-ds-surface-sunken aria-expanded:bg-ds-surface-sunken"><svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg></button>
            {open && (
              <>
                <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
                <ul className="absolute right-0 top-12 z-20 animate-rise w-60 overflow-hidden rounded-ds-md border border-ds-line bg-ds-surface-raised py-1 text-sm font-medium text-ds-ink shadow-ds-3">
                  {menu.map((item) => (
                    <li key={item.label}>
                      {item.href ? (
                        <Link href={item.href} onClick={() => setOpen(false)} className="block min-h-11 px-4 py-3 hover:bg-ds-surface-sunken">{item.label}</Link>
                      ) : (
                        <button type="button" onClick={() => { setOpen(false); item.onClick?.(); }} className={`block min-h-11 w-full px-4 text-left hover:bg-ds-surface-sunken ${item.danger ? 'text-ds-danger' : ''}`}>{item.label}</button>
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
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 [background-image:radial-gradient(var(--ds-line)_1px,transparent_1px)] [background-size:22px_22px]"
        aria-live="polite"
      >
        {children}
      </div>
      {composer && <div className="shrink-0 border-t border-ds-line bg-ds-surface-raised px-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] pt-2">{composer}</div>}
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
  leading,
  onMic,
  recording,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Gets the text exactly as it is in the box at the moment of sending. */
  onSend: (text: string) => void;
  disabled?: boolean;
  placeholder?: string;
  extras?: ReactNode;
  above?: ReactNode;
  /** Left of the typing box, e.g. the "+" attach button. */
  leading?: ReactNode;
  /** With an empty box the round button records a voice note instead of sending. */
  onMic?: () => void;
  recording?: boolean;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  /** What was just sent, so a phone keyboard re-inserting its last word (autocorrect committing after the box was cleared) can't put it back. */
  const justSent = useRef<{ text: string; at: number } | null>(null);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [value]);
  const fire = () => {
    // Read the box itself: on Android the last word can still be "composing" and missing from the state.
    const text = area.current?.value ?? value;
    if (!text.trim()) return;
    justSent.current = { text: text.trim(), at: Date.now() };
    onSend(text);
    if (area.current) area.current.value = '';
    onChange('');
  };
  const change = (next: string) => {
    const sent = justSent.current;
    // Within a moment of sending, a value that is only a piece of what was sent is the keyboard echoing it back.
    if (sent && Date.now() - sent.at < 800 && next.trim() && sent.text.includes(next.trim())) { if (area.current) area.current.value = ''; onChange(''); return; }
    onChange(next);
  };
  return (
    <form onSubmit={(event) => { event.preventDefault(); fire(); }} className="mx-auto max-w-3xl" data-testid="composer">
      {above}
      <div className="flex items-end gap-2">
        {leading}
        <div className="flex min-h-12 min-w-0 flex-1 items-end gap-0.5 rounded-3xl bg-ds-surface-sunken px-1.5 ring-1 ring-ds-line transition-shadow focus-within:ring-2 focus-within:ring-ds-primary">
          {extras}
          <textarea
            ref={area}
            value={value}
            onChange={(event) => change(event.target.value)}
            rows={1}
            maxLength={2000}
            placeholder={placeholder}
            aria-label="Message"
            className="max-h-36 min-h-12 min-w-0 flex-1 resize-none bg-transparent px-2 py-3 text-[0.9375rem] leading-6 text-ds-ink outline-none placeholder:text-ds-ink-muted focus-visible:outline-none"
            onKeyDown={(event) => {
              // Enter sends on computers; on phones the return key adds a line, as in WhatsApp.
              if (event.key === 'Enter' && !event.shiftKey && window.matchMedia('(hover: hover)').matches) {
                event.preventDefault();
                fire();
              }
            }}
          />
        </div>
        {onMic && (!value.trim() || recording) ? (
          <button type="button" onClick={onMic} aria-label={recording ? 'Stop and send voice message' : 'Record a voice message'} className={`inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-ds-primary-ink shadow-ds-1 ${recording ? 'animate-pulse bg-ds-primary' : 'bg-ds-primary'}`}>
            {recording ? <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6" y="6" width="12" height="12" rx="2" /></svg> : <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>}
          </button>
        ) : (
          // Pressing Send keeps the keyboard open (no blur), so several messages can go one after another.
          <button disabled={disabled || !value.trim()} aria-label="Send" data-testid="send" onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()} className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-ds-primary text-ds-primary-ink shadow-ds-1 transition-transform active:scale-95 disabled:opacity-40">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z" /></svg>
          </button>
        )}
      </div>
    </form>
  );
}

/**
 * A steady colour per name, so each person in a group is easy to follow. Text
 * tokens only (each passes 4.5:1 on a raised surface in light and dark).
 */
const NAME_COLOURS = ['var(--ds-primary-strong)', 'var(--ds-accent-coral-ink)', 'var(--ds-success)', 'var(--ds-accent-sky-ink)', 'var(--ds-accent-lavender-ink)', 'var(--ds-warning)', 'var(--ds-accent-citrus-ink)', 'var(--ds-primary)'];
export function nameColour(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return NAME_COLOURS[h % NAME_COLOURS.length]!;
}

/** One message bubble: mine on the right in soft pink with ticks, others on the left in white with a coloured name and their picture. */
export function Bubble({ mine, author, authorName, avatar, time, children, onTap, onAuthorTap, selected, tone, footer, status }: { mine: boolean; author?: ReactNode; authorName?: string; avatar?: ReactNode; time: string; children: ReactNode; onTap?: () => void; onAuthorTap?: () => void; selected?: boolean; tone?: 'announcement'; footer?: ReactNode; status?: 'sending' | 'failed' | 'read' }) {
  return (
    <div className={`mb-2 flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'}`}>
      {!mine && avatar !== undefined && (onAuthorTap ? <button type="button" onClick={onAuthorTap} aria-label={`About ${authorName ?? 'this member'}`} className="mb-0.5 shrink-0 rounded-full">{avatar}</button> : <span className="mb-0.5 shrink-0">{avatar}</span>)}
      <div
        role={onTap ? 'button' : undefined}
        tabIndex={onTap ? 0 : undefined}
        onClick={onTap}
        onKeyDown={(event) => onTap && (event.key === 'Enter' || event.key === ' ') && onTap()}
        // Press and hold (or right-click) opens the message's options too.
        onContextMenu={onTap ? (event) => { event.preventDefault(); onTap(); } : undefined}
        className={`relative max-w-[80%] rounded-2xl px-3.5 pb-1.5 pt-2 text-[0.9375rem] leading-snug shadow-ds-1 md:max-w-[62%] ${selected ? 'ring-2 ring-ds-primary ring-offset-2 ring-offset-ds-surface ' : ''}select-none ${tone === 'announcement' ? 'bg-ds-citrus-soft text-ds-ink' : mine ? 'rounded-br-md bg-ds-primary-soft text-ds-ink' : 'rounded-bl-md bg-ds-surface-raised text-ds-ink'}`}
      >
        {author && !mine && (onAuthorTap ? (
          <button type="button" onClick={(event) => { event.stopPropagation(); onAuthorTap(); }} className="mb-0.5 block text-left text-[0.8125rem] font-bold" style={{ color: authorName ? nameColour(authorName) : 'var(--ds-primary-strong)' }}>{author}</button>
        ) : <p className="mb-0.5 text-[0.8125rem] font-bold" style={{ color: authorName ? nameColour(authorName) : 'var(--ds-primary-strong)' }}>{author}</p>)}
        <div className="whitespace-pre-line [overflow-wrap:anywhere]">{children}</div>
        <p className={`mt-0.5 flex items-center justify-end gap-1 text-[0.6875rem] ${mine && tone !== 'announcement' ? 'text-ds-primary-strong' : 'text-ds-ink-muted'}`}>
          {time}
          {mine && status === 'sending' && <svg data-status="sending" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-label="Sending"><circle cx="6" cy="6" r="4.8" /><path d="M6 3.4V6l1.8 1.2" /></svg>}
          {mine && status === 'failed' && <span data-status="failed" className="font-bold text-ds-danger">Not sent</span>}
          {/* One tick: stored on the server. Two: read — shown only where read receipts are really tracked. */}
          {mine && !status && <svg data-status="sent" width="12" height="11" viewBox="0 0 12 11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-label="Sent"><path d="m1.5 6 3 3 6-7" /></svg>}
          {mine && status === 'read' && <svg data-status="read" width="16" height="11" viewBox="0 0 16 11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-label="Read"><path d="m1 6 3 3 6-7M6 8l1 1 6-7" /></svg>}
        </p>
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
  return <p className="my-3 text-center"><span className="rounded-full bg-ds-surface-raised px-3 py-1 text-[0.6875rem] font-semibold tracking-[0.02em] text-ds-ink-muted shadow-ds-1 ring-1 ring-ds-line">{dayLabel(iso)}</span></p>;
}

/**
 * Messages still on their way from this device: shown at once with a small
 * clock, or "Not sent" with Retry and Delete when sending failed.
 */
export function PendingBubbles({ items, onRetry, onDiscard }: { items: { clientId: string; body: string; kind: string; attachments: string[]; createdAt: string; status: 'sending' | 'failed'; error?: string | null; replyPreview?: string | null }[]; onRetry: (clientId: string) => void; onDiscard: (clientId: string) => void }) {
  return (
    <>
      {items.map((item) => (
        <div key={item.clientId} data-testid="pending-message" data-state={item.status}>
          <Bubble mine time={clock(item.createdAt)} status={item.status}>
            {item.replyPreview && <span className="mb-1 block truncate rounded-lg border-l-4 border-ds-primary bg-ds-surface-raised/60 px-2 py-1 text-xs text-ds-ink">{item.replyPreview}</span>}
            {item.attachments.length > 0 && item.kind === 'IMAGE' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={item.attachments[0]} alt="" className="mb-1 max-h-72 max-w-full rounded-xl opacity-80" />
            ) : item.attachments.length > 0 ? <span className="mb-1 block text-sm">{item.kind === 'VIDEO' ? '🎬' : item.kind === 'VOICE' ? '🎤' : '📄'} {item.kind.toLowerCase()}</span> : null}
            {item.body}
          </Bubble>
          {item.status === 'failed' && (
            <p className="-mt-1 mb-2 flex items-center justify-end gap-3 pr-1 text-xs">
              <span className="text-ds-danger">{item.error ?? 'Not sent.'}</span>
              <button type="button" onClick={() => onRetry(item.clientId)} className="min-h-9 rounded-full bg-ds-primary px-3 font-bold text-ds-primary-ink">Retry</button>
              <button type="button" onClick={() => onDiscard(item.clientId)} className="min-h-9 px-1 font-semibold text-ds-ink-muted underline">Delete</button>
            </p>
          )}
        </div>
      ))}
    </>
  );
}
