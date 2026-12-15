import Link from 'next/link';
import type { ReactNode } from 'react';
import { RotatingHeadline } from './RotatingHeadline';

/** The official Enhakkore emblem (E, globe and aeroplane): the supplied artwork, never redrawn. The on-dark version shows in the dark theme. */
function Mark({ size = 30 }: { size?: number }) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/partners/enhakkore-mark.webp" alt="" width={Math.round((size * 62) / 32)} height={size} style={{ height: size, width: 'auto' }} className="dark:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/refined/enhakkore-emblem-on-dark-96.png" alt="" width={Math.round((size * 162) / 114)} height={size} style={{ height: size, width: 'auto' }} className="hidden dark:block" />
    </>
  );
}

/**
 * The account shell for sign in, join, forgot and reset password: the light
 * design-system ground (dark in the dark theme), the official emblem, a
 * rotating headline, and the form on a raised card. Side by side on a
 * computer, stacked on a phone.
 *
 * `light` is kept for existing callers; every page now uses the same card.
 */
export function NightAuthShell({ children, light = false, lead = 'Sign in to your Enhakkore account, or create one in a minute.' }: { children: ReactNode; light?: boolean; lead?: string }) {
  return (
    <div className="relative isolate min-h-[100svh] overflow-hidden bg-ds-surface text-ds-ink">
      {/* Soft token-coloured light behind the page; decorative only. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <span className="absolute -left-[20vmax] -top-[25vmax] h-[60vmax] w-[60vmax] rounded-full opacity-70 blur-3xl" style={{ background: 'radial-gradient(closest-side, var(--ds-primary-soft), transparent)' }} />
        <span className="absolute -right-[25vmax] top-[10vmax] h-[55vmax] w-[55vmax] rounded-full opacity-60 blur-3xl" style={{ background: 'radial-gradient(closest-side, var(--ds-accent-sky-soft), transparent)' }} />
      </div>

      <div className="mx-auto flex min-h-[100svh] w-full max-w-6xl flex-col px-4 pb-8 pt-4 sm:px-8 lg:px-12">
        <header className="flex items-center justify-between gap-4">
          <Link href="/" className="inline-flex min-h-11 items-center gap-2.5 rounded-ds-sm" aria-label="Enhakkore home">
            <Mark />
            <span className="pl-[0.18em] font-display text-[0.95rem] tracking-[0.18em] text-ds-ink">ENHAKKORE</span>
          </Link>
          <Link href="/" className="inline-flex min-h-11 items-center rounded-full px-3 text-[0.8125rem] font-semibold text-ds-ink-muted transition-colors hover:bg-ds-surface-sunken hover:text-ds-ink">← Back to site</Link>
        </header>

        <div className="flex flex-1 flex-col gap-6 pt-6 lg:flex-row lg:items-center lg:justify-between lg:gap-16 lg:pt-0">
          <section className="animate-hero lg:max-w-xl">
            <p className="text-[0.75rem] font-bold tracking-[0.2em] text-ds-primary-strong">WELCOME TO ENHAKKORE</p>
            <div className="mt-3"><RotatingHeadline /></div>
            <p className="mt-3 max-w-md text-[0.9375rem] leading-relaxed text-ds-ink-muted lg:mt-4">{lead}</p>
          </section>
          <main id="main" className="animate-hero w-full [animation-delay:.15s] lg:max-w-[26rem]">
            <div className="rounded-[1.75rem] border border-ds-line bg-ds-surface-raised px-5 py-7 text-ds-ink shadow-ds-3 sm:px-8 sm:py-8">{children}</div>
          </main>
        </div>
      </div>
    </div>
  );
}
