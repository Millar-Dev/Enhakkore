import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { PredictionsHub } from '@/components/xp/Predictions';
import type { League } from '@/components/xp/LiveSports';
import { apiGet } from '@/lib/api';

export const metadata: Metadata = { title: 'Predictions', description: 'Football predictions by league, bet slips with booking codes, the predictions chat, fixtures, league tables and teams. 18+ only.' };
export const revalidate = 300;

export default async function Page() {
  const data = await apiGet<{ connected: boolean; items: League[] }>('/public/sports/leagues', 300);
  return (
    <PublicShell app footer={false}>
      <AppBar back="/" transparent />
      <PredictionsHub leagues={data?.items ?? []} connected={!!data?.connected} />
    </PublicShell>
  );
}
