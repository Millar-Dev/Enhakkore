import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { EXPERIENCE_CATEGORIES, slugify } from '@enhakkore/shared';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { CategoryBrowse } from './Directory';
import { SECTION_PATH } from './XpUI';

/** The name of a category from its address (Movies & Cinema from movies-cinema). */
export function categoryName(section: string, slug: string) {
  const known = EXPERIENCE_CATEGORIES.find((c) => c.key === section)?.subcategories.find((n) => slugify(n) === slug);
  return known ?? slug.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/** One category's page: search, its subcategories, and its own communities and groups. */
export function CategoryScreen({ section, slug }: { section: string; slug: string }) {
  // Esports belongs to the Gaming Hub, not Entertainment.
  if (/esport/.test(slug)) redirect('/experiences/gaming');
  const name = categoryName(section, slug);
  return (
    <PublicShell app footer={false}>
      <AppBar title={name} back={`/experiences/${SECTION_PATH[section]}`} />
      <Suspense fallback={<div className="h-[60svh]" />}>
        <CategoryBrowse slug={slug} name={name} section={section} />
      </Suspense>
    </PublicShell>
  );
}
