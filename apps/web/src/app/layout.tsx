import type { Metadata, Viewport } from 'next';
import { fontVariables } from './fonts';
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
import { ThemeScript } from '@/components/site/ThemeScript';
import { KeyboardSafe } from '@/components/site/KeyboardSafe';
import { NavTrail } from '@/components/site/NavTrail';
import { Suspense } from 'react';
import { API_URL } from '@/lib/api';
import { AskSheetHost } from '@/components/ui/AskSheet';
import './globals.css';

/** Website type: see ./fonts.ts. */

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
  themeColor: '#0b1424',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  // Android: the page shrinks to the space above the keyboard instead of being covered by it.
  interactiveWidget: 'resizes-content',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={fontVariables}>
      <body>
        {/* First, so the theme and the intro are set from the very first paint. */}
        <ThemeScript />
        <BrandIntro />
        {/* Keyboard users reach the content without walking the whole nav. */}
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-[var(--radius-field)] focus:bg-ds-ground focus:px-5 focus:py-3 focus:text-sm focus:font-semibold focus:text-white"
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
