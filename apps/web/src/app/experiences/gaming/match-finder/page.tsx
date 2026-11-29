import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { PublicShell } from '@/components/layout/PublicShell';
import { MatchFinder } from '@/components/gaming/HubClient';
import { HUB_BG } from '@/components/gaming/HubUI';

export const metadata: Metadata = { title: 'Match Finder — Gaming Hub', description: 'Find players by game and city, see their gaming cards and send a challenge.' };

export default function MatchFinderPage() {
  return (
    <PublicShell>
      <div className={`${HUB_BG} min-h-[70vh] text-white`}>
        <div className="shell py-6 md:py-10">
          <Link href="/experiences/gaming" className="text-xs font-semibold text-white/70 hover:text-white">← Gaming Hub</Link>
          <div className="mb-5 mt-1 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-display text-[clamp(1.9rem,7vw,3rem)] uppercase leading-none tracking-wide [overflow-wrap:anywhere]">Match Finder</h1>
              <p className="mt-2 max-w-xl text-sm text-white/70">Find players by game and city, see their gaming card and send a challenge. Accepted matches get their own chat. For members aged 18 and over.</p>
            </div>
            <Link href="/account/gaming?tab=matches" className="inline-flex h-11 items-center rounded-full border border-white/30 px-5 text-sm font-semibold hover:bg-white/10">My match requests</Link>
          </div>
          <Suspense><MatchFinder /></Suspense>
        </div>
      </div>
    </PublicShell>
  );
}
