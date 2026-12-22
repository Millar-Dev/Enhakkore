import { Image } from 'react-native';

/** Copies of the website's own Arusha photos, inside the test app, so it needs no internet. */
const files = { waterfall: require('./photos/waterfall.webp'), centre: require('./photos/centre.webp'), mountain: require('./photos/mountain.webp') } as Record<string, number | { uri: string }>;

/** `missing` has no file on purpose: it shows the calm fallback. */
export function photo(name: 'waterfall' | 'centre' | 'mountain' | 'missing'): string {
  const file = files[name];
  if (!file) return 'file:///missing.webp';
  return typeof file === 'object' ? file.uri : (Image.resolveAssetSource(file)?.uri ?? '');
}
