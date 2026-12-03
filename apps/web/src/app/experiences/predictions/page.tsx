import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { PredictionsHub } from '@/components/xp/Predictions';

export const metadata: Metadata = { title: 'Predictions', description: 'Live and upcoming football predictions by league, bet slips with booking codes, and the predictions chat. 18+ only.' };

export default function Page() {
  return (
    <PublicShell app footer={false}>
      <AppBar back="/" transparent />
      <PredictionsHub />
    </PublicShell>
  );
}
