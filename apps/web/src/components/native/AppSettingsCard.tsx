'use client';

import { useEffect, useState } from 'react';
import { appLockOn, biometricAvailable, isNativeApp, nativePlatform, openAppSettings, setAppLock, unlockWithBiometrics } from '@/lib/native';

/** Settings that exist only in the iPhone/Android app. Hidden in a browser. */
export function AppSettingsCard() {
  const [native, setNative] = useState(false);
  const [bio, setBio] = useState<{ available: boolean; kind: string | null }>({ available: false, kind: null });
  const [lock, setLock] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!isNativeApp()) return;
    setNative(true);
    setLock(appLockOn());
    void biometricAvailable().then(setBio);
  }, []);

  if (!native) return null;

  const toggle = async () => {
    setNote(null);
    if (!lock) {
      // Confirm it works before turning it on, so nobody locks themselves out.
      const ok = await unlockWithBiometrics();
      if (!ok) { setNote(`${bio.kind ?? 'Biometric'} check did not pass, so the lock stays off.`); return; }
    }
    setAppLock(!lock);
    setLock(!lock);
  };

  return (
    <section className="rounded-2xl bg-ds-surface-raised p-5 shadow-[0_8px_24px_-16px_rgba(212,176,122,0.45)]" data-testid="app-settings">
      <h2 className="text-lg font-black italic text-ds-primary-strong">This phone</h2>
      {bio.available ? (
        <label className="mt-3 flex items-center justify-between gap-4">
          <span>
            <span className="block font-semibold">Lock with {bio.kind}</span>
            <span className="block text-sm text-ink-muted">Ask for {bio.kind} each time Enhakkore opens.</span>
          </span>
          <input type="checkbox" checked={lock} onChange={() => void toggle()} className="h-6 w-11 accent-[#a87d45]" />
        </label>
      ) : (
        <p className="mt-3 text-sm text-ink-muted">Face ID or fingerprint is not set up on this phone, so the app lock is not available.</p>
      )}
      {note && <p className="mt-2 text-sm font-semibold text-danger" role="alert">{note}</p>}
      <button type="button" onClick={() => void openAppSettings()} className="mt-4 h-11 rounded-full bg-ds-primary-soft px-5 text-sm font-bold text-ds-primary-strong">
        Location & notification permissions
      </button>
      <p className="mt-2 text-xs text-ink-muted">
        {nativePlatform() === 'ios' ? 'For Nearby with the app closed, set Location to “Always”.' : 'For Nearby with the app closed, set Location to “Allow all the time”.'}
      </p>
    </section>
  );
}
