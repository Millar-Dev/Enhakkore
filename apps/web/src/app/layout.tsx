import type { Metadata, Viewport } from 'next';
import { Instrument_Serif, Manrope, Rajdhani } from 'next/font/google';
import { getSite } from '@/lib/site';
import { SessionProvider } from '@/lib/session';
import { OnboardingGate } from '@/components/auth/OnboardingGate';
import { MessageBuzz } from '@/components/layout/MessageBuzz';
import { NearbyAgent } from '@/components/nearby/NearbyAgent';
import { NativeAgent } from '@/components/native/NativeAgent';
import { PushSync } from '@/components/site/PushSync';
import { ApiWarmup } from '@/components/site/ApiWarmup';
import { PageTransition } from '@/components/site/PageTransition';
import { BrandIntro } from '@/components/site/BrandIntro';
import { KeyboardSafe } from '@/components/site/KeyboardSafe';
import { NavTrail } from '@/components/site/NavTrail';
import { Suspense } from 'react';
import { API_URL } from '@/lib/api';
import { AskSheetHost } from '@/components/ui/AskSheet';
import './globals.css';

/** Champagne Night type: Manrope for the interface, Instrument Serif for titles. */
const manrope = Manrope({
  subsets: ['latin'],
  variable: '--font-manrope',
  display: 'swap',
  weight: ['400', '500', '600', '700', '800'],
});

const instrument = Instrument_Serif({
  subsets: ['latin'],
  variable: '--font-instrument',
  display: 'swap',
  weight: '400',
  style: ['normal', 'italic'],
});

/** The Gaming Hub's display face (headings and scoreboards only). */
const rajdhani = Rajdhani({
  subsets: ['latin'],
  variable: '--font-zone',
  display: 'swap',
  weight: ['600', '700'],
});

/** Title, description and icon come from the control centre (Settings → Brand and SEO). */
export async function generateMetadata(): Promise<Metadata> {
  const { settings } = await getSite();
  return {
    metadataBase: new URL(process.env.SITE_URL ?? 'https://enhakkore-one.vercel.app'),
    title: { default: settings.seo.title, template: `%s · ${settings.brand.shortName}` },
    description: settings.seo.description,
    keywords: settings.seo.keywords,
    openGraph: {
      title: settings.seo.title,
      description: settings.seo.description,
      type: 'website',
      siteName: settings.brand.name,
      images: [{ url: settings.homepage.hero.imageUrl }],
    },
    icons: { icon: [{ url: settings.brand.faviconUrl }, { url: '/brand/refined/enhakkore-icon-192.png', sizes: '192x192' }], apple: '/brand/refined/enhakkore-icon-180.png' },
  };
}

export const viewport: Viewport = {
  themeColor: '#111521',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  // Android: the page shrinks to the space above the keyboard instead of being covered by it.
  interactiveWidget: 'resizes-content',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${manrope.variable} ${instrument.variable} ${rajdhani.variable}`}>
      <body>
        {/* First, so it covers the page from the very first paint. */}
        <BrandIntro />
        {/* Keyboard users reach the content without walking the whole nav. */}
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-[var(--radius-field)] focus:bg-ink focus:px-5 focus:py-3 focus:text-sm focus:font-semibold focus:text-white"
        >
          Skip to content
        </a>
        {/* Open the connection to the API early: most pages talk to it straight away. */}
        <link rel="preconnect" href={new URL(API_URL).origin} crossOrigin="anonymous" />
        <link rel="dns-prefetch" href={new URL(API_URL).origin} />
        <ApiWarmup />
        <KeyboardSafe />
        <Suspense fallback={null}><NavTrail /></Suspense>
        <Suspense fallback={null}><PageTransition /></Suspense>
        <SessionProvider>
          <OnboardingGate />
          <MessageBuzz />
          <NearbyAgent />
          <NativeAgent />
          <PushSync />
          {children}
        </SessionProvider>
        <AskSheetHost />
      </body>
    </html>
  );
}
