import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { VotingCampaign, type CampaignData } from '@/components/voting/VotingCampaign';
import { apiGet } from '@/lib/api';

export const revalidate = 30;
const load = (slug: string) => apiGet<CampaignData>(`/voting/${slug}`, 30);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const data = await load((await params).slug);
  if (!data) return { title: 'Voting' };
  const c = data.campaign;
  const description = c.summary || `${c.organiserName} · ${data.candidates.length} candidates · Vote on Enhakkore`;
  return {
    title: c.title,
    description,
    openGraph: { title: c.title, description, ...(c.coverImage ? { images: [c.coverImage] } : {}) },
    twitter: { card: c.coverImage ? 'summary_large_image' : 'summary', title: c.title, description },
  };
}

export default async function VotingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await load(slug);
  if (!data) notFound();
  return (
    <PublicShell app footer={false}>
      <AppBar title="" back transparent />
      <VotingCampaign slug={slug} initial={data} />
    </PublicShell>
  );
}
