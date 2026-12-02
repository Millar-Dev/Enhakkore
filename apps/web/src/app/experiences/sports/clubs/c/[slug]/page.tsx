import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { LocalCompetition } from '@/components/xp/LocalCompetition';

export const metadata: Metadata = { title: 'Competition' };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <PublicShell app footer={false}>
      <AppBar back="/experiences/sports/clubs/competitions" transparent />
      <LocalCompetition slug={slug} />
    </PublicShell>
  );
}
