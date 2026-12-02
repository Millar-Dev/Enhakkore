import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { SportPage } from '@/components/xp/LiveScores';

const LABELS: Record<string, string> = { basketball: 'Basketball', volleyball: 'Volleyball', rugby: 'Rugby', hockey: 'Ice Hockey', handball: 'Handball', baseball: 'Baseball', 'american-football': 'American Football' };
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
