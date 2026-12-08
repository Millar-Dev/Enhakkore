import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { ExperiencesApp } from '@/components/experiences/ExperiencesApp';

export const metadata: Metadata = {
  title: 'Experiences',
  description: 'Restaurants, stays, venues and attractions — and the places Enhakkore has visited.',
};

export default function ExperiencesPage() {
  return (
    <PublicShell app footer={false}>
      {/* No logos in this header (R41): the page title carries it. */}
      <AppBar title="Experiences" />
      <div className="min-h-[70svh] bg-white">
        <Suspense><ExperiencesApp /></Suspense>
      </div>
    </PublicShell>
  );
}
