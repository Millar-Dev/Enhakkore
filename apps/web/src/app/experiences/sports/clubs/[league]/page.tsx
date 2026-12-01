import type { Metadata } from 'next';
import { FOOTBALL_LEAGUES } from '@enhakkore/shared';
import { notFound } from 'next/navigation';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { LeagueView } from '@/components/xp/LiveSports';

type L = { slug: string; name: string; shortName?: string | null };
const find = (slug: string): L | undefined => (FOOTBALL_LEAGUES as readonly L[]).find((x) => x.slug === slug);

export async function generateMetadata({ params }: { params: Promise<{ league: string }> }): Promise<Metadata> {
  const { league } = await params;
  return { title: find(league)?.name ?? 'Competition' };
}

export default async function Page({ params }: { params: Promise<{ league: string }> }) {
  const { league } = await params;
  const l = find(league);
  if (!l) notFound();
  return (
    <PublicShell app footer={false}>
      <AppBar title={l.shortName ?? l.name} back="/experiences/sports/clubs?tab=leagues" />
      <LeagueView slug={league} />
    </PublicShell>
  );
}
