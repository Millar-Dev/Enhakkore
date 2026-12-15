'use client';

import { useEffect } from 'react';
import { API_URL } from '@/lib/api';

/** Show / hide the typed password. */
// `night` is kept for existing callers; the toggle now uses the design tokens everywhere.
export function PasswordToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void; night?: boolean }) {
  return (
    <button type="button" onClick={onToggle} aria-pressed={shown} aria-label={shown ? 'Hide password' : 'Show password'} className="min-h-10 rounded-full px-3 text-[0.8125rem] font-semibold text-ds-primary-strong hover:bg-ds-primary-soft">
      {shown ? 'Hide' : 'Show'}
    </button>
  );
}

/**
 * Asks the browser to remember this email and password (Chrome, Edge and
 * Android show their "Save password?" prompt). Other browsers offer the same
 * from the named form fields. Nothing is stored by Enhakkore itself.
 */
export async function savePasswordInBrowser(id: string, password: string, name?: string) {
  try {
    const w = window as unknown as { PasswordCredential?: new (data: { id: string; password: string; name?: string }) => Credential };
    if (!w.PasswordCredential || !navigator.credentials?.store) return;
    await navigator.credentials.store(new w.PasswordCredential({ id, password, name }));
  } catch {
    /* the browser declined or does not support it: nothing else to do */
  }
}

let woken = false;
/**
 * Wakes the API as soon as a sign-in or sign-up page opens. On the free
 * hosting plan it sleeps when idle; this way it is starting up while the
 * person types, instead of after they press the button.
 */
export function useWakeApi() {
  useEffect(() => {
    if (woken) return;
    woken = true;
    void fetch(`${API_URL}/health`, { cache: 'no-store' }).catch(() => undefined);
  }, []);
}
