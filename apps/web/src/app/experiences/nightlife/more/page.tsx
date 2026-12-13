import type { Metadata } from 'next';
import Link from 'next/link';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { SubTiles } from '@/components/xp/XpUI';
import { apiGet } from '@/lib/api';

export const metadata: Metadata = { title: 'All Social & Nightlife categories' };

export default async function Page() {
  const data = await apiGet<{ subcategories: { name: string; slug: string }[] }>('/public/xp/sections/NIGHTLIFE', 300);
  return (
    <PublicShell app footer={false}>
      <AppBar back="/experiences/nightlife" />
      <div className="mx-auto max-w-3xl px-4 pb-12 pt-4 text-[#0b0e16]">
        <h1 className="mb-4 text-[1.75rem] font-extrabold tracking-tight">All categories</h1>
        <SubTiles items={data?.subcategories ?? []} hrefFor={(slug) => `/experiences/nightlife?category=${slug}`} />
      </div>
    </PublicShell>
  );
}
