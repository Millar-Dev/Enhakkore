import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { PublicShell } from '@/components/layout/PublicShell';
import { GuildRegister } from '@/components/gaming/HubClient';
import { HUB_BG } from '@/components/gaming/HubUI';

export const metadata: Metadata = { title: 'Register an existing guild — Gaming Hub' };

export default function RegisterGuildPage() {
  return (
    <PublicShell>
      <div className={`${HUB_BG} min-h-[70vh] text-white`}>
        <div className="shell max-w-3xl py-6 md:py-10">
          <Link href="/experiences/gaming/guilds" className="text-xs font-semibold text-white/70 hover:text-white">← Guild Directory</Link>
          <h1 className="mt-1 font-display text-[clamp(1.8rem,7vw,2.8rem)] uppercase leading-none tracking-wide">Register an existing guild</h1>
          <p className="mb-5 mt-2 text-sm text-white/70">Three short steps: the guild’s details, two screenshots, and a review. The gaming team approves it before it appears as verified.</p>
          <Suspense><GuildRegister /></Suspense>
        </div>
      </div>
    </PublicShell>
  );
}
