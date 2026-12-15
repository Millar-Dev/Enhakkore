import type { ImageLoader } from 'next/image';
import { API_URL } from '@/lib/api';

/** Image helpers shared by server and client components (no 'use client'). */

/* ------------------------------------------------------------------------
   Where an image may be resized
   ------------------------------------------------------------------------ */

const OPTIMISED_HOSTS = ['res.cloudinary.com', 'images.unsplash.com', 'localhost', '127.0.0.1'];
const API_WIDTHS = [160, 320, 480, 640, 960, 1280, 1920];

const API_ORIGIN = (() => {
  try {
    return new URL(API_URL).origin;
  } catch {
    return '';
  }
})();

/** Asks our API for a copy close to the width the browser needs, not the 2000px original. */
const apiUploadLoader: ImageLoader = ({ src, width }) => `${src}?w=${API_WIDTHS.find((w) => w >= width) ?? API_WIDTHS[API_WIDTHS.length - 1]}`;

function isApiUpload(src: string): boolean {
  if (!API_ORIGIN || !src.startsWith(`${API_ORIGIN}/uploads/`)) return false;
  return /\.(webp|jpe?g|png|avif)$/i.test(src);
}

/**
 * How next/image should treat a source: our API's uploads get the API's own
 * resizer, our site and the allowed hosts go through the optimiser, anything
 * else (a link pasted in the control centre, Wikimedia, Google) is shown as-is
 * rather than failing in the optimiser.
 */
export function imageStrategy(src: string, unoptimized?: boolean): { loader?: ImageLoader; unoptimized: boolean } {
  if (unoptimized !== undefined) return { unoptimized };
  if (isApiUpload(src)) return { loader: apiUploadLoader, unoptimized: false };
  if (!/^https?:\/\//.test(src)) return { unoptimized: false };
  try {
    const u = new URL(src);
    const ok = OPTIMISED_HOSTS.includes(u.hostname) && (!['localhost', '127.0.0.1'].includes(u.hostname) || u.port === '4000');
    return { unoptimized: !ok };
  } catch {
    return { unoptimized: true };
  }
}

/* ------------------------------------------------------------------------
   Fallback
   ------------------------------------------------------------------------ */

export type ImageCategory = 'food' | 'stay' | 'venue' | 'attraction' | 'event' | 'community' | 'travel' | 'impact' | 'person' | 'default';

/** Maps the codebase's section keys and category names to a placeholder style. */
export function categoryFor(value?: string | null): ImageCategory {
  const v = (value ?? '').toUpperCase();
  if (!v) return 'default';
  if (/FOOD|RESTAURANT|CAF|CUISINE|DINING|BAR/.test(v)) return 'food';
  if (/STAY|HOTEL|LODGE|RESORT|APARTMENT|VILLA|GUEST|HOSTEL/.test(v)) return 'stay';
  if (/VENUE|HALL|ROOFTOP|SPACE/.test(v)) return 'venue';
  if (/ATTRACTION|PARK|BEACH|MUSEUM|VIEW|NATURE|HERITAGE/.test(v)) return 'attraction';
  if (/EVENT|CONCERT|FESTIVAL|VOTING/.test(v)) return 'event';
  if (/COMMUNIT|GROUP|CLUB|ACTIVIT/.test(v)) return 'community';
  if (/TRIP|TRAVEL|TOUR|SAFARI|DESTINATION/.test(v)) return 'travel';
  if (/IMPACT|PROJECT|DONAT|WSC/.test(v)) return 'impact';
  return 'default';
}

