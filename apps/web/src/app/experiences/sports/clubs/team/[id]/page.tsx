import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { TeamView } from '@/components/xp/LiveSports';

export const metadata: Metadata = { title: 'Team' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  return (
    <PublicShell app footer={false}>
      <AppBar title="Team" back />
      <TeamView id={id} />
    </PublicShell>
  );
}
