import { resolveIncoming } from '@/core/links';

/**
 * Every address iOS or Android hands the app (universal links, App Links,
 * the enhakkore:// scheme, notification taps) passes through here first.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    return resolveIncoming(path);
  } catch {
    return '/';
  }
}
