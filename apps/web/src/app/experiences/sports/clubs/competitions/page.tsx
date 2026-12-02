import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { Competitions } from '@/components/xp/LeaguesHub';

export const metadata: Metadata = { title: 'Competitions', description: 'Cups, tournaments and challenges.' };

export default function Page() {
  return (
    <PublicShell app footer={false}>
      <AppBar back="/experiences/sports/clubs" transparent />
      <Competitions />
    </PublicShell>
  );
}
