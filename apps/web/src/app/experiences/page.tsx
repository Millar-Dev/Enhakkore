import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AppBar } from '@/components/layout/AppBar';
import { PageHero } from '@/components/layout/PageHero';
import { PublicShell } from '@/components/layout/PublicShell';
import { getSite } from '@/lib/site';
import { ExperiencesApp } from '@/components/experiences/ExperiencesApp';

export const metadata: Metadata = {
  title: 'Experiences',
  description: 'Restaurants, stays, venues and attractions — and the places Enhakkore has visited.',
};

export default async function ExperiencesPage() {
  const { settings } = await getSite();
  return (
    <PublicShell app footer={false}>
      {/* No logos in this header (R41): the page title carries it. */}
      <AppBar title="Experiences" />
      <div className="min-h-[70svh] bg-white">
        <PageHero page="experiences" image={settings.pages?.experiencesHeroImage} />
        <Suspense><ExperiencesApp /></Suspense>
      </div>
    </PublicShell>
  );
}
