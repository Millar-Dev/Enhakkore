import type { Metadata } from 'next';
import { SectionPage } from '@/components/xp/SectionPage';
import { pick } from '@/lib/public';

export const revalidate = 10;

export async function generateMetadata({ params }: { params: Promise<{ category: string }> }): Promise<Metadata> {
  const { category } = await params;
  return { title: category.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') };
}

/** One category's own page, e.g. Anime & Manga: its communities, activities and groups. */
export default async function CategoryPage({ params, searchParams }: { params: Promise<{ category: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { category } = await params;
  return <SectionPage section="ENTERTAINMENT" categoryPage params={{ ...pick(await searchParams, ['country', 'q']), category }} />;
}
