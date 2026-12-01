import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { SportsCenter, type League } from '@/components/xp/LiveSports';
import { apiGet } from '@/lib/api';

export const metadata: Metadata = { title: 'Teams & Clubs', description: 'Live scores, fixtures, results, standings and teams.' };
export const revalidate = 300;

/** Teams & Clubs: live sporting information. Fan communities are in Communities, not here. */
export default async function Page() {
  const data = await apiGet<{ connected: boolean; items: League[] }>('/public/sports/leagues', 300);
  return (
    <PublicShell app footer={false}>
      <AppBar title="Teams & Clubs" back="/experiences/sports" />
      <SportsCenter leagues={data?.items ?? []} connected={!!data?.connected} />
    </PublicShell>
  );
}
