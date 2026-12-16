'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { readCache, writeCache } from '@/lib/cache';

export interface CampaignCard {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  coverImage: string | null;
  organiserName: string;
  category: string;
  featured: boolean;
  country: { code: string; name: string } | null;
  opensAt: string;
  closesAt: string;
  phase: 'UPCOMING' | 'OPEN' | 'PAUSED' | 'CLOSED';
  candidates: number;
}
interface Discovery {
  featured: CampaignCard[];
  open: CampaignCard[];
  closingSoon: CampaignCard[];
  upcoming: CampaignCard[];
  completed: CampaignCard[];
  categories: { key: string; count: number }[];
  total: number;
}

const FILTERS = [['all', 'All'], ['open', 'Voting open'], ['closing', 'Closing soon'], ['upcoming', 'Upcoming'], ['completed', 'Completed']] as const;
type Filter = (typeof FILTERS)[number][0];

export const PHASE_LABEL: Record<CampaignCard['phase'], string> = { OPEN: 'Voting open', PAUSED: 'Paused', UPCOMING: 'Upcoming', CLOSED: 'Closed' };
export const PHASE_STYLE: Record<CampaignCard['phase'], string> = {
  OPEN: 'bg-ds-success-soft text-ds-success',
  PAUSED: 'bg-ds-primary-soft text-ds-primary-strong',
  UPCOMING: 'bg-ds-primary-soft text-ds-primary-strong',
  CLOSED: 'bg-ds-surface-sunken text-ds-ink-muted',
};
export const shortDate = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * Explore → Events → Voting. Shows the saved copy at once and refreshes in the
 * background. No vote counts or rankings here — only verified campaign facts.
 */
export function VotingDiscovery({ q, country }: { q: string; country: string }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [category, setCategory] = useState('');
  const key = new URLSearchParams({ ...(q ? { q } : {}), ...(country ? { country } : {}), ...(category ? { category } : {}) }).toString();
  const [data, setData] = useState<Discovery | null>(null);
  const [error, setError] = useState(false);
  const live = useRef(0);

  useEffect(() => {
    const id = ++live.current;
    const seen = readCache<Discovery>(`voting:${key}`);
    setData(seen); setError(false);
    void api.get<Discovery>(`/voting${key ? `?${key}` : ''}`)
      .then((r) => { writeCache(`voting:${key}`, r); if (live.current === id) setData(r); })
      .catch(() => { if (live.current === id && !seen) setError(true); });
  }, [key]);

  const rows: [string, CampaignCard[]][] = !data ? [] : filter === 'all'
    ? [['Featured', data.featured], ['Voting open', data.open], ['Upcoming', data.upcoming], ['Completed', data.completed]]
    : [[FILTERS.find((f) => f[0] === filter)![1], filter === 'open' ? data.open : filter === 'closing' ? data.closingSoon : filter === 'upcoming' ? data.upcoming : data.completed]];
  const shown = rows.filter(([, list]) => list.length > 0);

  return (
    <div className="mt-3" data-testid="voting-discovery">
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Voting status">
        {FILTERS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={filter === k} data-testid={`voting-filter-${k}`} onClick={() => setFilter(k)} className={`h-9 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-[0.8rem] font-bold ${filter === k ? 'border-ds-ink bg-ds-ink text-ds-surface' : 'border-ds-line bg-ds-surface-raised text-ds-ink hover:border-ds-line-strong'}`}>{label}</button>
        ))}
      </div>
      {data && data.categories.length > 1 && (
        <div className="no-scrollbar -mx-4 mt-1.5 flex gap-1.5 overflow-x-auto px-4 pb-1" aria-label="Category">
          <button type="button" onClick={() => setCategory('')} className={`h-8 shrink-0 rounded-full px-3 text-[0.76rem] font-semibold ${!category ? 'bg-ds-primary text-ds-primary-ink' : 'bg-ds-surface-sunken text-ds-ink'}`}>All categories</button>
          {data.categories.map((c) => (
            <button key={c.key} type="button" onClick={() => setCategory(c.key === category ? '' : c.key)} className={`h-8 shrink-0 whitespace-nowrap rounded-full px-3 text-[0.76rem] font-semibold ${category === c.key ? 'bg-ds-primary text-ds-primary-ink' : 'bg-ds-surface-sunken text-ds-ink'}`}>{c.key}</button>
          ))}
        </div>
      )}

      <div className="mt-3" aria-live="polite">
        {error ? <p className="rounded-ds-lg border border-ds-line bg-ds-surface-raised p-5 text-center text-sm text-ds-danger">Voting campaigns could not load. Check your connection and try again.</p>
          : !data ? <div className="grid gap-3 sm:grid-cols-2">{[0, 1, 2].map((i) => <div key={i} className="h-64 animate-pulse rounded-ds-lg bg-ds-surface-sunken" />)}</div>
          : shown.length === 0 ? (
            <div className="rounded-ds-lg border border-dashed border-ds-line-strong bg-ds-surface-raised p-6 text-center" data-testid="voting-empty">
              <p className="font-bold text-ds-ink">{q ? `No campaigns or candidates match “${q}”.` : 'No voting campaigns here yet.'}</p>
              <p className="mt-1 text-[0.85rem] text-ds-ink-muted">Campaigns are run by Enhakkore and approved organisations. Check back soon.</p>
            </div>
          ) : shown.map(([title, list]) => (
            <section key={title} className="mb-6">
              <h2 className="mb-2 text-[1.02rem] font-extrabold text-ds-ink">{title}</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.map((c) => <CampaignTile key={`${title}-${c.id}`} c={c} />)}</div>
            </section>
          ))}
      </div>
    </div>
  );
}

