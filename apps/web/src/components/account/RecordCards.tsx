'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';

/** Status colours: green confirmed/paid, amber pending, red declined/cancelled, navy used/completed. */
const TONES: Record<string, string> = {
  green: 'bg-[#217a4d] text-white',
  amber: 'bg-[#d4b07a] text-[#07090f]',
  red: 'bg-[#b42318] text-white',
  navy: 'bg-[#d4b07a] text-[#0b0d14]',
  grey: 'bg-white/85 text-[#07090f]',
};
export type Tone = keyof typeof TONES;

export function toneFor(state: string): Tone {
  if (['CONFIRMED', 'ACCEPTED', 'PAID', 'VALID', 'UPCOMING'].includes(state)) return 'green';
  if (['PENDING', 'PENDING_PAYMENT', 'DUE'].includes(state)) return 'amber';
  if (['DECLINED', 'CANCELLED', 'REFUNDED', 'EXPIRED'].includes(state)) return 'red';
  if (['COMPLETED', 'CHECKED_IN', 'USED'].includes(state)) return 'navy';
  return 'grey';
}

export const shortDate = (value: string | null | undefined) => (value ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null);
export function dateRange(start?: string | null, end?: string | null) {
  if (!start) return null;
  const a = new Date(start);
  if (!end || end.slice(0, 10) === start.slice(0, 10)) return shortDate(start);
  const b = new Date(end);
  const sameMonth = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
  return sameMonth ? `${a.getDate()} – ${shortDate(end)}` : `${shortDate(start)} – ${shortDate(end)}`;
}

/** Simple filter chips with real counts, as in the approved Account Centre design. */
export function FilterTabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: string; count?: number }[]; value: T; onChange: (key: T) => void }) {
  return (
    <div role="tablist" className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          role="tab"
          aria-selected={value === tab.key}
          onClick={() => onChange(tab.key)}
          className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-bold transition-colors ${value === tab.key ? 'bg-clay-400 text-acacia-700' : 'border border-line bg-white text-ink-soft hover:border-clay-400'}`}
        >
          {tab.label}{tab.count !== undefined ? ` (${tab.count})` : ''}
        </button>
      ))}
    </div>
  );
}

/** A photo card: type label top-left, status top-right, the title over the picture, details and View Details below. */
export function RecordCard({
  image,
  kind,
  status,
  tone,
  title,
  lines,
  href,
  action = 'View details',
  footer,
}: {
  image?: string | null;
  kind?: string;
  status?: string;
  tone?: Tone;
  title: string;
  lines: (ReactNode | null | undefined | false)[];
  href: string;
  action?: string;
  footer?: ReactNode;
}) {
  return (
    <article className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-[0_6px_18px_rgba(7,9,15,0.08)]">
      <Link href={href} className="relative block aspect-[16/8] bg-[#111521]" aria-label={`${title} — ${action}`}>
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <span className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,#b38a52,#07090f)]" aria-hidden />
        )}
        <span className="absolute inset-0 bg-gradient-to-t from-[#07090f]/85 via-[#07090f]/20 to-transparent" aria-hidden />
        {kind && <span className="absolute left-3 top-3 rounded-full bg-[#07090f]/80 px-2.5 py-1 text-[0.6875rem] font-bold text-white ring-1 ring-white/20">{kind}</span>}
        {status && <span className={`absolute right-3 top-3 rounded-full px-2.5 py-1 text-[0.6875rem] font-bold ${TONES[tone ?? 'grey']}`}>{status}</span>}
        <h3 className="absolute inset-x-3 bottom-2.5 line-clamp-2 text-lg font-bold leading-tight text-white">{title}</h3>
      </Link>
      <div className="flex flex-1 flex-col gap-1 p-3.5 text-sm text-ink-soft">
        {lines.filter(Boolean).map((line, index) => <p key={index} className="flex min-w-0 items-start gap-2 break-words">{line}</p>)}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
          {footer ?? <span />}
          <Link href={href} className="inline-flex min-h-10 items-center rounded-full border border-clay-400 px-4 text-sm font-bold text-acacia-700 hover:bg-clay-400/15">{action}</Link>
        </div>
      </div>
    </article>
  );
}

export function CardGrid({ children }: { children: ReactNode }) {
  return <ul className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</ul>;
}

export function EmptyNote({ text, links }: { text: string; links?: { href: string; label: string }[] }) {
  return (
    <div className="mt-6 rounded-2xl border border-dashed border-line bg-white p-6 text-center text-sm text-ink-soft">
      <p className="font-semibold text-ink">{text}</p>
      {links?.length ? (
        <p className="mt-3 flex flex-wrap justify-center gap-2">
          {links.map((link) => <Link key={link.href} href={link.href} className="inline-flex min-h-10 items-center rounded-full bg-acacia-600 px-4 font-bold text-white">{link.label}</Link>)}
        </p>
      ) : null}
    </div>
  );
}

export function Loading({ error }: { error?: string | null }) {
  return error ? <p role="alert" className="mt-6 text-sm text-danger">{error}</p> : <p className="mt-6 text-sm text-ink-muted">Loading…</p>;
}
