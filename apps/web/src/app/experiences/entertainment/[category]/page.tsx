import type { Metadata } from 'next';
import { CategoryScreen, categoryName } from '@/components/xp/CategoryScreen';

export async function generateMetadata({ params }: { params: Promise<{ category: string }> }): Promise<Metadata> {
  const { category } = await params;
  return { title: categoryName('ENTERTAINMENT', category) };
}

/** One category's own page, e.g. Movies & Cinema: its subcategories, communities and groups, near you first. */
export default async function CategoryPage({ params }: { params: Promise<{ category: string }> }) {
  const { category } = await params;
  return <CategoryScreen section="ENTERTAINMENT" slug={category} />;
}
