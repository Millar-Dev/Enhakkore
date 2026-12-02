import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { MatchCentre } from '@/components/xp/LiveScores';

export const metadata: Metadata = { title: 'Match' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,12}$/.test(id)) notFound();
  return (
    <PublicShell app footer={false}>
      <AppBar back transparent />
      <MatchCentre id={id} />
    </PublicShell>
  );
}
