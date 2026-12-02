import type { Metadata } from 'next';
import { PublicShell } from '@/components/layout/PublicShell';
import { UnlockGate } from '@/components/gaming/UnlockGate';
import { TournamentDiscover } from '@/components/gaming/Tournaments';

export const metadata: Metadata = { title: 'Gaming tournaments', description: 'Friendly, guild, esports and creator tournaments on Enhakkore. Free to enter.' };

export default function TournamentsPage() {
  return (
    <PublicShell>
      <UnlockGate title="Tournaments">
      <div className="zone zone-bg min-h-[60vh] pb-10">
        <TournamentDiscover />
      </div>
      </UnlockGate>
    </PublicShell>
  );
}
