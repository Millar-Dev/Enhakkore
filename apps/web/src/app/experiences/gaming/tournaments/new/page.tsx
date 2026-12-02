import type { Metadata } from 'next';
import { PublicShell } from '@/components/layout/PublicShell';
import { UnlockGate } from '@/components/gaming/UnlockGate';
import { CreateTournamentForm } from '@/components/gaming/Tournaments';

export const metadata: Metadata = { title: 'Create a tournament' };

export default function NewTournamentPage() {
  return (
    <PublicShell>
      <UnlockGate title="Tournaments">
      <div className="zone zone-bg min-h-[60vh] pb-10">
        <CreateTournamentForm />
      </div>
      </UnlockGate>
    </PublicShell>
  );
}
