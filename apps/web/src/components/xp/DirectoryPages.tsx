import { Suspense } from 'react';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { apiGet } from '@/lib/api';
import { ActivitiesDirectory, CommunitiesDirectory } from './Directory';

async function sportsList() {
  const d = await apiGet<{ subcategories: { slug: string; name: string }[] }>('/public/xp/sections/SPORTS', 300);
  return d?.subcategories ?? [];
}

/** Communities: one directory for all communities, filtered by sport, club and country. */
export async function CommunitiesScreen({ back = '/experiences/sports' }: { back?: string }) {
  const [sports, clubs] = await Promise.all([sportsList(), apiGet<{ items: { slug: string; name: string; logoUrl: string | null }[] }>('/public/xp/clubs', 300)]);
  return (
    <PublicShell app footer={false}>
      <AppBar title="Communities" back={back} />
      <Suspense fallback={<div className="h-[60svh]" />}>
        <CommunitiesDirectory sports={sports} clubs={clubs?.items ?? []} />
      </Suspense>
    </PublicShell>
  );
}

/** Activities: one continuous list with All, Upcoming, Following, Country and Date. */
export async function ActivitiesScreen() {
  const sports = await sportsList();
  return (
    <PublicShell app footer={false}>
      <AppBar title="Activities" back="/experiences/sports" />
      <Suspense fallback={<div className="h-[60svh]" />}>
        <ActivitiesDirectory sports={sports} />
      </Suspense>
    </PublicShell>
  );
}
