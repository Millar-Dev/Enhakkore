import type { PublicUser } from '@enhakkore/shared';
import { parseTimeZone } from '@enhakkore/shared';
import { api } from '../api';
import { deviceTimeZone } from '../timeZone';

/**
 * The member's time zone setting.
 *   null  → Automatic: follow the phone (deviceTimeZone()).
 *   "Europe/London" → chosen in Me → Time zone; saved on the account, so the
 *   website and other phones use it too.
 */
export function effectiveTimeZone(saved: string | null | undefined): string {
  return parseTimeZone(saved) ?? deviceTimeZone();
}

/**
 * Optimistic save: the new value shows at once (setUser), the account is
 * updated in the background, and the old value comes back if that fails.
 * Resolves with the saved value; rejects with the API error after reverting.
 */
export async function saveTimeZone(
  zone: string | null,
  user: PublicUser,
  setUser: (user: PublicUser) => void,
  update: (patch: { timeZone: string | null }) => Promise<PublicUser> = (patch) => api.me.update(patch),
): Promise<string | null> {
  const next = zone === null ? null : parseTimeZone(zone);
  if (zone !== null && !next) throw new Error('invalid_time_zone');
  const before = user.timeZone ?? null;
  setUser({ ...user, timeZone: next });
  try {
    const saved = await update({ timeZone: next });
    setUser({ ...user, ...saved });
    return saved.timeZone ?? null;
  } catch (error) {
    setUser({ ...user, timeZone: before });
    throw error;
  }
}
