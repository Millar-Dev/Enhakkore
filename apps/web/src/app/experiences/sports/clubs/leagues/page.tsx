import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { AllLeagues } from '@/components/xp/LeaguesHub';
import type { League } from '@/components/xp/LiveSports';
import { apiGet } from '@/lib/api';

export const metadata: Metadata = { title: 'All Leagues', description: 'Every league and competition we follow.' };
export const revalidate = 300;

export default async function Page() {
  const data = await apiGet<{ connected: boolean; items: League[] }>('/public/sports/leagues', 300);
  return (
    <PublicShell app footer={false}>
      <AppBar back="/experiences/sports/clubs" transparent />
      <AllLeagues leagues={data?.items ?? []} connected={!!data?.connected} />
    </PublicShell>
  );
}
