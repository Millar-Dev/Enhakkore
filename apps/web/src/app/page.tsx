import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PublicShell } from '@/components/layout/PublicShell';
import { getSite } from '@/lib/site';
import { ExploreApp } from '@/components/explore/ExploreApp';

export const metadata: Metadata = {
  title: 'Explore — Enhakkore',
  description: 'Find activities, communities and events to join — in Tanzania and worldwide.',
};

/**
 * The app opens on Explore: Activities, Communities and Events, by country
 * (Tanzania first). No globe; one photo at the top, then straight to what is on.
 */
export default async function ExplorePage() {
  const { settings } = await getSite();
  return (
    <PublicShell app footer={false}>
      <div className="min-h-[80svh] bg-[#f6f7f9]">
        <Suspense fallback={null}><ExploreApp heroImage={settings.pages?.exploreHeroImage} /></Suspense>
      </div>
    </PublicShell>
  );
}
