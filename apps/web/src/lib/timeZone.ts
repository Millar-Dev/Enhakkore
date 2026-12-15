'use client';

import { deviceTimeZone, parseTimeZone } from '@enhakkore/shared';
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
