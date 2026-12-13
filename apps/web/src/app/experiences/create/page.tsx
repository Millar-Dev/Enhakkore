import type { Metadata } from 'next';
import Link from 'next/link';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { CreateChooser } from '@/components/xp/XpForms';
import { pick } from '@/lib/public';

export const metadata: Metadata = { title: 'Create Experience' };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['type']);
  return (
    <PublicShell app footer={false}>
      <AppBar back="/experiences" />
      <div className="mx-auto max-w-3xl px-4 pb-12 pt-4 text-[#0b0e16]">
        <h1 className="mb-4 text-[1.75rem] font-extrabold tracking-tight">Create Experience</h1>
        <CreateChooser type={params.type} />
      </div>
    </PublicShell>
  );
}
