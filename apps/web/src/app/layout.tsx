import type { Metadata, Viewport } from 'next';
import { preload } from 'react-dom';
import { DEFAULT_THEME } from '@enhakkore/shared';
import { colourBootScript } from '@enhakkore/design-tokens/web-theme';
import { getSite } from '@/lib/site';
import { ThemeSync } from '@/components/site/ThemeSync';
import { SessionProvider } from '@/lib/session';
import { EmailConfirmSheetHost } from '@/components/auth/EmailConfirmSheet';
import { ReauthSheetHost } from '@/components/auth/ReauthSheet';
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
import { HeldPostSheetHost } from '@/components/moderation/HeldPostSheet';
import './fonts.css';
import './globals.css';
import './themes.css';

/**
 * Champagne Night type: Manrope for the interface, Instrument Serif for titles.
 * Served from this site (see fonts.css); these are the files the old Google
 * loader preloaded: Latin Manrope, and Latin Instrument Serif upright and italic.
 */
const PRELOADED_FONTS = [
  '/fonts/instrument-serif/instrument-serif-v5-italic-latin.woff2',
  '/fonts/instrument-serif/instrument-serif-v5-latin.woff2',
  '/fonts/manrope/manrope-v23-latin.woff2',
];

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
  // The default theme's pages. ThemeSync changes it with the person's theme.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0a0a0a' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  // Android: the page shrinks to the space above the keyboard instead of being covered by it.
  interactiveWidget: 'resizes-content',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  for (const href of PRELOADED_FONTS) preload(href, { as: 'font', type: 'font/woff2', crossOrigin: '' });
  const { themes } = await getSite();
  return (
    <html lang="en" data-palette={DEFAULT_THEME} suppressHydrationWarning>
      <head>
        {/* The person's own theme, before anything is painted. */}
        <script dangerouslySetInnerHTML={{ __html: colourBootScript(themes) }} />
      </head>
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
          <ThemeSync />
          <OnboardingGate />
          <MessageBuzz />
          <NearbyAgent />
          <NativeAgent />
          <PushSync />
          {children}
          <ReauthSheetHost />
          <EmailConfirmSheetHost />
        </SessionProvider>
        <AskSheetHost />
        <HeldPostSheetHost />
      </body>
    </html>
  );
}
