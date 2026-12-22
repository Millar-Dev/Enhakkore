'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { EXPLORE_SECTIONS } from '@enhakkore/shared';
import { api } from '@/lib/api';
import { Panel, StatusPill } from './AdminShell';

interface Cat { id: string; name: string; icon: string | null; kind: string; group: string | null; section?: string | null; status: string }
interface PlaceRow { id: string; name: string; status: string; updatedAt: string; coverImage?: string | null }

/**
 * The Explore desk: what an Explore editor needs and nothing else — search the
 * places, add a new one by choosing what it is, and pick up recent work.
 */
export function ExploreDesk() {
  const router = useRouter();
  const [cats, setCats] = useState<Cat[]>([]);
  const [recent, setRecent] = useState<PlaceRow[] | null>(null);
  const [drafts, setDrafts] = useState<number | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    api.get<Cat[]>('/cc/lookup/categories').then((rows) => setCats(rows.filter((c) => c.kind === 'PLACE' && c.status !== 'ARCHIVED'))).catch(() => undefined);
    api.get<{ items: PlaceRow[] }>('/cc/r/places?pageSize=6&sort=updatedAt&dir=desc').then((r) => setRecent(r.items)).catch(() => setRecent([]));
    api.get<{ total: number }>('/cc/r/places?pageSize=1&status=DRAFT').then((r) => setDrafts(r.total)).catch(() => undefined);
  }, []);
  const groups = useMemo(() => {
    const label = (c: Cat) => EXPLORE_SECTIONS.find((s) => s.key === (c.section ?? c.group))?.label ?? c.group ?? 'Other';
    const out = new Map<string, Cat[]>();
    for (const c of cats) out.set(label(c), [...(out.get(label(c)) ?? []), c]);
    return [...out.entries()];
  }, [cats]);

  return (
    <div className="mb-6 space-y-5">
      <form onSubmit={(e) => { e.preventDefault(); router.push(`/admin/r/places${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`); }} className="flex h-12 items-center gap-2 rounded-full border border-line bg-white px-4 shadow-sm">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--t-muted, #5d6474)" strokeWidth="2.4" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search places on Explore…" aria-label="Search places on Explore" className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none" />
        <button type="submit" className="rounded-full bg-[#111521] px-4 py-1.5 text-sm font-bold text-white">Search</button>
      </form>

      <Panel title="Add a place to Explore">
        <p className="mb-3 text-sm text-ink-muted">Choose what it is. The form then asks only what matters for it — rooms and prices for a hotel, menu and hours for a restaurant, capacity for a venue.</p>
        {groups.length === 0 && <Link href="/admin/r/places/new" className="inline-flex min-h-11 items-center rounded-full bg-[#111521] px-5 text-sm font-bold text-white">+ Add a place</Link>}
        <div className="space-y-4">
          {groups.map(([section, list]) => (
            <div key={section}>
              <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-muted">{section}</p>
              <div className="flex flex-wrap gap-2">
                {list.map((c) => (
                  <Link key={c.id} href={`/admin/r/places/new?category=${c.id}`} className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line bg-white px-3.5 text-sm font-semibold hover:border-acacia-600">
                    {c.icon && <span aria-hidden>{c.icon}</span>}{c.name}
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Recently edited">
        {recent === null ? <p className="text-sm text-ink-muted">Loading…</p> : recent.length === 0 ? <p className="text-sm text-ink-muted">No places yet.</p> : (
          <ul className="divide-y divide-line">
            {recent.map((p) => (
              <li key={p.id}>
                <Link href={`/admin/r/places/${p.id}`} className="flex min-h-12 items-center justify-between gap-3 py-2">
                  <span className="min-w-0 truncate font-semibold text-ink">{p.name}</span>
                  <StatusPill status={p.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap gap-3 text-sm font-semibold">
          <Link href="/admin/r/places" className="text-acacia-700 underline">All places</Link>
          <Link href="/admin/r/places?status=DRAFT" className="text-acacia-700 underline">Drafts{drafts != null ? ` (${drafts})` : ''}</Link>
        </div>
      </Panel>
    </div>
  );
}
