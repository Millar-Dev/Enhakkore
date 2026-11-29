import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { MatchDetail } from '@/components/gaming/HubClient';
import { HUB_BG } from '@/components/gaming/HubUI';

export const metadata: Metadata = { title: 'Match — Gaming Hub' };

export default async function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <PublicShell>
      <div className={`${HUB_BG} min-h-[70vh] text-white`}>
        <div className="shell max-w-2xl py-6 md:py-10">
          <Link href="/account/gaming?tab=matches" className="text-xs font-semibold text-white/70 hover:text-white">← My matches</Link>
          <h1 className="mb-4 mt-1 font-display text-2xl uppercase tracking-wide">Match</h1>
          <MatchDetail id={id} />
        </div>
      </div>
    </PublicShell>
  );
}
