'use client';

import { useRef, useState } from 'react';
import { BackLink } from '@/components/ui/BackLink';
import { WishHeart } from '@/components/explore/BnbClient';
import { DemoMark, DsIcon, SmartImage, toast, Toaster, type ImageCategory } from '@/components/ds';

/**
 * The place's photos, large: swipe on phones, arrows and a thumbnail strip
 * on wider screens. Back, Share and Save sit over the photo. Photos that fail
 * to load fall back to the category's placeholder, never a broken box.
 */
export function PlaceGallery({ photos, title, placeId, backHref = '/experiences', category = 'default', isDemo = false }: { photos: string[]; title: string; placeId: string; backHref?: string; category?: ImageCategory; isDemo?: boolean }) {
  const [index, setIndex] = useState(0);
  const strip = useRef<HTMLDivElement>(null);
  const go = (to: number) => {
    const el = strip.current;
    if (!el) return;
    const next = Math.max(0, Math.min(photos.length - 1, to));
    el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' });
  };
  const share = async () => {
    const url = window.location.href;
    if (navigator.share) { await navigator.share({ title, url }).catch(() => undefined); return; }
    try { await navigator.clipboard.writeText(url); toast('Link copied', 'success'); } catch { toast('Could not copy the link', 'danger'); }
  };
  const disc = 'inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';
  return (
    <div data-testid="place-gallery">
      <div className="relative overflow-hidden bg-ds-surface-sunken md:rounded-ds-lg">
        <div ref={strip} onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}
          className="no-scrollbar flex h-[44svh] min-h-[16rem] snap-x snap-mandatory overflow-x-auto md:h-[58vh] md:max-h-[36rem]" aria-label={`${title} photos`} role="region" tabIndex={0}>
          {(photos.length ? photos : ['']).map((src, i) => (
            <div key={src + i} className="relative h-full w-full shrink-0 snap-center">
              <SmartImage src={src || null} alt={i === 0 ? title : ''} category={category} priority={i === 0} sizes="(max-width: 1024px) 100vw, 1024px" />
            </div>
          ))}
        </div>
        <span className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/35 to-transparent" aria-hidden />
        <BackLink fallback={backHref} className={`absolute left-3 top-3 ${disc}`}><DsIcon.back size={20} /><span className="sr-only">Back</span></BackLink>
        <div className="absolute right-3 top-3 flex gap-2">
          <button type="button" aria-label="Share" onClick={() => void share()} className={disc}>
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 3v12M7 8l5-5 5 5" /><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" /></svg>
          </button>
          <WishHeart itemId={placeId} size={20} className="bg-black/45 backdrop-blur-md hover:bg-black/60" />
        </div>
        {isDemo && <span className="absolute bottom-3 left-3"><DemoMark /></span>}
        {photos.length > 1 && (
          <>
            <span className="absolute bottom-3 right-3 rounded-full bg-black/55 px-2.5 py-1 text-[0.75rem] font-semibold text-white backdrop-blur-md" aria-live="polite">{index + 1} / {photos.length}</span>
            <button type="button" aria-label="Previous photo" onClick={() => go(index - 1)} disabled={index === 0} className={`absolute left-3 top-1/2 hidden -translate-y-1/2 disabled:opacity-0 md:inline-flex ${disc}`}><DsIcon.back size={20} /></button>
            <button type="button" aria-label="Next photo" onClick={() => go(index + 1)} disabled={index === photos.length - 1} className={`absolute right-3 top-1/2 hidden -translate-y-1/2 disabled:opacity-0 md:inline-flex ${disc}`}><DsIcon.chevronRight size={22} /></button>
          </>
        )}
      </div>
      {photos.length > 1 && (
        <ul className="no-scrollbar mt-2 hidden gap-2 overflow-x-auto md:flex" aria-label="Choose a photo">
          {photos.slice(0, 12).map((src, i) => (
            <li key={src + i}>
              <button type="button" onClick={() => go(i)} aria-label={`Photo ${i + 1}`} aria-current={i === index ? 'true' : undefined}
                className={`relative block h-14 w-20 overflow-hidden rounded-ds-sm ring-offset-2 ring-offset-ds-surface ${i === index ? 'ring-2 ring-ds-primary' : 'opacity-75 hover:opacity-100'}`}>
                <SmartImage src={src} alt="" category={category} sizes="80px" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Toaster />
    </div>
  );
}
