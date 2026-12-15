import type { Listing } from '@/lib/public';
import { Badge, DsIcon } from '@/components/ds';

/** Trust labels: only what the record states. */
export function PlaceBadges({ place }: { place: Listing; size?: 'sm' | 'md' }) {
  return (
    <>
      {place.visitedAt ? <span data-testid="badge-visited"><Badge tone="primary" icon={<DsIcon.check size={12} strokeWidth={2.6} />}>Visited by Enhakkore</Badge></span> : null}
      {place.sponsored ? <span data-testid="badge-sponsored"><Badge tone="citrus">Paid promotion</Badge></span> : null}
      {place.infoSource === 'VERIFIED' ? <Badge tone="success">Verified details</Badge> : null}
      {place.infoSource === 'BUSINESS_SUBMITTED' ? <Badge tone="warning">Submitted by the business</Badge> : null}
    </>
  );
}
