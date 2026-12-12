import type { OfflineBundle, QueuedScan, ScanResult, ScannableListing } from '@enhakkore/api-client';
import { getStore } from '@/core/storage/store';

/**
 * The check-in scanner's rules, the same as the website's /account/scanner:
 * online, every scan is checked by the server; offline, a signed 12-hour list
 * (hashed tokens and short names only) gives a provisional answer, and the
 * valid check-ins wait on the phone until they are synced.
 */

export const QR_PREFIX = 'ENH1.';
/** The same QR seen again within this time is the camera still pointing at it, not a second scan. */
export const REPEAT_MS = 4000;

export type ResultTone = 'success' | 'warning' | 'danger';

export function toneForResult(result: string): ResultTone {
  if (result === 'VALID') return 'success';
  if (result === 'ALREADY_CHECKED_IN' || result === 'REVIEW') return 'warning';
  return 'danger';
}

export function isRepeat(last: { code: string; at: number } | null, code: string, now: number): boolean {
  return !!last && last.code === code && now - last.at < REPEAT_MS;
}

export function bundleUsable(bundle: OfflineBundle | null, now = Date.now()): bundle is OfflineBundle {
  return !!bundle && new Date(bundle.expiresAt).getTime() > now;
}

/** Standard base64 to the URL-safe form the server uses for its hashes. */
export const toBase64Url = (b64: string) => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export type OfflineEntry = OfflineBundle['entries'][number];

/**
 * A provisional answer from the offline list. A QR is matched by its salted
 * hash; a typed reference by the reference (and then needs the person's
 * identity confirmed, as online). A pass already checked in on this phone
 * reads as already checked in.
 */
export async function offlineCheck(
  raw: string,
  bundle: OfflineBundle,
  queue: QueuedScan[],
  hash: (token: string, salt: string) => Promise<string>,
): Promise<{ result: ScanResult; entry: OfflineEntry | null }> {
  const value = raw.trim();
  const isQr = value.startsWith(QR_PREFIX);
  let entry: OfflineEntry | undefined;
  if (isQr) {
    const h = await hash(value.slice(QR_PREFIX.length), bundle.salt);
    entry = bundle.entries.find((item) => item.h === h);
  } else {
    entry = bundle.entries.find((item) => item.ref === value.toUpperCase());
  }
  if (!entry) return { result: 'NOT_FOUND', entry: null };
  const queued = queue.some((item) => item.code === value || (!isQr && item.code.toUpperCase() === entry!.ref));
  let result: ScanResult;
  if (entry.status === 'CANCELLED') result = 'CANCELLED';
  else if (entry.status === 'EXPIRED') result = 'EXPIRED';
  else if (entry.status === 'CHECKED_IN' || queued) result = 'ALREADY_CHECKED_IN';
  else result = isQr ? 'VALID' : 'REVIEW';
  return { result, entry };
}

/* ------------------------- kept on this phone (MMKV) ------------------------ */

const key = (listing: Pick<ScannableListing, 'type' | 'id'>) => `enh.scan.${listing.type}.${listing.id}`;

function read<T>(name: string): T | null {
  try {
    const raw = getStore().getString(name);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(name: string, value: unknown) {
  try {
    if (value === null) getStore().remove(name);
    else getStore().set(name, JSON.stringify(value));
  } catch {
    // Not kept this time; the scan still shows.
  }
}

export const savedBundle = (listing: Pick<ScannableListing, 'type' | 'id'>) => read<OfflineBundle>(`${key(listing)}.bundle`);
export const saveBundle = (listing: Pick<ScannableListing, 'type' | 'id'>, bundle: OfflineBundle | null) => write(`${key(listing)}.bundle`, bundle);
export const savedQueue = (listing: Pick<ScannableListing, 'type' | 'id'>) => read<QueuedScan[]>(`${key(listing)}.queue`) ?? [];
export const saveQueue = (listing: Pick<ScannableListing, 'type' | 'id'>, queue: QueuedScan[]) => write(`${key(listing)}.queue`, queue);
