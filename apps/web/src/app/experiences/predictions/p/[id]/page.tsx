import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { AdultGate, PredictionPostPage } from '@/components/xp/Predictions';

export const metadata: Metadata = { title: 'Bet slip', description: 'An official bet slip or prediction. 18+ only.' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <PublicShell app footer={false}>
      <AppBar back="/experiences/predictions" transparent />
      <AdultGate><PredictionPostPage id={id} /></AdultGate>
    </PublicShell>
  );
}
