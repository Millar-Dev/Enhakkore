import { PixelRatio } from 'react-native';

/**
 * Photos at the size they are shown.
 *
 * Uploads are stored up to 2000px wide; a card shows them at a few hundred
 * points. For photos served by our API (`/uploads/…`) the API returns a
 * smaller WebP copy when asked with `?w=`; Cloudinary photos get the same
 * through its own resize step. Any other address is left as it is.
 */
const WIDTHS = [160, 320, 480, 640, 960, 1280];
const OURS = /\/uploads\/[^?#]+\.(webp|jpe?g|png|avif)$/i;
const CLOUDINARY = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(?!w_|c_|f_|q_)/;

/** The address for showing `uri` about `pixels` physical pixels wide. */
export function sizedUrl(uri: string, pixels: number): string {
  const width = WIDTHS.find((w) => w >= pixels) ?? WIDTHS[WIDTHS.length - 1];
  if (OURS.test(uri)) return `${uri}?w=${width}`;
  if (CLOUDINARY.test(uri)) return uri.replace(CLOUDINARY, `$1w_${width},c_limit,f_auto,q_auto/`);
  return uri;
}

/** As above, for a width in screen points on this phone. */
export function sized(uri: string, points: number): string;
export function sized(uri: string | null | undefined, points: number): string | null;
export function sized(uri: string | null | undefined, points: number): string | null {
  if (!uri) return null;
  return sizedUrl(uri, Math.ceil(points * PixelRatio.get()));
}
