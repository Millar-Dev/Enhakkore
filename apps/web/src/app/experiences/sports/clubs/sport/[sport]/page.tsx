import type { Metadata } from 'next';
import { SCORE_SPORTS } from '@enhakkore/shared';
import { notFound } from 'next/navigation';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { SportPage } from '@/components/xp/LiveScores';

const LABELS: Record<string, string> = Object.fromEntries(SCORE_SPORTS.filter((x) => x.key !== 'football').map((x) => [x.key, x.label]));
export const metadata: Metadata = { title: 'Live scores' };

export default async function Page({ params }: { params: Promise<{ sport: string }> }) {
  const { sport } = await params;
  if (!LABELS[sport]) notFound();
  return (
    <PublicShell app footer={false}>
      <AppBar back="/experiences/sports/clubs" transparent />
      <SportPage sport={sport} label={LABELS[sport]} />
    </PublicShell>
  );
}
