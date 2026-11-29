import type { Metadata } from 'next';
import { PublicShell } from '@/components/layout/PublicShell';
import { GroupsBrowser } from '@/components/gaming/Social';

export const metadata: Metadata = { title: 'Squads, guilds & teams' };

export default function GroupsPage() {
  return (
    <PublicShell>
      <div className="zone zone-bg min-h-[60vh] pb-10">
        <GroupsBrowser />
      </div>
    </PublicShell>
  );
}
