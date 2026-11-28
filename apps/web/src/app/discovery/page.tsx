import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PublicShell } from '@/components/layout/PublicShell';
import { Discover } from '@/components/discover/Discover';

export const metadata: Metadata = {
  title: 'Discover',
  description: 'Activities, events, trips, communities, groups, study groups, gaming and places around you — from real Enhakkore listings.',
};

export default function DiscoverPage() {
  return (
    <PublicShell>
      <Suspense fallback={<div className="min-h-[60svh] bg-[#06152a]" />}>
        <Discover />
      </Suspense>
    </PublicShell>
  );
}
