import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { CreateChooser } from '@/components/xp/XpForms';
import { pick } from '@/lib/public';

export const metadata: Metadata = { title: 'Create Experience' };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['type']);
  return (
    <PublicShell footer={false} bottomBar="always">
      <div className="mx-auto max-w-3xl px-4 pb-12 pt-4 text-[#222]">
        <Link href="/experiences" className="inline-flex min-h-10 items-center text-sm font-semibold text-[#717171]">← Experiences</Link>
        <h1 className="mb-4 text-[1.75rem] font-extrabold tracking-tight">Create Experience</h1>
        <CreateChooser type={params.type} />
      </div>
    </PublicShell>
  );
}
