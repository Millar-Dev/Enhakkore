import { api } from '../api';
import { initI18n, resolveLanguage } from '../i18n';
import { getStore } from '../storage/store';

/**
 * The member's language, kept in three places that agree:
 * 1. on their account (the source of truth, shared with the website),
 * 2. on this phone, so the app opens in it straight away, even offline,
 * 3. in the running app (i18n).
 */
const LANGUAGE_KEY = 'enhakkore.language';
/** Set when a choice made offline still has to reach the account. */
const PENDING_KEY = 'enhakkore.language-pending';

export function savedLanguage(): string | null {
  return getStore().getString(LANGUAGE_KEY) ?? null;
}

function applyLocally(code: string) {
  const resolved = resolveLanguage(code);
  getStore().set(LANGUAGE_KEY, resolved);
  initI18n(resolved);
  return resolved;
}

/** Member picked a language in Me → Language. */
export async function setLanguage(code: string, signedIn: boolean) {
  const resolved = applyLocally(code);
  if (!signedIn) return;
  getStore().set(PENDING_KEY, resolved);
  try {
    await api.me.update({ locale: resolved });
    getStore().remove(PENDING_KEY);
  } catch {
    // Offline or the API is waking up: kept as pending and sent on the next session check.
  }
}

/**
 * After sign-in or a session check: a pending phone choice is sent to the
 * account; otherwise the account's language wins (e.g. changed on the website).
 */
export async function syncLanguage(accountLocale: string | null | undefined) {
  const pending = getStore().getString(PENDING_KEY);
  if (pending) {
    try {
      await api.me.update({ locale: pending });
      getStore().remove(PENDING_KEY);
    } catch {
      // Try again next time.
    }
    return;
  }
  applyLocally(accountLocale ?? 'en');
}

/** Sign-out: the next person on this phone starts in English. */
export function resetLanguage() {
  getStore().remove(PENDING_KEY);
  applyLocally('en');
}
