import type { Metadata } from 'next';
import Link from 'next/link';
import { COUNTRIES, EXPERIENCE_CATEGORIES } from '@enhakkore/shared';
import { PublicShell } from '@/components/layout/PublicShell';
import { SuggestForm } from '@/components/xp/XpForms';
import { pick } from '@/lib/public';

export const metadata: Metadata = { title: 'Suggest a Community' };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['section']);
  return (
    <PublicShell footer={false} bottomBar="always">
      <div className="mx-auto max-w-xl px-4 pb-12 pt-4 text-[#222]">
        <Link href="/experiences/communities" className="inline-flex min-h-10 items-center text-sm font-semibold text-[#717171]">← Communities</Link>
        <h1 className="text-[1.75rem] font-extrabold tracking-tight">Suggest a Community</h1>
        <p className="mb-4 text-[#484848]">Can’t find the community you’re looking for? Tell us. Main communities are created and run by Enhakkore.</p>
        <SuggestForm section={params.section} sections={EXPERIENCE_CATEGORIES.map((c) => ({ key: c.key, label: c.label }))} countries={COUNTRIES.map((c) => ({ code: c.code, name: c.name }))} />
      </div>
    </PublicShell>
  );
}
