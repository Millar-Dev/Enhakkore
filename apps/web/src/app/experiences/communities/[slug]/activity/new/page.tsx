import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import type { CommunityData } from '@/components/xp/CommunityView';
import { NewActivityForm } from '@/components/xp/XpForms';
import { PRIMARY, XpEmpty } from '@/components/xp/XpUI';
import { apiGet } from '@/lib/api';

export const metadata: Metadata = { title: 'Create Activity' };

/** Activities are created only from inside a group; a main community sends people to its groups. */
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await apiGet<CommunityData>(`/public/xp/communities/${slug}`, 30);
  if (!data) notFound();
  const c = data.community;
  return (
    <PublicShell app footer={false}>
      <AppBar back={c.href} />
      <div className="mx-auto max-w-xl px-4 pb-12 pt-4 text-[#0b0e16]">
        <h1 className="mb-4 text-[1.75rem] font-extrabold tracking-tight">Create Activity</h1>
        {c.kind === 'GROUP' ? (
          <NewActivityForm group={{ slug: c.slug, name: c.name, parent: data.parent?.name ?? null, category: c.category, country: c.country, region: c.region ?? null }} />
        ) : (
          <XpEmpty title="Activities are organised by groups" body={`Join ${c.name}, pick the group for your area (or create one), and create the activity there.`}>
            <Link href={c.href} className={PRIMARY}>See the groups</Link>
          </XpEmpty>
        )}
      </div>
    </PublicShell>
  );
}
