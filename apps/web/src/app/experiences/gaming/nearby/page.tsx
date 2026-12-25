import { NearbyFinder } from '@/components/gaming/NearbyFinder';
import { PublicShell } from '@/components/layout/PublicShell';

/**
 * Nearby Finder. PublicShell is a server component (it reads the site settings on the server),
 * so the page stays a server component and the interactive finder is a client component inside it.
 */
export default function NearbyPage() {
  return (
    <PublicShell>
      <NearbyFinder />
    </PublicShell>
  );
}
