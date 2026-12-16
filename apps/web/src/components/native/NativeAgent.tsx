'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useSession } from '@/lib/session';
import { appLockOn, isNativeApp, registerNativePush, shareLink, unlockWithBiometrics } from '@/lib/native';

/**
 * Only does anything inside the Enhakkore iPhone/Android app:
 * - registers the phone for notifications after sign-in, and opens the right
 *   page when a notification is tapped;
 * - the Android back button goes back a page;
 * - if the member turned on Face ID / fingerprint lock, asks for it when the
 *   app opens or comes back from the background.
 * In a browser it renders nothing and sets nothing up.
 */
export function NativeAgent() {
  const { status } = useSession();
  const router = useRouter();
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    if (!isNativeApp() || status !== 'authenticated') return;
    void registerNativePush((link) => router.push(link)).catch(() => undefined);
  }, [status, router]);

  useEffect(() => {
    if (!isNativeApp()) return;
    // Every existing "Share" button uses the browser's share; in the app it opens the phone's share sheet
    // (Android's in-app browser view has no share of its own).
    try {
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async (data: ShareData) => {
          const r = await shareLink({ title: data.title ?? 'Enhakkore', text: data.text, url: data.url ?? '' });
          if (r === 'failed') throw new DOMException('Share cancelled', 'AbortError');
        },
      });
    } catch { /* keep the built-in share */ }
    const app = (window as unknown as { Capacitor: { Plugins: Record<string, { addListener: (e: string, cb: (d: { canGoBack?: boolean; isActive?: boolean }) => void) => Promise<{ remove(): void }>; exitApp?: () => void }> } }).Capacitor.Plugins.App;
    if (!app) return;
    const handles: Promise<{ remove(): void }>[] = [];
    handles.push(app.addListener('backButton', (d) => { if (d.canGoBack) window.history.back(); else app.exitApp?.(); }));
    handles.push(app.addListener('appStateChange', (d) => { if (d.isActive && appLockOn()) setLocked(true); }));
    if (appLockOn()) setLocked(true);
    return () => { handles.forEach((h) => void h.then((x) => x.remove()).catch(() => undefined)); };
  }, []);

  useEffect(() => {
    if (!locked) return;
    let alive = true;
    void unlockWithBiometrics().then((ok) => { if (alive && ok) setLocked(false); });
    return () => { alive = false; };
  }, [locked]);

  if (!locked) return null;
  return (
    <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-6 bg-gradient-to-br from-[#e3c891] via-[#d4b07a] to-[#b38a52] text-white" role="dialog" aria-modal="true" aria-label="Enhakkore is locked">
      <p className="text-[2rem] font-black italic">Enhakkore <span className="text-white/70">|</span> WSC</p>
      <button type="button" onClick={() => void unlockWithBiometrics().then((ok) => ok && setLocked(false))} className="h-12 rounded-full bg-ds-surface-raised px-8 text-sm font-bold text-ds-primary-strong">Unlock</button>
    </div>
  );
}
