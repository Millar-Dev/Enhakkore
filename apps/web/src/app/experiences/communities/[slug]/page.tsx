import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { CommunityView, type CommunityData } from '@/components/xp/CommunityView';
import { LegacyCommunityPage } from '@/components/xp/LegacyCommunity';
import { apiGet } from '@/lib/api';
import { RecapFeed } from '@/components/recaps/Recaps';

export const revalidate = 30;
const load = (slug: string) => apiGet<CommunityData>(`/public/xp/communities/${slug}`, 30);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const data = await load((await params).slug);
  return { title: data?.community.name ?? 'Community', description: data?.community.summary ?? undefined };
}

/** Communities and their groups use the app layout; study groups keep their full page. */
export default async function CommunityPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await load(slug);
  if (!data || data.community.kind === 'STUDY_GROUP') return <LegacyCommunityPage slug={slug} />;
  return (
    <PublicShell app footer={false}>
      <AppBar back={data.parent ? data.parent.href : true} transparent />
      <div className="min-h-[70svh] bg-ds-surface-raised text-ds-ink">
        <CommunityView initial={data} />
        {/* Recaps of this community's activities that their authors shared here (private communities: members only). */}
        <div className="mx-auto max-w-xl px-4 pb-10"><RecapFeed community={slug} onlyWhenAny title="Recaps" /></div>
      </div>
    </PublicShell>
  );
}
