import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PublicShell } from '@/components/layout/PublicShell';
import { getSite, waHref, waNumbers } from '@/lib/site';
import { ExploreApp } from '@/components/explore/ExploreApp';

export const metadata: Metadata = {
  title: 'Explore — Enhakkore',
  description: 'Find activities, communities and events to join — in Tanzania and worldwide.',
};

/**
 * The app opens on Explore: Activities, Communities and Events, by the
 * member's chosen place. Computers keep the site header (six destinations);
 * phones and tablets get Explore's own compact action bar instead of it, with
 * the six destinations in the bottom tab bar.
 */
export default async function ExplorePage() {
  const { settings } = await getSite();
  const whatsapp = waNumbers(settings).map((number, index) => ({ label: number.label, display: number.display, href: waHref(settings, 'general', null, index) }));
  return (
    <PublicShell footer={false} header="desktop" scheme="explore-navy">
      <div className="min-h-[80svh] bg-ds-surface">
        <Suspense fallback={null}><ExploreApp heroImage={settings.pages?.exploreHeroImage} whatsapp={whatsapp} logoOnDarkUrl={settings.brand.logoOnDarkUrl} /></Suspense>
      </div>
    </PublicShell>
  );
}
