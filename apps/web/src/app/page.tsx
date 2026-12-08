import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { ExploreApp } from '@/components/explore/ExploreApp';

export const metadata: Metadata = {
  title: 'Explore — Enhakkore',
  description: 'Find activities, communities and events to join — in Tanzania and worldwide.',
};

/**
 * The app opens on Explore: Activities, Communities and Events, by country
 * (Tanzania first). No globe and no hero banner — straight to what is on.
 */
export default function ExplorePage() {
  return (
    <PublicShell app footer={false}>
      <AppBar brand title="Explore" />
      <div className="min-h-[80svh] bg-[#f6f7f9]">
        <Suspense fallback={null}><ExploreApp /></Suspense>
      </div>
    </PublicShell>
  );
}
