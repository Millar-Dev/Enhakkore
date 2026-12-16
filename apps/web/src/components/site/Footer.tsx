import Link from 'next/link';
import type { SiteSettings } from '@enhakkore/shared';
import { StayConnected } from '@/components/public/StayConnected';
import { waHref, waNumbers } from '@/lib/site';
import { WscLogo } from './BrandLogo';
import { SocialIcon } from './SocialIcon';

const COLUMNS = [
  {
    title: 'Explore',
    links: [
      { href: '/experiences', label: 'Experiences' },
      { href: '/travel', label: 'Travel & trips' },
      { href: '/experiences', label: 'Discover places' },
      { href: '/experiences?section=FOOD', label: 'Food & dining' },
      { href: '/destinations', label: 'Destinations' },
    ],
  },
  {
    title: 'Community',
    links: [
      { href: '/experiences/communities', label: 'Communities' },
      { href: '/experiences#upcoming', label: 'Events' },
      { href: '/experiences/c/sports', label: 'Sports' },
      { href: '/experiences/gaming', label: 'Gaming' },
      { href: '/experiences/host', label: 'Host & Organise' },
    ],
  },
  {
    title: 'Impact',
    links: [
      { href: '/impact', label: 'WSC — We Save Children' },
      { href: '/impact#projects', label: 'Our projects' },
      { href: '/impact#volunteer', label: 'Get involved' },
      { href: '/donate', label: 'Donate' },
    ],
  },
  {
    title: 'Support',
    links: [
      { href: '/contact', label: 'Contact us' },
      { href: '/faq', label: 'Help & FAQs' },
      { href: '/partner', label: 'Partner with us' },
      { href: '/about', label: 'About Enhakkore' },
      { href: '/legal', label: 'Privacy & terms' },
    ],
  },
];

const LINK = 'inline-flex min-h-10 items-center text-[0.875rem] text-ds-ink-muted transition-colors hover:text-ds-ink';

/**
 * The site footer: light, quiet and grouped by whitespace — the official
 * Enhakkore logo, four link groups, a sign-up for updates and the WhatsApp
 * numbers. On phones the link groups fold open so the footer stays short.
 * Link keys are the labels: two links may share a destination.
 */
export function Footer({ settings }: { settings: SiteSettings }) {
  const numbers = waNumbers(settings);
  return (
    <footer className="site-footer" data-testid="site-footer">
      <div className="mx-auto w-full max-w-7xl px-[var(--ds-gutter)] py-10 md:py-14">
        <div className="grid gap-8 lg:grid-cols-[1.1fr_2.6fr_1.3fr] lg:gap-10">
          <div className="flex flex-col items-center text-center lg:items-start lg:text-left">
            <Link href="/" aria-label="Enhakkore Travel & Impact — home" className="inline-block rounded-ds-sm" data-testid="footer-logo">
              {/* The official full logo (E with globe and aeroplane, ENHAKKORE, TRAVEL & IMPACT), as supplied. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/refined/enhakkore-footer.png" alt="" width={123} height={96} className="h-24 w-auto dark:hidden" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/refined/enhakkore-logo-on-dark.png" alt="" width={121} height={96} className="hidden h-24 w-auto dark:block" />
            </Link>
            <p className="mt-3 text-[0.8125rem] font-semibold text-ds-ink-muted">Explore · Connect · Create Impact</p>
            <ul className="mt-4 flex justify-center gap-1 lg:justify-start" aria-label="Social media">
              {settings.social.map((link) => (
                <li key={link.url}>
                  <a href={link.url} target="_blank" rel="noreferrer noopener" aria-label={link.handle || link.label} title={link.handle || link.label} className="inline-flex h-11 w-11 items-center justify-center rounded-full text-ds-ink-muted hover:bg-ds-surface-sunken hover:text-ds-ink">
                    <SocialIcon platform={link.platform} size={18} />
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Link groups: columns on larger screens, folding groups on phones. */}
          <div>
            <div className="hidden grid-cols-4 gap-6 sm:grid">
              {COLUMNS.map((column) => (
                <div key={column.title}>
                  <p className="text-[0.8125rem] font-bold text-ds-ink">{column.title}</p>
                  <ul className="mt-2">
                    {column.links.map((link) => (
                      <li key={link.label}>
                        <Link href={link.href} className={LINK}>{link.label}</Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className="divide-y divide-ds-line border-y border-ds-line sm:hidden">
              {COLUMNS.map((column) => (
                <details key={column.title} className="group">
                  <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-[0.9375rem] font-semibold text-ds-ink [&::-webkit-details-marker]:hidden">
                    {column.title}
                    <span className="text-ds-ink-muted transition-transform duration-[var(--ds-dur-base)] group-open:rotate-45" aria-hidden>+</span>
                  </summary>
                  <ul className="grid grid-cols-2 gap-x-4 pb-3">
                    {column.links.map((link) => (
                      <li key={link.label}>
                        <Link href={link.href} className={LINK}>{link.label}</Link>
                      </li>
                    ))}
                  </ul>
                </details>
              ))}
            </div>
          </div>

          <div>
            <p className="text-[0.8125rem] font-bold text-ds-ink">Stay connected</p>
            <p className="mt-1 text-[0.8125rem] text-ds-ink-muted">Get updates on trips, events and impact stories.</p>
            <StayConnected />
            <div className="mt-4 grid gap-1">
              {numbers.map((number, index) => (
                <a key={number.digits} href={waHref(settings, 'general', null, index)} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-10 w-fit max-w-full items-center gap-2 text-[0.875rem] font-semibold text-ds-ink hover:text-ds-primary-strong">
                  <span className="text-ds-success"><SocialIcon platform="whatsapp" size={17} /></span>
                  {number.display}
                  <span className="truncate text-xs font-normal text-ds-ink-muted">{number.label}</span>
                </a>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-10 flex flex-col gap-4 border-t border-ds-line pt-6 text-[0.8125rem] text-ds-ink-muted md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-3">
            <span className="shrink-0 rounded-ds-sm bg-ds-surface-raised p-1"><WscLogo src={settings.brand.wscLogoUrl} height={26} /></span>
            <p>WSC — We Save Children is part of Enhakkore Impact.</p>
          </div>
          <p>© {new Date().getFullYear()} {settings.brand.name}. Enquiries are confirmed by our team — they are not instant bookings.</p>
        </div>
      </div>
    </footer>
  );
}
