import type { ReactNode } from 'react';
import Link from 'next/link';
import { Footer } from '@/components/site/Footer';
import { Header } from '@/components/site/Header';
import { FloatingWhatsApp } from '@/components/site/FloatingWhatsApp';
import { NiaLauncher } from '@/components/nia/NiaLauncher';
import { getSite, waHref, waNumbers } from '@/lib/site';
import { brandOverride } from '@/lib/brandOverride';
import { MobileTabBar, MobileTabBarSpacer } from './MobileTabBar';

/**
 * Wrapper for every public page: announcement banner, header, footer and the
 * WhatsApp button. Contact numbers, navigation, logos and banners all come
 * from the control centre, read once per request.
 */
export async function PublicShell({
  children,
  footer = true,
  bottomBar,
  app = false,
  header = 'always',
  scheme,
}: {
  children: ReactNode;
  /** Kept for older pages; the header is always solid now. */
  transparentHeader?: boolean;
  footer?: boolean;
  /** "always": the bottom icon bar on every screen size (Explore), in the light style. */
  bottomBar?: 'always';
  /** App screens (Experiences, Chats): no site header, banner, footer or WhatsApp bubble — only the page's own app bar and the bottom icons. */
  app?: boolean;
  /** "desktop": the site header on computers only; the page brings its own compact bar for phones and tablets (Explore). */
  header?: 'always' | 'desktop';
  /** "explore-navy": Explore's own navy-and-gold scheme for this page (header, page and tab bar). */
  scheme?: 'explore-navy';
}) {
  const { settings, banners, nia } = await getSite();
  const numbers = waNumbers(settings);
  const top = banners.filter((banner) => banner.placement === 'SITE_TOP').slice(0, 1);
  // Admin brand colours: legacy tokens only, and only when they keep AA contrast (see brandOverride).
  const overrides = brandOverride(settings.brand.primaryColor, settings.brand.accentColor).css;

  return (
    <div className={scheme ? `${scheme} flex min-h-[100svh] w-full max-w-full flex-col overflow-x-clip bg-ds-surface` : 'flex min-h-[100svh] w-full max-w-full flex-col overflow-x-clip bg-cream'} data-theme={scheme ? 'dark' : undefined}>
      {overrides && <style>{`:root{${overrides}}`}</style>}
      {!app && top.map((banner) => (
        <div
          key={banner.id}
          className={
            banner.tone === 'GOLD'
              ? 'bg-clay-400 text-acacia-700'
              : banner.tone === 'CREAM'
                ? 'border-b border-line bg-[color:var(--color-cream-deep)] text-acacia-700'
                : 'bg-acacia-600 text-white'
          }
        >
          <div className="shell flex flex-wrap items-center justify-center gap-x-3 gap-y-1 py-2 text-center text-[0.8125rem] font-medium">
            <span>{banner.message}</span>
            {banner.linkUrl && (
              <Link href={banner.linkUrl} className="font-bold underline underline-offset-4">
                {banner.linkLabel || 'Find out more'}
              </Link>
            )}
          </div>
        </div>
      ))}
      {!app && <Header
        logoUrl={settings.brand.logoUrl}
        logoOnDarkUrl={settings.brand.logoOnDarkUrl}
        brandName={settings.brand.name}
        nav={settings.navigation.primary}
        hostHref="/activities/host"
        whatsapp={numbers.map((number, index) => ({ label: number.label, display: number.display, href: waHref(settings, 'general', null, index) }))}
        hideBelowLg={header === 'desktop'}
      />}
      <main id="main" className="flex-1">
        {children}
      </main>
      {footer && !app && <Footer settings={settings} />}

      {nia?.enabled !== false && <NiaLauncher />}
      {numbers.length > 0 && !app && (
        <FloatingWhatsApp href={waHref(settings, 'general')} label={`Chat with Enhakkore on WhatsApp (${numbers[0]!.display})`} />
      )}
      <MobileTabBarSpacer everywhere={bottomBar === 'always' || app} />
      <MobileTabBar everywhere={bottomBar === 'always' || app} />
    </div>
  );
}
