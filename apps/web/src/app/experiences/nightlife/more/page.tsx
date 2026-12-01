import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { SubTiles } from '@/components/xp/XpUI';
import { apiGet } from '@/lib/api';

export const metadata: Metadata = { title: 'All Social & Nightlife categories' };

export default async function Page() {
  const data = await apiGet<{ subcategories: { name: string; slug: string }[] }>('/public/xp/sections/NIGHTLIFE', 300);
  return (
    <PublicShell footer={false} bottomBar="always">
      <div className="mx-auto max-w-3xl px-4 pb-12 pt-4 text-[#222]">
        <Link href="/experiences/nightlife" className="inline-flex min-h-10 items-center text-sm font-semibold text-[#717171]">← Social & Nightlife</Link>
        <h1 className="mb-4 text-[1.75rem] font-extrabold tracking-tight">All categories</h1>
        <SubTiles items={data?.subcategories ?? []} hrefFor={(slug) => `/experiences/nightlife?category=${slug}`} />
      </div>
    </PublicShell>
  );
}
