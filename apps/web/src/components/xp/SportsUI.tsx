'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { SUB_ICON, when, type XpCardData } from './XpUI';

/** Browse Sports: the six main sports in a row, and More for the rest. */
export function SportsRow({ sports, active }: { sports: { slug: string; name: string }[]; active?: string }) {
  const [all, setAll] = useState(false);
  const main = sports.slice(0, 6);
  const shown = all ? sports : main;
  const label = (n: string) => n.replace('Running & Jogging', 'Running').replace('Gym and Fitness', 'Gym & Fitness');
  return (
    <div>
      <ul className={all ? 'grid grid-cols-4 gap-2 sm:grid-cols-7' : 'no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1'}>
        {shown.map((s) => (
          <li key={s.slug} className={all ? '' : 'shrink-0'}>
            <Link href={active === s.slug ? '/experiences/sports' : `/experiences/sports?sport=${s.slug}`} aria-current={active === s.slug ? 'page' : undefined} className={`flex h-[5.25rem] flex-col items-center justify-center gap-1 rounded-2xl px-2 text-center text-[0.72rem] font-semibold leading-tight ${all ? '' : 'w-[5.25rem]'} ${active === s.slug ? 'bg-ds-ground text-white' : 'border border-ds-line bg-ds-surface-raised text-ds-ink shadow-[0_2px_8px_rgba(0,0,0,0.05)]'}`}>
              <span aria-hidden className="text-[1.6rem] leading-none">{SUB_ICON[s.name] ?? '🏅'}</span>
              <span className="line-clamp-2">{label(s.name)}</span>
            </Link>
          </li>
        ))}
        {sports.length > 6 && (
          <li className={all ? '' : 'shrink-0'}>
            <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className={`flex h-[5.25rem] flex-col items-center justify-center gap-1 rounded-2xl border border-ds-line bg-ds-surface-raised text-[0.72rem] font-semibold text-ds-ink shadow-[0_2px_8px_rgba(0,0,0,0.05)] ${all ? 'w-full' : 'w-[5.25rem]'}`}>
              <span aria-hidden className="text-[1.4rem] leading-none">{all ? '−' : '•••'}</span>{all ? 'Less' : 'More'}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

/** A small vertical card so several show at once; swipe for more. */
export function MiniCard({ card }: { card: XpCardData }) {
  return (
    <Link href={card.href} prefetch={false} className="group block w-[42vw] max-w-[11.5rem] shrink-0 snap-start sm:w-[11.5rem]">
      <div className="relative aspect-[4/5] overflow-hidden rounded-2xl bg-gradient-to-br from-[#217a4d] to-[#1a6340] shadow-[0_4px_14px_-6px_rgba(0,0,0,0.3)]">
        {card.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={card.image} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.04]" />
        ) : <span aria-hidden className="flex h-full items-center justify-center text-5xl">{SUB_ICON[card.category ?? ''] ?? '🏃'}</span>}
        {card.featured && <span className="absolute left-2 top-2 rounded-full bg-ds-primary px-2 py-0.5 text-[0.65rem] font-bold text-ds-primary-ink">Featured</span>}
        {card.count > 0 && <span className="absolute bottom-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-[0.68rem] font-bold text-white">👥 {card.count}</span>}
      </div>
      <p className="mt-1.5 line-clamp-2 text-[0.88rem] font-bold leading-tight text-ds-ink">{card.title}</p>
      {card.where && <p className="truncate text-[0.75rem] text-ds-ink-muted">📍 {card.where}</p>}
      <p className="truncate text-[0.75rem] text-ds-ink-muted">📅 {when(card.startsAt)}</p>
    </Link>
  );
}

export function MiniRow({ title, href, children }: { title: string; href?: string; children: React.ReactNode }) {
  return (
    <section className="mt-7">
      <div className="mb-2.5 flex items-center justify-between">
        <h2 className="text-[1.15rem] font-extrabold tracking-tight text-ds-ink">{title}</h2>
        {href && <Link href={href} className="inline-flex min-h-10 shrink-0 items-center whitespace-nowrap text-sm font-bold text-ds-primary-strong">See all</Link>}
      </div>
      <div className="no-scrollbar -mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 sm:scroll-px-6">{children}</div>
    </section>
  );
}

/** Recommended for You: the signed-in member's interests and city; hidden when nothing genuinely matches. */
export function RecommendedMini({ path }: { path: string }) {
  const { status } = useSession();
  const [items, setItems] = useState<XpCardData[]>([]);
  useEffect(() => {
    if (status !== 'authenticated') return;
    void api.get<{ recommended: XpCardData[] }>(path).then((r) => setItems(r.recommended ?? [])).catch(() => undefined);
  }, [status, path]);
  if (!items.length) return null;
  return <MiniRow title="Recommended for You" href="/experiences/sports/activities">{items.map((c) => <MiniCard key={c.id} card={c} />)}</MiniRow>;
}