function CampaignTile({ c }: { c: CampaignCard }) {
  const action = c.phase === 'OPEN' ? 'Vote' : 'View';
  return (
    <Link href={`/voting/${c.slug}`} data-testid="voting-card" className="group block overflow-hidden rounded-ds-lg border border-ds-line bg-ds-surface-raised shadow-ds-1 transition hover:border-ds-line-strong motion-safe:active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus">
      <div className="relative aspect-[16/9] bg-gradient-to-br from-[#111521] to-[#6b4f24]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {c.coverImage ? <img src={c.coverImage} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span aria-hidden className="grid h-full place-items-center text-5xl">🗳️</span>}
        <span className={`absolute left-2.5 top-2.5 rounded-full px-2.5 py-1 text-[0.7rem] font-bold ${PHASE_STYLE[c.phase]}`}>{PHASE_LABEL[c.phase]}</span>
        {c.featured && <span className="absolute right-2.5 top-2.5 rounded-full bg-ds-primary px-2.5 py-1 text-[0.7rem] font-bold text-ds-primary-ink">Featured</span>}
      </div>
      <div className="p-3.5">
        <p className="text-[0.7rem] font-bold uppercase tracking-wide text-ds-primary-strong">{c.category}{c.country ? ` · ${c.country.name}` : ''}</p>
        <h3 className="mt-0.5 line-clamp-2 text-[0.98rem] font-extrabold leading-snug text-ds-ink">{c.title}</h3>
        <p className="mt-0.5 truncate text-[0.8rem] text-ds-ink-muted">by {c.organiserName}</p>
        <div className="mt-2.5 flex items-center gap-2 text-[0.76rem] text-ds-ink-muted">
          <span>👥 {c.candidates} candidate{c.candidates === 1 ? '' : 's'}</span>
          <span className="text-ds-ink-faint">·</span>
          <span className="min-w-0 truncate">{c.phase === 'UPCOMING' ? `Opens ${shortDate(c.opensAt)}` : c.phase === 'CLOSED' ? `Closed ${shortDate(c.closesAt)}` : `Closes ${shortDate(c.closesAt)}`}</span>
          <span className={`ml-auto shrink-0 rounded-full px-3 py-1 text-[0.76rem] font-bold ${action === 'Vote' ? 'bg-ds-primary text-ds-primary-ink' : 'bg-ds-surface-sunken text-ds-ink'}`}>{action}</span>
        </div>
      </div>
    </Link>
  );
}
