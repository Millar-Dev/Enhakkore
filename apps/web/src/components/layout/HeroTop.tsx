'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Image from 'next/image';
import { AppBar } from './AppBar';

/** Photos the image service may resize: our own files and the hosts allowed in next.config. */
function optimisable(src: string): boolean {
  if (src.startsWith('/')) return true;
  try { return ['images.unsplash.com', 'res.cloudinary.com'].includes(new URL(src).hostname); } catch { return false; }
}

export interface HeroSlide {
  src: string;
  alt: string;
  /** Where the photo is anchored when cropped (CSS object-position). */
  focus?: string;
  /** Shown on the photo when its licence asks for attribution. */
  credit?: string | null;
  creditHref?: string | null;
  /** Draw the photo wider than the screen, anchored left, so its subject sits on the right beside the headline. */
  shiftRight?: boolean;
}

/** The built-in photos for each page, used until the team picks another one in the admin. */
const OLD_DEFAULTS = { explore: '/packages/arusha/arusha-city.webp', experiences: '/packages/arusha/chemka-2.webp' } as const;
const OURS = {
  explore: { src: '/media/pages/explore-hero.webp', alt: 'A member looking out over the savanna from a lodge', focus: '50% 40%' },
  experiences: { src: '/media/pages/experiences-hero.webp', alt: 'A woven lamp glowing at dusk in a lodge overlooking the bush', focus: '50% 34%', shiftRight: true },
} as const;

/** The page photo: the admin's choice from Page pictures, else the Enhakkore photo. */
export function pagePhoto(page: 'explore' | 'experiences', setting?: string | null): HeroSlide {
  const ours = OURS[page];
  if (setting && setting !== OLD_DEFAULTS[page] && setting !== ours.src) return { src: setting, alt: '', focus: '50% 50%' };
  return { ...ours };
}

/**
 * The photo top of Explore and Experiences: a full-width picture (several
 * fade in turn, with dots), the app bar drawn over it, a large headline and a
 * tagline. The bottom edge glows pink into the page so the search bar below
 * can overlap it.
 */
export function HeroTop({ title, brand = false, slides, lead, place, tagline, children, testId }: { title: string; brand?: boolean; slides: HeroSlide[]; lead: string; place: string; tagline: string; children?: ReactNode; testId?: string }) {
  const [index, setIndex] = useState(0);
  const count = slides.length;
  const key = slides.map((s) => s.src).join('|');
  useEffect(() => setIndex(0), [key]);
  useEffect(() => {
    if (count < 2) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % count), 6000);
    return () => clearInterval(timer);
  }, [count, key]);
  const current = slides[Math.min(index, count - 1)];

  return (
    <section className="relative isolate h-[min(66svh,33rem)] min-h-[25rem] w-full overflow-hidden bg-[#1a0f12] md:h-[30rem]" data-testid={testId}>
      {slides.map((slide, i) => (
        <span key={slide.src} aria-hidden={i !== index} className={`absolute inset-y-0 left-0 transition-opacity duration-1000 ${slide.shiftRight ? 'w-[140%] md:w-full' : 'w-full'} ${i === index ? 'opacity-100' : 'opacity-0'}`}>
          {/* Resized for the screen and served as AVIF/WebP; the first photo loads before anything else. */}
          <Image
            src={slide.src}
            alt={i === index ? slide.alt : ''}
            fill
            priority={i === 0}
            sizes={slide.shiftRight ? '(min-width: 768px) 100vw, 140vw' : '100vw'}
            quality={70}
            unoptimized={!optimisable(slide.src)}
            className="object-cover"
            style={{ objectPosition: slide.focus ?? '50% 50%' }}
          />
        </span>
      ))}
      {/* Shade for the header and the headline, then a pink glow fading into the page. */}
      <span className="absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-transparent" aria-hidden />
      <span className="absolute inset-0 bg-gradient-to-r from-black/65 via-black/25 to-transparent" aria-hidden />
      <span className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-white via-[#ff2d78]/25 to-transparent" aria-hidden />
      <span className="absolute -bottom-10 -left-10 h-28 w-44 rounded-full bg-[#ff2d78]/45 blur-3xl" aria-hidden />
      <span className="absolute -bottom-10 -right-10 h-28 w-44 rounded-full bg-[#ff2d78]/45 blur-3xl" aria-hidden />

      <AppBar hero brand={brand} title={title} />

      <div className="absolute inset-x-0 bottom-16 mx-auto max-w-5xl px-5">
        <h2 className="max-w-[18ch] text-[2.45rem] font-black italic leading-[1.02] tracking-tight text-white drop-shadow-[0_3px_10px_rgba(0,0,0,0.45)] sm:text-[3rem]" data-testid="hero-headline">
          {lead}
          <span className="block bg-gradient-to-r from-[#ffb03a] via-[#ff7a3d] to-[#ff2d78] bg-clip-text pr-2 text-transparent">in {place}</span>
        </h2>
        <p className="mt-3 text-[1.05rem] font-medium text-white/95 drop-shadow">{tagline}</p>
        {children ? <div className="mt-3">{children}</div> : null}
      </div>

      {count > 1 && (
        <div className="absolute inset-x-0 bottom-9 flex justify-center gap-2" role="tablist" aria-label="Photos">
          {slides.map((slide, i) => (
            <button key={slide.src} type="button" role="tab" aria-selected={i === index} aria-label={`Photo ${i + 1} of ${count}`} onClick={() => setIndex(i)} className={`h-2.5 rounded-full transition-all ${i === index ? 'w-7 bg-[#ff2d78]' : 'w-2.5 bg-white/85'}`} />
          ))}
        </div>
      )}
      {current?.credit ? (
        current.creditHref
          ? <a href={current.creditHref} target="_blank" rel="noopener noreferrer" className="absolute right-3 top-[calc(env(safe-area-inset-top)+3.9rem)] max-w-[60%] truncate rounded-full bg-black/40 px-2 py-0.5 text-[0.6rem] font-semibold text-white/90" data-testid="hero-credit">{current.credit}</a>
          : <span className="absolute right-3 top-[calc(env(safe-area-inset-top)+3.9rem)] max-w-[60%] truncate rounded-full bg-black/40 px-2 py-0.5 text-[0.6rem] font-semibold text-white/90" data-testid="hero-credit">{current.credit}</span>
      ) : null}
    </section>
  );
}
