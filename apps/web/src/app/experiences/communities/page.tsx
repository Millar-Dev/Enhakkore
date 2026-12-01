import type { Metadata } from 'next';
import { CommunitiesPage } from '@/components/xp/CommunitiesPage';
import { pick } from '@/lib/public';

export const metadata: Metadata = { title: 'Communities', description: 'National communities run by Enhakkore, with local groups in every region.' };
export const revalidate = 60;

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <CommunitiesPage base="/experiences/communities" params={pick(await searchParams, ['q', 'country', 'category', 'section'])} />;
}
