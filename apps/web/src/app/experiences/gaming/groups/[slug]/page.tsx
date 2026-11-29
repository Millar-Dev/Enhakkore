import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { GuildPage } from '@/components/gaming/GuildPage';
import { HUB_BG } from '@/components/gaming/HubUI';

export const metadata: Metadata = { title: 'Guild, squad or team — Gaming Hub' };

/** One page per guild, squad or team: verified guilds and member-made squads share it. */
export default async function GroupPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <PublicShell>
      <div className={`${HUB_BG} min-h-[70vh] text-white`}>
        <div className="shell max-w-3xl py-6 md:py-10">
          <Link href="/experiences/gaming/guilds" className="mb-2 inline-flex min-h-10 items-center text-xs font-semibold text-white/70 hover:text-white">← Guild Directory</Link>
          <GuildPage slug={slug} />
        </div>
      </div>
    </PublicShell>
  );
}
