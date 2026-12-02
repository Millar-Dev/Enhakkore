import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { LiveNow } from '@/components/xp/LiveScores';

export const metadata: Metadata = { title: 'Live Now', description: 'Live scores across sports, updating as they happen.' };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { sport } = await searchParams;
  return (
    <PublicShell app footer={false}>
      <AppBar back="/experiences/sports/clubs" transparent />
      <LiveNow initialSport={sport || 'football'} />
    </PublicShell>
  );
}
