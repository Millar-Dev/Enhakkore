import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { NewGathering } from '@/components/xp/Nightlife';
import { apiGet } from '@/lib/api';

export const metadata: Metadata = { title: 'Create a Social & Nightlife experience' };

export default async function Page() {
  const data = await apiGet<{ subcategories: { id: string; name: string }[] }>('/public/xp/sections/NIGHTLIFE', 300);
  return (
    <PublicShell footer={false} bottomBar="always">
      <div className="mx-auto max-w-xl px-4 pb-12 pt-4 text-[#222]">
        <Link href="/experiences/nightlife" className="inline-flex min-h-10 items-center text-sm font-semibold text-[#717171]">← Social & Nightlife</Link>
        <h1 className="text-[1.75rem] font-extrabold tracking-tight">Create Experience</h1>
        <p className="mb-5 text-[#484848]">House party, club night, rooftop, brunch or meetup. It goes live as soon as you publish.</p>
        <NewGathering categories={data?.subcategories ?? []} />
      </div>
    </PublicShell>
  );
}
