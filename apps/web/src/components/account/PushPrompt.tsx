'use client';

import { useEffect, useState } from 'react';
import { enablePush, pushSupported } from '@/lib/push';
import { api } from '@/lib/api';

const DISMISS_KEY = 'enh.pushPrompt.dismissedAt';
const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;

function dismissedRecently() {
  try {
    const at = Number(window.localStorage.getItem(DISMISS_KEY) ?? 0);
    return at > 0 && Date.now() - at < SNOOZE_MS;
  } catch {
    return false;
  }
}

/**
 * A quiet card that explains push before the browser asks. It never opens the
 * browser's permission dialog by itself: only the "Turn on" tap does. Hidden
 * when push is unsupported, already decided, or snoozed ("Not now", 30 days).
 */
export function PushPrompt() {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!pushSupported() || Notification.permission !== 'default' || dismissedRecently()) return;
    setShow(true);
  }, []);

  if (!show) return message ? <p role="status" className="rounded-xl bg-ds-surface-sunken p-3 text-sm text-ink-soft">{message}</p> : null;

  async function turnOn() {
    setBusy(true);
    const result = await enablePush().catch(() => ({ ok: false, reason: 'Could not switch push on. Try again from Settings.' }));
    setBusy(false);
    setShow(false);
    if (result.ok) {
      await api.patch('/me/notification-prefs/channels', { push: true }).catch(() => undefined);
      setMessage('Push notifications are on for this device. Choose which kinds in Settings.');
    } else setMessage(result.reason ?? 'Push was not switched on.');
  }

  function notNow() {
    try { window.localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* private mode */ }
    setShow(false);
  }

  return (
    <section data-testid="push-prompt" className="rounded-2xl border border-line bg-ds-surface-raised p-4" aria-labelledby="push-prompt-title">
      <h2 id="push-prompt-title" className="font-bold text-ink">Get notified on this device?</h2>
      <p className="mt-1 text-sm text-ink-muted">
        We can alert you when someone messages you, an activity or event you joined changes, or a new trip, impact update or bet slip is posted. You choose which kinds in Settings and can switch it off at any time. Your browser will ask you to confirm.
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={turnOn} disabled={busy} className="h-11 rounded-full bg-ds-primary px-5 text-sm font-semibold text-ds-primary-ink disabled:opacity-50">{busy ? 'Turning on…' : 'Turn on'}</button>
        <button type="button" onClick={notNow} className="h-11 rounded-full border border-line px-5 text-sm font-semibold">Not now</button>
      </div>
    </section>
  );
}
