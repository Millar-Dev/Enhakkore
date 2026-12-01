import type { Metadata } from 'next';
import { SectionPage } from '@/components/xp/SectionPage';
import { pick } from '@/lib/public';

export const metadata: Metadata = { title: 'Arts & Creativity' };
export const revalidate = 10;

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <SectionPage section="ARTS" params={pick(await searchParams, ['category', 'country', 'q'])} />;
}
