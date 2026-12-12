import Image, { type ImageProps } from 'next/image';
import { ApiImage } from './ApiImage';
import { API_URL } from '@/lib/api';

const OPTIMISED_HOSTS = ['res.cloudinary.com', 'images.unsplash.com', 'localhost', '127.0.0.1'];

const API_ORIGIN = (() => {
  try {
    return new URL(API_URL).origin;
  } catch {
    return '';
  }
})();

/** True for a photo uploaded to and served by our API (it offers smaller copies). */
function isApiUpload(src: string): boolean {
  if (!API_ORIGIN || !src.startsWith(`${API_ORIGIN}/uploads/`)) return false;
  return /\.(webp|jpe?g|png|avif)$/i.test(src);
}

/**
 * next/image, but safe for any link the owner pastes in the control centre:
 * images from our own site and image service are resized and converted; any
 * other address is shown as-is rather than breaking the page.
 */
export function SmartImage(props: ImageProps) {
  const src = typeof props.src === 'string' ? props.src : '';
  // eslint-disable-next-line jsx-a11y/alt-text
  if (!props.unoptimized && !props.loader && isApiUpload(src)) return <ApiImage {...props} />;
  let optimise = true;
  if (/^https?:\/\//.test(src)) {
    try {
      const u = new URL(src);
      // Local development: only the API's own port (4000) is allowed by the image optimiser.
      optimise = OPTIMISED_HOSTS.includes(u.hostname) && (!['localhost', '127.0.0.1'].includes(u.hostname) || u.port === '4000');
    } catch {
      optimise = false;
    }
  }
  // eslint-disable-next-line jsx-a11y/alt-text
  return <Image {...props} unoptimized={props.unoptimized ?? !optimise} />;
}
