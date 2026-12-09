'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { isNativeApp, startBackgroundNearby, stopBackgroundNearby } from '@/lib/native';
import { NearbyCardView, nearbyAction, readPosition, sendPosition, type NearbyCard, type NearbyState } from './nearby';

/** Pages where a floating card would cover a composer, a form or the admin. */
const HIDE_ON = [/^\/account\/messages\//, /^\/account\/chats\//, /^\/chats(\/|$)/, /^\/messages(\/|$)/, /^\/sign-in/, /^\/register/, /^\/login/, /^\/admin/, /^\/account\/nearby/, /^\/account\/settings/, /^\/account\/profile/, /\/new(\/|$)/, /\/edit(\/|$)/];
const SEEN_KEY = 'enh:nearby-seen';

function readSeen(): Set<string> {
  try { return new Set(JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? '[]') as string[]); } catch { return new Set(); }
}
function writeSeen(seen: Set<string>) {
  try { sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-200))); } catch { /* storage blocked */ }
}

/**
 * Automatic Enhakkore Nearby while the site is open on screen. It never asks
 * for location itself: it only runs when the member turned Nearby on and the
 * browser already allows location. Positions are sent about once a minute
 * while moving, every three minutes when still, and at once when the page
 * comes back to the screen. Nothing runs in the background — browsers do not
 * allow a website to read the location when it is not open.
 */
export function NearbyAgent() {
  const { status } = useSession();
  const pathname = usePathname() ?? '';
  const [cards, setCards] = useState<NearbyCard[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const state = useRef<NearbyState | null>(null);
  const last = useRef<{ lat: number; lng: number; at: number } | null>(null);
  const stillFor = useRef(0);

  const show = useCallback((matches: NearbyCard[] | undefined) => {
    if (!matches) return;
    const live = new Set(matches.map((card) => card.matchId));
    const seen = readSeen();
    // Cards of matches that ended disappear; only new matches pop up.
    setCards((current) => [...current.filter((card) => live.has(card.matchId)), ...matches.filter((card) => !seen.has(card.matchId) && !current.some((item) => item.matchId === card.matchId))]);
  }, []);

  useEffect(() => {
    if (status !== 'authenticated') { setCards([]); return; }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const allowed = async () => {
      const s = state.current;
      if (!s || !s.config.enabled || !s.config.autoDetect || !s.config.cards) return false;
      if (s.settings.status !== 'ACTIVE' || s.settings.invisible || !s.settings.autoDetect || !s.settings.consentedAt) return false;
      try {
        const permission = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
        return permission?.state === 'granted';
      } catch {
        return false;
      }
    };

    const tick = async () => {
      if (!alive) return;
      timer = null;
      try {
        if (document.visibilityState === 'visible') {
          const data = await api.get<NearbyState & { matches: NearbyCard[] }>('/nearby');
          if (!alive) return;
          state.current = data;
          show(data.matches);
          // In the phone app, Nearby keeps working with the app closed while it is on and agreed to.
          if (isNativeApp()) {
            const st = data.settings;
            if (data.config.enabled && st.status === 'ACTIVE' && !st.invisible && st.autoDetect && st.consentedAt) void startBackgroundNearby();
            else void stopBackgroundNearby();
          }
          if (await allowed()) {
            const position = await readPosition();
            const here = { lat: position.coords.latitude, lng: position.coords.longitude, at: Date.now() };
            const prev = last.current;
            const moved = !prev || Math.hypot((here.lat - prev.lat) * 111_000, (here.lng - prev.lng) * 111_000 * Math.cos((here.lat * Math.PI) / 180)) > 40;
            stillFor.current = moved ? 0 : stillFor.current + 1;
            last.current = here;
            const result = await sendPosition(position);
            if (alive) show(result.matches);
          } else {
            setCards([]);
          }
        }
      } catch {
        /* offline, location unavailable or throttled: try again on the next round */
      }
      if (!alive) return;
      const s = state.current;
      const active = s?.settings.status === 'ACTIVE' && !s.settings.invisible;
      // Battery: about a minute while moving, three minutes when still, ten when Nearby is off.
      const wait = !active ? 600_000 : stillFor.current >= 2 ? 180_000 : 60_000;
      timer = setTimeout(() => void tick(), wait);
    };

    const now = () => { if (timer) clearTimeout(timer); void tick(); };
    const visible = () => { if (document.visibilityState === 'visible') now(); };
    void tick();
    window.addEventListener('enh:nearby-changed', now);
    document.addEventListener('visibilitychange', visible);
    return () => { alive = false; if (timer) clearTimeout(timer); window.removeEventListener('enh:nearby-changed', now); document.removeEventListener('visibilitychange', visible); };
  }, [status, show]);

  const close = () => {
    const seen = readSeen();
    cards.forEach((card) => seen.add(card.matchId));
    writeSeen(seen);
    setCards([]);
    setNote(null);
  };

  useEffect(() => {
    if (!note || cards.length > 0) return;
    const done = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(done);
  }, [note, cards.length]);

  if (status !== 'authenticated' || HIDE_ON.some((pattern) => pattern.test(pathname))) return null;
  if (cards.length === 0 && !note) return null;

  return (
    <div role="dialog" aria-label="Enhakkore Nearby" data-testid="nearby-float" className="fixed inset-x-3 top-3 z-[70] mx-auto max-w-md rounded-2xl bg-white shadow-xl ring-1 ring-line" style={{ top: 'max(0.75rem, env(safe-area-inset-top))' }}>
      <div className="flex items-center justify-between gap-2 px-4 pt-3">
        <p className="text-sm font-bold text-ink">📍 {cards.length === 0 ? 'Enhakkore Nearby' : cards.length > 1 ? `${cards.length} Enhakkore members are nearby` : 'An Enhakkore member is nearby'}</p>
        <button type="button" aria-label="Close" onClick={close} className="grid h-9 w-9 place-items-center rounded-full text-lg text-ink-muted">×</button>
      </div>
      {note && <p role="status" className="px-4 pt-1 text-xs text-ink-soft">{note}</p>}
      <div className="p-3 pt-2">
        {cards.length === 1 ? (
          <NearbyCardView
            compact
            card={cards[0]!}
            onAction={async (action) => {
              const card = cards[0]!;
              try {
                const result = await nearbyAction(card, action);
                if (!result) return;
                setNote(result.text);
                if (result.remove) { const seen = readSeen(); seen.add(card.matchId); writeSeen(seen); setCards([]); }
              } catch {
                setNote('That did not work. Try again.');
              }
            }}
          />
        ) : cards.length > 1 ? (
          <Link href="/account/nearby" onClick={close} className="flex h-11 items-center justify-center rounded-full bg-acacia-600 text-sm font-bold text-white">See who is nearby</Link>
        ) : null}
      </div>
    </div>
  );
}
