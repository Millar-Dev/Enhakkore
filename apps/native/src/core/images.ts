import { PixelRatio } from 'react-native';

/**
 * Photos at the size they are shown.
 *
 * Uploads are stored up to 2000px wide; a card shows them at a few hundred
 * points. For photos served by our API (`/uploads/…`) the API returns a
 * smaller WebP copy when asked with `?w=`. Any other address (Cloudinary,
 * Wikimedia, the website's own files) is left exactly as it is.
 */
const WIDTHS = [160, 320, 480, 640, 960, 1280];
const OURS = /\/uploads\/[^?#]+\.(webp|jpe?g|png|avif)$/i;

/** The address for showing `uri` about `pixels` physical pixels wide. */
export function sizedUrl(uri: string, pixels: number): string {
  const width = WIDTHS.find((w) => w >= pixels) ?? WIDTHS[WIDTHS.length - 1];
  if (OURS.test(uri)) return `${uri}?w=${width}`;
  return uri;
}

/** As above, for a width in screen points on this phone. */
export function sized(uri: string, points: number): string;
export function sized(uri: string | null | undefined, points: number): string | null;
export function sized(uri: string | null | undefined, points: number): string | null {
  if (!uri) return null;
  return sizedUrl(uri, Math.ceil(points * PixelRatio.get()));
}
