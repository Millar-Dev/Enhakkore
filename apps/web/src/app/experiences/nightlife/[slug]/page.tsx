import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { GatheringView } from '@/components/xp/Nightlife';
import { apiGet } from '@/lib/api';
import { pick } from '@/lib/public';

type Data = Parameters<typeof GatheringView>[0]['initial'];

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const d = await apiGet<NonNullable<Data>>(`/public/xp/gatherings/${(await params).slug}`, 30);
  // Private and unlisted invitations are never indexed.
  return d ? { title: d.gathering.title, description: d.gathering.description.slice(0, 160), openGraph: d.gathering.cover ? { images: [d.gathering.cover] } : undefined } : { title: 'Invitation', robots: { index: false } };
}

/** The invitation page. Public ones render on the server; private/unlisted ones load with the link's code. */
export default async function Page({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const { code } = pick(await searchParams, ['code']);
  const initial = code ? null : await apiGet<NonNullable<Data>>(`/public/xp/gatherings/${slug}`, 15);
  return (
    <PublicShell app footer={false}>
      <AppBar back={true} />
      <GatheringView slug={slug} code={code} initial={initial} />
    </PublicShell>
  );
}
