import { layout } from '@enhakkore/design-tokens';
import { PixelRatio } from 'react-native';
import { WEBSITE_URL } from '@/core/config/env';

/**
 * Photos at the size they are shown.
 *
 * Uploads are stored up to 2000px wide; a card shows them at a few hundred
 * points. For photos served by our API (`/uploads/…`) the API returns a
 * smaller WebP copy when asked with `?w=`. Any other address (Cloudinary,
 * Wikimedia, the website's own files) is left as it is, once a website path
 * ("/packages/…") has been made a full address by resolveImage.
 */
const WIDTHS = [160, 320, 480, 640, 960, 1280];
const OURS = /\/uploads\/[^?#]+\.(webp|jpe?g|png|avif)$/i;

/**
 * A stored image value as a full address. Trips, settings and the media
 * library may hold a website path ("/packages/arusha/…", "/impact/…"): a file
 * in the website's public folder, so it is fetched from the website, never the
 * API. Full addresses (https:, file:, content:, data:) are returned unchanged.
 */
export function resolveImage(uri: string | null | undefined): string | null {
  const value = uri?.trim();
  if (!value) return null;
  if (value.startsWith('//')) return `https:${value}`;
  if (value.startsWith('/')) return `${WEBSITE_URL}${value}`;
  return value;
}

/** The address for showing `uri` about `pixels` physical pixels wide. */
export function sizedUrl(uri: string, pixels: number): string {
  const width = WIDTHS.find((w) => w >= pixels) ?? WIDTHS[WIDTHS.length - 1];
  const full = resolveImage(uri) ?? uri;
  if (OURS.test(full)) return `${full}?w=${width}`;
  return full;
}

/** As above, for a width in screen points on this phone. */
export function sized(uri: string, points: number): string;
export function sized(uri: string | null | undefined, points: number): string | null;
export function sized(uri: string | null | undefined, points: number): string | null {
  if (!uri) return null;
  return sizedUrl(uri, Math.ceil(points * PixelRatio.get()));
}

/**
 * A stored image value as a full address the phone can load.
 *
 * Paths on the website ("/packages/arusha/…", "/impact/…", "/media/…": seed data
 * and site settings) are files in the website's public folder, so they resolve
 * against the website, as Impact's `absolute()` does. "//host/…" gets https.
 * Full addresses (https:, file:, data:, content:) come back unchanged, and an
 * empty value gives null. Use it before `sized()`: `sized(absoluteUrl(uri), width)`.
 */
export function absoluteUrl(uri: string | null | undefined): string | null {
  const value = uri?.trim();
  if (!value) return null;
  if (value.startsWith('//')) return `https:${value}`;
  if (value.startsWith('/')) return `${WEBSITE_URL}${value}`;
  return value;
}

/** The shared photo shapes (layout.ratio): hero 16:9, poster 4:5, square 1:1, card 3:2. */
export type ImageRatioName = keyof typeof layout.ratio;

/** A named shape, or any width ÷ height. */
export type ImageRatio = ImageRatioName | number;

/** Width ÷ height for a shape. A number that cannot be one (0, negative, NaN) gives the card shape. */
export function ratioOf(ratio: ImageRatio): number {
  if (typeof ratio === 'number') return Number.isFinite(ratio) && ratio > 0 ? ratio : layout.ratio.card;
  return layout.ratio[ratio] ?? layout.ratio.card;
}

/** The height, in points, of a photo `width` points wide in this shape. */
export function heightFor(width: number, ratio: ImageRatio): number {
  return Math.round(width / ratioOf(ratio));
}
