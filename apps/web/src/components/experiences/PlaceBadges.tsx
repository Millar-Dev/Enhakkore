import type { Listing } from '@/lib/public';

/** Trust labels: only what the record states. */
export function PlaceBadges({ place, size = 'md' }: { place: Listing; size?: 'sm' | 'md' }) {
  const cls = size === 'sm' ? 'px-2 py-0.5 text-[0.6875rem]' : 'px-3 py-1 text-xs';
  return (
    <>
      {place.visitedAt ? <span data-testid="badge-visited" className={`rounded-full bg-[#111521] font-bold text-[#ecd9ae] ${cls}`}>★ Visited by Enhakkore</span> : null}
      {place.sponsored ? <span data-testid="badge-sponsored" className={`rounded-full bg-[#a87d45] font-bold text-white ${cls}`}>Paid promotion</span> : null}
      {place.infoSource === 'VERIFIED' ? <span className={`rounded-full bg-[#eaf5ef] font-bold text-[#1a6340] ring-1 ring-[#c9e6d6] ${cls}`}>Verified details</span> : null}
      {place.infoSource === 'BUSINESS_SUBMITTED' ? <span className={`rounded-full bg-[#fbf6ec] font-bold text-[#6b4f24] ring-1 ring-[#ecd9ae] ${cls}`}>Submitted by the business</span> : null}
    </>
  );
}
