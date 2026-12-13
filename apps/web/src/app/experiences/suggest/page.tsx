import type { Metadata } from 'next';
import Link from 'next/link';
import { COUNTRIES, EXPERIENCE_CATEGORIES } from '@enhakkore/shared';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { SuggestForm } from '@/components/xp/XpForms';
import { pick } from '@/lib/public';

export const metadata: Metadata = { title: 'Request a Community' };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['section', 'interest', 'scope']);
  return (
    <PublicShell app footer={false}>
      <AppBar back="/experiences/communities" />
      <div className="mx-auto max-w-xl px-4 pb-12 pt-4 text-[#0b0e16]">
        <h1 className="text-[1.75rem] font-extrabold tracking-tight">Request a Community</h1>
        <p className="mb-4 text-[#232838]">Can’t find your community — a game, a show, a sport, your course? Request it here. The team reviews every request and you get a notification when it is decided.</p>
        <SuggestForm section={params.section} interest={params.interest} worldwide={params.scope === 'world'} sections={[...EXPERIENCE_CATEGORIES.map((c) => ({ key: c.key, label: c.label })), { key: 'GAMING', label: 'Gaming' }]} countries={COUNTRIES.map((c) => ({ code: c.code, name: c.name }))} />
      </div>
    </PublicShell>
  );
}
