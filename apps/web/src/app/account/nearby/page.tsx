'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { askConfirm } from '@/components/ui/AskSheet';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { ApiError, api } from '@/lib/api';
import { BAND_LABEL, NearbyCardView, nearbyAction, type NearbyAction, type NearbyCard, type NearbyState, readPosition, sendPosition } from '@/components/nearby/nearby';

/**
 * Enhakkore Nearby. Off by default. Two separate choices: turning Nearby on
 * (consent, stored with its version and time) and letting the browser share
 * the device location. The location prompt only appears when the member taps
 * "Share my location". Only distance bands are ever shown — never
 * coordinates, routes or history.
 */
export default function NearbyPage() {
  const [state, setState] = useState<NearbyState | null>(null);
  const [matches, setMatches] = useState<NearbyCard[]>([]);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [browserPermission, setBrowserPermission] = useState<'granted' | 'denied' | 'prompt' | 'unknown'>('unknown');

  const load = useCallback(async () => {
    const data = await api.get<NearbyState & { matches: NearbyCard[] }>('/nearby');
    setState(data);
    setMatches(data.matches);
  }, []);

  useEffect(() => {
    load().catch((caught) => setMessage({ tone: 'error', text: caught instanceof ApiError ? caught.message : 'Could not load Nearby.' }));
    let status: PermissionStatus | null = null;
    const update = () => status && setBrowserPermission(status.state as 'granted' | 'denied' | 'prompt');
    navigator.permissions?.query({ name: 'geolocation' as PermissionName }).then((result) => { status = result; update(); result.addEventListener('change', update); }).catch(() => undefined);
    const changed = () => void load().catch(() => undefined);
    window.addEventListener('enh:nearby-changed', changed);
    return () => { window.removeEventListener('enh:nearby-changed', changed); status?.removeEventListener('change', update); };
  }, [load]);

  // The browser already blocks location: record it once (for the counts) and show the instructions.
  useEffect(() => {
    if (state?.settings.status === 'ACTIVE' && browserPermission === 'denied' && state.settings.locationPermission !== 'DENIED') {
      api.put('/nearby/settings', { locationPermission: 'DENIED' }).then(() => load()).catch(() => undefined);
    }
  }, [state, browserPermission, load]);

  async function save(patch: Record<string, unknown>, ok?: string) {
    setBusy(true);
    setMessage(null);
    try {
      await api.put('/nearby/settings', patch);
      await load();
      if (ok) setMessage({ tone: 'ok', text: ok });
    } catch (caught) {
      setMessage({ tone: 'error', text: caught instanceof ApiError ? caught.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  }

  async function shareLocation() {
    setBusy(true);
    setMessage(null);
    try {
      const position = await readPosition();
      await api.put('/nearby/settings', { locationPermission: 'GRANTED' });
      const result = await sendPosition(position);
      setBrowserPermission('granted');
      if (result.matches) setMatches(result.matches);
      await load();
      if (!result.stored && result.reason) setMessage({ tone: 'error', text: result.reason });
    } catch (caught) {
      const denied = (caught as GeolocationPositionError)?.code === 1;
      if (denied) {
        setBrowserPermission('denied');
        await api.put('/nearby/settings', { locationPermission: 'DENIED' }).catch(() => undefined);
        await load().catch(() => undefined);
      }
      setMessage({ tone: 'error', text: denied ? 'Location access was not allowed. Nearby needs it to find members around you — see below how to turn it on.' : caught instanceof ApiError ? caught.message : 'Your location could not be read right now. Try again outdoors or with Wi-Fi on.' });
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    if (browserPermission === 'granted' || state?.settings.locationPermission === 'GRANTED') return shareLocation();
    setBusy(true);
    try { await load(); } finally { setBusy(false); }
  }

  async function turnOffAndDelete() {
    if (!(await askConfirm('Turn Nearby off? Your temporary location is deleted and you stop appearing to anyone.'))) return;
    setBusy(true);
    try {
      await api.delete('/nearby');
      await load();
      setMessage({ tone: 'ok', text: 'Nearby is off and your location has been deleted.' });
    } finally {
      setBusy(false);
    }
  }

  async function act(card: NearbyCard, action: NearbyAction) {
    try {
      const result = await nearbyAction(card, action);
      if (!result) return;
      if (result.text) setMessage({ tone: 'ok', text: result.text });
      if (result.remove) setMatches((list) => list.filter((item) => item.matchId !== card.matchId));
    } catch (caught) {
      setMessage({ tone: 'error', text: caught instanceof ApiError ? caught.message : 'That did not work. Try again.' });
    }
  }

  const s = state?.settings;
  const on = s?.status === 'ACTIVE';
  const consented = !!s?.consentedAt;
  const denied = browserPermission === 'denied' || s?.locationPermission === 'DENIED';
  const located = !!state?.location;
  const label = !s ? '…' : s.status === 'OFF' ? 'Off' : s.status === 'PAUSED' ? 'Paused' : s.invisible ? 'Invisible' : denied || !located ? 'Location permission required' : 'Active';

  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="Enhakkore Nearby">
      <div className="grid max-w-2xl gap-6">
        {message && <p role="status" className={`rounded-xl p-3 text-sm ${message.tone === 'ok' ? 'bg-ds-surface-sunken text-ds-success' : 'bg-ds-danger-soft text-danger'}`}>{message.text}</p>}

        {state && !state.config.enabled && (
          <p className="rounded-xl bg-ds-surface-sunken p-4 text-sm text-ink-soft">Enhakkore Nearby is switched off on Enhakkore right now. Your settings are kept.</p>
        )}

        {state && state.config.enabled && !consented && (
          <section className="rounded-2xl border border-line bg-ds-surface-raised p-5" data-testid="nearby-intro">
            <h2 className="text-xl font-bold text-ink">Discover Enhakkore members around you</h2>
            <p className="mt-2 text-sm text-ink-soft">When Nearby is on, Enhakkore can show you other members who are close by and also have Nearby switched on — even if you do not follow each other.</p>
            <ul className="mt-3 grid gap-2 text-sm text-ink-soft">
              <li>• Only members who turned Nearby on can find you, and only while you are both nearby.</li>
              <li>• We show an approximate distance like “Within 250 m” — never your exact location, a route or where you have been.</li>
              <li>• Your location is kept for a few minutes only, then deleted. Turning Nearby off deletes it at once.</li>
              <li>• You choose what others see: photo, name, username, interests. You can pause, go invisible or turn it off any time.</li>
              <li>• On the website, Nearby only works while Enhakkore is open on your screen. It does not track you in the background.</li>
              <li>• Members under 16 are never shown to members aged 16 or over, and the other way round.</li>
            </ul>
            {!state.eligible && state.reason && <p className="mt-3 rounded-xl bg-ds-surface-sunken p-3 text-sm text-ink-soft">{state.reason}</p>}
            <button type="button" disabled={busy || !state.eligible} onClick={() => save({ consent: true, status: 'ACTIVE' }, 'Nearby is on. Next, share your location so members around you can be found.')} className="mt-4 h-12 rounded-full bg-ds-primary px-6 text-sm font-bold text-ds-primary-ink disabled:opacity-50">Turn on Nearby</button>
            <p className="mt-2 text-xs text-ink-muted">Turning Nearby on does not share your location yet — that is a separate step.</p>
          </section>
        )}

        {state && consented && (
          <section className="rounded-2xl border border-line bg-ds-surface-raised p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-ink">Nearby</h2>
                <p className="mt-1 text-sm text-ink-muted">Status: <strong data-testid="nearby-status" className="text-ink">{label}</strong>{label === 'Active' ? ` · within ${BAND_LABEL[`LT${s?.radiusM}`]?.replace('Within ', '') ?? `${s?.radiusM} m`}` : ''}</p>
              </div>
              {on && !s?.invisible && !denied && <button type="button" disabled={busy} onClick={() => void refresh()} className="h-11 rounded-full border border-line px-5 text-sm font-semibold">{busy ? 'Checking…' : 'Refresh'}</button>}
            </div>

            {on && !s?.invisible && !located && !denied && (
              <div className="mt-4 rounded-xl bg-ds-surface-sunken p-4 text-sm text-ink-soft">
                <p><strong>Share your location to find members near you.</strong> Your browser will ask for permission. Only an approximate distance is ever shown to anyone.</p>
                <button type="button" disabled={busy} onClick={() => void shareLocation()} className="mt-3 h-11 rounded-full bg-ds-primary px-5 text-sm font-bold text-ds-primary-ink">Share my location</button>
              </div>
            )}

            {on && denied && (
              <div className="mt-4 rounded-xl border border-ds-primary bg-ds-primary-soft p-4 text-sm text-ink-soft" data-testid="nearby-denied">
                <p><strong>Location permission required.</strong> Your browser is not allowing Enhakkore to read your location, so Nearby cannot find anyone. We will not ask again on our own.</p>
                <ul className="mt-2 grid gap-1">
                  <li>• <strong>Android (Chrome):</strong> tap the icon left of the address → Permissions → Location → Allow.</li>
                  <li>• <strong>iPhone (Safari):</strong> Settings → Privacy & Security → Location Services → Safari Websites → While Using; then tap “aA” in Safari → Website Settings → Location → Allow.</li>
                  <li>• <strong>Computer:</strong> click the icon left of the address → Site settings → Location → Allow.</li>
                </ul>
                <button type="button" disabled={busy} onClick={() => void shareLocation()} className="mt-3 h-10 rounded-full border border-line bg-ds-surface-raised px-4 text-sm font-semibold">I changed it — try again</button>
              </div>
            )}

            {on && !s?.invisible && located && (
              <div className="mt-4 grid gap-3" data-testid="nearby-list">
                {matches.length === 0 ? (
                  <p className="rounded-xl bg-ds-surface-sunken p-4 text-sm text-ink-soft" data-testid="nearby-empty">No Enhakkore members nearby right now. Keep Nearby enabled and check again later.</p>
                ) : (
                  <>
                    <p className="text-sm font-semibold text-ink">{matches.length === 1 ? '1 Enhakkore member is nearby' : `${matches.length} Enhakkore members are nearby`}</p>
                    {matches.map((card) => <NearbyCardView key={card.matchId} card={card} onAction={(action) => void act(card, action)} />)}
                    {matches.some((card) => card.sharedInterests.length > 0) && <Link href="/activities" className="text-sm font-semibold text-acacia-700 underline">Discover activities you can enjoy together ›</Link>}
                  </>
                )}
              </div>
            )}
            {s?.status === 'PAUSED' && <p className="mt-4 text-sm text-ink-muted">Nearby is paused. Nobody can find you and your location has been deleted. Turn it back on when you are ready.</p>}
            {on && s?.invisible && <p className="mt-4 text-sm text-ink-muted">Invisible Mode is on. Nobody can find you and you do not see others. Your location has been deleted.</p>}
          </section>
        )}

        {state && consented && s && (
          <section className="rounded-2xl border border-line bg-ds-surface-raised p-5" data-testid="nearby-settings">
            <h2 className="text-lg font-bold text-ink">Nearby settings</h2>
            <fieldset className="mt-3">
              <legend className="text-sm font-semibold text-ink">Status</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {([['ACTIVE', 'On'], ['PAUSED', 'Paused'], ['OFF', 'Off']] as const).map(([value, text]) => (
                  <button key={value} type="button" aria-pressed={s.status === value} disabled={busy || (value === 'ACTIVE' && !state.eligible)} onClick={() => save({ status: value })} className={`h-10 rounded-full border px-4 text-sm font-semibold ${s.status === value ? 'border-ds-primary bg-ds-primary text-ds-primary-ink' : 'border-line'}`}>{text}</button>
                ))}
              </div>
            </fieldset>
            <fieldset className="mt-4">
              <legend className="text-sm font-semibold text-ink">Discovery distance</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {state.config.radiusChoices.map((radius) => (
                  <button key={radius} type="button" aria-pressed={s.radiusM === radius} disabled={busy} onClick={() => save({ radiusM: radius })} className={`h-10 rounded-full border px-4 text-sm font-semibold ${s.radiusM === radius ? 'border-ds-primary bg-ds-primary text-ds-primary-ink' : 'border-line'}`}>{radius >= 1000 ? `${radius / 1000} km` : `${radius} m`}</button>
                ))}
              </div>
              <p className="mt-1 text-xs text-ink-muted">When two members choose different distances, the smaller one is used.</p>
            </fieldset>
            <ul className="mt-4 divide-y divide-line">
              {([
                ['autoDetect', 'Automatic detection', 'While Enhakkore is open on your screen, check for nearby members every minute or so. Off: only when you tap Refresh.'],
                ['notify', 'Nearby notifications', 'Get a notification when members come near. The lock-screen text never names anyone.'],
                ['sharedInterestAlerts', 'Shared-interest alerts', 'Say when someone nearby shares your interests.'],
                ['showPhoto', 'Show my photo', 'Members nearby see your profile photo.'],
                ['showUsername', 'Show my username', 'Members nearby see @username and can open your profile.'],
                ['showInterests', 'Show my interests', 'Members nearby see your interests (still follows your profile privacy).'],
                ['invisible', 'Invisible Mode', 'Keep your settings but disappear: nobody sees you and you see nobody.'],
              ] as const).map(([key, text, body]) => (
                <li key={key} className="flex min-h-16 items-center justify-between gap-3 py-2">
                  <span><span className="block text-sm font-semibold text-ink">{text}</span><span className="text-xs text-ink-muted">{body}</span></span>
                  <button type="button" role="switch" aria-checked={!!s[key]} aria-label={text} disabled={busy} onClick={() => save({ [key]: !s[key] })} className="relative inline-flex h-11 w-14 shrink-0 items-center justify-center">
                    <span className={`relative h-7 w-12 rounded-full transition-colors ${s[key] ? 'bg-ds-primary' : 'bg-ds-surface-sunken'}`}><span className={`absolute top-1 h-5 w-5 rounded-full bg-ds-surface-raised transition-all ${s[key] ? 'left-6' : 'left-1'}`} /></span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-ink-muted">Your name is shown as first name and last initial. Blocked members never see you. Push notifications need to be allowed in <Link href="/account/notifications?section=settings" className="underline">notification settings</Link>.</p>
            <button type="button" disabled={busy} onClick={() => void turnOffAndDelete()} className="mt-4 h-11 rounded-full border border-danger px-5 text-sm font-semibold text-danger">Turn off Nearby and delete my location</button>
          </section>
        )}
      </div>
    </DashboardShell>
  );
}
