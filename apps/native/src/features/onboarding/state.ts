import type { PublicUser } from '@enhakkore/shared';
import { getStore } from '@/core/storage/store';

/** Shared with the website: members pick at least this many interests. */
export const MIN_INTERESTS = 3;

const skippedKey = (userId: string) => `enhakkore.onboarding-skipped.${userId}`;

export function needsOnboarding(user: PublicUser | null): boolean {
  if (!user) return false;
  if ((user.interests?.length ?? 0) > 0) return false;
  return getStore().getString(skippedKey(user.id)) !== '1';
}

export function skipOnboarding(userId: string) {
  getStore().set(skippedKey(userId), '1');
}
