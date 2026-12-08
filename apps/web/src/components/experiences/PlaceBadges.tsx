import type { Listing } from '@/lib/public';

/** Trust labels: only what the record states. */
export function PlaceBadges({ place, size = 'md' }: { place: Listing; size?: 'sm' | 'md' }) {
  const cls = size === 'sm' ? 'px-2 py-0.5 text-[0.6875rem]' : 'px-3 py-1 text-xs';
  return (
    <>
      {place.visitedAt ? <span data-testid="badge-visited" className={`rounded-full bg-[#0b1f3a] font-bold text-[#f3d48a] ${cls}`}>★ Visited by Enhakkore</span> : null}
      {place.sponsored ? <span data-testid="badge-sponsored" className={`rounded-full bg-[#b8862b] font-bold text-white ${cls}`}>Paid promotion</span> : null}
      {place.infoSource === 'VERIFIED' ? <span className={`rounded-full bg-emerald-50 font-bold text-emerald-700 ring-1 ring-emerald-100 ${cls}`}>Verified details</span> : null}
      {place.infoSource === 'BUSINESS_SUBMITTED' ? <span className={`rounded-full bg-amber-50 font-bold text-amber-800 ring-1 ring-amber-100 ${cls}`}>Submitted by the business</span> : null}
    </>
  );
}
