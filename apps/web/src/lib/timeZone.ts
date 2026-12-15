'use client';

import { addLocalDays, deviceTimeZone, parseTimeZone, zonedDate } from '@enhakkore/shared';
import { useEffect, useState } from 'react';

/**
 * The browser's time zone, or null on the server (where there is no browser).
 * Sent to the API as X-Time-Zone by lib/api.ts.
 */
export function browserTimeZone(): string | null {
  if (typeof window === 'undefined') return null;
  return deviceTimeZone();
}

/**
 * The detected zone, but only after the page has mounted.
 *
 * The server cannot know the visitor's zone, so anything shown in it must not
 * be part of the server-rendered HTML: the first client render also returns
 * null (identical to the server), then the zone arrives in an effect. This is
 * what keeps zone-dependent text free of hydration mismatches.
 */
export function useDetectedTimeZone(): string | null {
  const [zone, setZone] = useState<string | null>(null);
  useEffect(() => {
    setZone(browserTimeZone());
  }, []);
  return zone;
}

/** The zone to read times in for this member: the saved one, else the detected one (null before mount). */
export function useMemberTimeZone(saved: string | null | undefined): string | null {
  const detected = useDetectedTimeZone();
  return parseTimeZone(saved) ?? detected;
}

/**
 * The member's zone for personal times (chats, notifications), outside React:
 * the zone saved on the account (from the signed-in details this browser keeps,
 * see lib/session.tsx), else the browser's. Undefined on the server, so callers
 * pass it straight to Intl and keep their current server output.
 *
 * Only call it while rendering things that are not in the server HTML (lists
 * loaded after mount), or the server and first browser render could differ.
 */
export function memberZoneNow(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  let saved: string | null = null;
  try {
    const cached = JSON.parse(window.localStorage.getItem('enhakkore.session-user') ?? 'null') as { user?: { timeZone?: string | null } } | null;
    saved = parseTimeZone(cached?.user?.timeZone ?? null);
  } catch {
    saved = null;
  }
  return saved ?? browserTimeZone() ?? undefined;
}

/** "14:05" today, "Yesterday", "Mon" this week, "3 Dec" before that — on the member's clock (inboxes, notification lists). */
export function inboxStamp(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const zone = memberZoneNow();
  const day = zonedDate(d, zone ?? null);
  const today = zonedDate(now, zone ?? null);
  if (day === today) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone });
  if (day === addLocalDays(today, -1)) return 'Yesterday';
  if (now - d.getTime() < 6 * 86_400_000) return d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: zone });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: zone });
}
