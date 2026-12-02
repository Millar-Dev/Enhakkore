import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { LeaguesHome } from '@/components/xp/LeaguesHub';
import type { League } from '@/components/xp/LiveSports';
import { apiGet } from '@/lib/api';

export const metadata: Metadata = { title: 'Leagues & Competitions', description: 'Leagues, competitions, fixtures, results and standings.' };
export const revalidate = 300;

export default async function Page() {
  const data = await apiGet<{ connected: boolean; items: League[] }>('/public/sports/leagues', 300);
  return (
    <PublicShell app footer={false}>
      <AppBar back="/experiences/sports" transparent />
      <LeaguesHome leagues={data?.items ?? []} connected={!!data?.connected} />
    </PublicShell>
  );
}
