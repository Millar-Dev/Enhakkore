import Link from 'next/link';
import type { ReactNode } from 'react';
import { RotatingHeadline } from './RotatingHeadline';

/** Small fixed pseudo-random stars, the same on every render (so server and browser agree). */
const STARS = (() => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: 22 }, () => ({ left: rnd() * 100, top: rnd() * 60, size: 1.2 + rnd() * 2, delay: -rnd() * 3, dur: 2.2 + rnd() * 2.6 }));
})();

function Mark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <defs>
        <linearGradient id="night-mark" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f6ecd6" />
          <stop offset="1" stopColor="#b38a52" />
        </linearGradient>
      </defs>
      <path d="M44 13.5A22 22 0 1 0 44 50.5" fill="none" stroke="url(#night-mark)" strokeWidth="3.2" strokeLinecap="round" />
      <g fill="url(#night-mark)">
        <rect x="20" y="19" width="22" height="4.4" rx="2.2" />
        <rect x="20" y="29.8" width="34" height="4.4" rx="2.2" />
        <rect x="20" y="40.6" width="22" height="4.4" rx="2.2" />
        <circle cx="56.5" cy="32" r="2.6" />
      </g>
    </svg>
  );
}

/**
 * The night sign-in: an animated sky (drifting champagne and indigo light,
 * stars, the logo's orbit turning), a rotating headline, and the form on a
 * glass card. Side by side on a computer, stacked on a phone.
 */
export function NightAuthShell({ children, light = false, lead = 'Sign in to your Enhakkore account, or create one in a minute.' }: { children: ReactNode; light?: boolean; lead?: string }) {
  return (
    <div className="th-dark relative isolate min-h-[100svh] overflow-hidden text-[#f4efe6]">
      <div className="enh-sky" aria-hidden>
        <span className="glow g1" />
        <span className="glow g2" />
        <span className="glow g3" />
        {STARS.map((s, i) => (
          <span key={i} className="star" style={{ left: `${s.left}%`, top: `${s.top}%`, width: s.size, height: s.size, animationDelay: `${s.delay}s`, animationDuration: `${s.dur}s` }} />
        ))}
        <svg className="orbit" viewBox="0 0 64 64">
          <defs>
            <linearGradient id="night-orbit" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#ecd9ae" stopOpacity="0.32" />
              <stop offset="1" stopColor="#b38a52" stopOpacity="0.04" />
            </linearGradient>
          </defs>
          <path d="M44 13.5A22 22 0 1 0 44 50.5" fill="none" stroke="url(#night-orbit)" strokeWidth="0.3" strokeLinecap="round" />
          <circle cx="44" cy="13.5" r="0.8" fill="#ecd9ae" />
          <circle cx="44" cy="13.5" r="2" fill="#ecd9ae" fillOpacity="0.16" />
        </svg>
        <span className="fade" />
      </div>

      <div className="mx-auto flex min-h-[100svh] w-full max-w-6xl flex-col px-5 pb-8 pt-5 sm:px-8 lg:px-12">
        <header className="flex items-center justify-between gap-4">
          <Link href="/" className="inline-flex min-h-10 items-center gap-2.5" aria-label="Enhakkore home">
            <Mark />
            <span className="pl-[0.18em] font-display text-[0.95rem] tracking-[0.18em] text-[#f4efe6]">ENHAKKORE</span>
          </Link>
          <Link href="/" className="inline-flex min-h-10 items-center text-[0.8125rem] font-medium text-white/60 hover:text-white">← Back to site</Link>
        </header>

        <div className="flex flex-1 flex-col gap-8 pt-10 lg:flex-row lg:items-center lg:justify-between lg:gap-16 lg:pt-0">
          <section className="animate-hero lg:max-w-xl">
            <p className="text-[0.75rem] font-bold tracking-[0.2em] text-[#e3c891]">WELCOME TO ENHAKKORE</p>
            <div className="mt-3"><RotatingHeadline /></div>
            <p className="mt-4 max-w-md text-[0.9375rem] leading-relaxed text-[color:var(--t-muted,#97a0b3)]">{lead}</p>
          </section>
          <main id="main" className="animate-hero w-full [animation-delay:.15s] lg:max-w-[26rem]">
            <div className={light ? 'rounded-[1.75rem] border border-[#e9e4da] bg-[#fbf9f5] px-5 py-7 text-[#0b0e16] shadow-[0_30px_80px_rgba(0,0,0,.45)] sm:px-8 sm:py-8' : 'rounded-[1.75rem] border border-white/[0.07] bg-[rgba(17,21,33,0.72)] px-5 py-7 shadow-[0_30px_80px_rgba(0,0,0,.45)] backdrop-blur-xl sm:px-8 sm:py-8'}>{children}</div>
          </main>
        </div>
      </div>
    </div>
  );
}
