import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import type { CommunityData } from '@/components/xp/CommunityView';
import { NewGroupForm } from '@/components/xp/XpForms';
import { apiGet } from '@/lib/api';

export const metadata: Metadata = { title: 'Create a group' };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await apiGet<CommunityData>(`/public/xp/communities/${slug}`, 30);
  if (!data) notFound();
  // Groups live inside a main community: from a group page, go up to its community.
  const main = data.community.kind === 'GROUP' && data.parent ? data.parent : data.community;
  const regions = [...new Set(data.groups.map((g) => g.region).filter((r): r is string => !!r))].sort();
  return (
    <PublicShell app footer={false}>
      <AppBar back={main.href} />
      <div className="mx-auto max-w-xl px-4 pb-12 pt-4 text-[#0b0e16]">
        <h1 className="mb-4 text-[1.75rem] font-extrabold tracking-tight">Create a group</h1>
        <NewGroupForm community={{ slug: main.slug, name: main.name, regions, course: (main as { course?: string | null }).course ?? null }} />
      </div>
    </PublicShell>
  );
}
