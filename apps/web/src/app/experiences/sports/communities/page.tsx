import type { Metadata } from 'next';
import { CommunitiesPage } from '@/components/xp/CommunitiesPage';
import { pick } from '@/lib/public';

export const metadata: Metadata = { title: 'Sports Communities' };
export const revalidate = 60;

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <CommunitiesPage section="SPORTS" base="/experiences/sports/communities" params={pick(await searchParams, ['q', 'country', 'category'])} />;
}
