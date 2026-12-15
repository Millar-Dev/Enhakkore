import type { Metadata } from 'next';
import { Suspense } from 'react';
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
    <PublicShell footer={false}>
      <div className="min-h-[70svh] bg-ds-surface">
        <Suspense><ExperiencesApp heroImage={settings.pages?.experiencesHeroImage} /></Suspense>
      </div>
    </PublicShell>
  );
}
