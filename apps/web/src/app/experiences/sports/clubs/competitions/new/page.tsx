import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { CreateCompetition } from '@/components/xp/LocalCompetition';

export const metadata: Metadata = { title: 'Create Competition', description: 'Run a competition on Enhakkore.' };

export default function Page() {
  return (
    <PublicShell app footer={false}>
      <AppBar back="/experiences/sports/clubs/competitions" transparent />
      <CreateCompetition />
    </PublicShell>
  );
}
