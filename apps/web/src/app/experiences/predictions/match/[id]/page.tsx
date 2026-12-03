import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { AdultGate, PredictionMatchPage } from '@/components/xp/Predictions';

export const metadata: Metadata = { title: 'Match predictions', description: 'Official predictions for this match. 18+ only.' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <PublicShell app footer={false}>
      <AppBar back="/experiences/predictions" transparent />
      <AdultGate><PredictionMatchPage id={id} /></AdultGate>
    </PublicShell>
  );
}
