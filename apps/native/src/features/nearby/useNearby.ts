import type { NearbyCard, NearbySettingsPatch, NearbyState } from '@enhakkore/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { api } from '@/core/api';
import { detectEveryMs, positionToSend, shouldDetect } from './data';

export const NEARBY_KEY = ['nearby'];

export type Permission = 'granted' | 'denied' | 'undetermined';

/**
 * Nearby state plus the phone's location permission. Reading the position is
 * always started by the member (Share my location / Refresh) or, if they left
 * automatic detection on, by this screen while it is open and the app is in
 * front. Leaving the screen or the app stops it.
 */
export function useNearby() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: NEARBY_KEY, queryFn: () => api.nearby.state() });
  const [permission, setPermission] = useState<Permission>('undetermined');
  const [canAskAgain, setCanAskAgain] = useState(true);

  const readPermission = useCallback(async () => {
    try {
      const p = await Location.getForegroundPermissionsAsync();
      setPermission(p.status === 'granted' ? 'granted' : p.status === 'denied' ? 'denied' : 'undetermined');
      setCanAskAgain(p.canAskAgain);
      return p;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void readPermission();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void readPermission());
    return () => sub.remove();
  }, [readPermission]);

  const setMatches = useCallback(
    (matches: NearbyCard[]) => qc.setQueryData<NearbyState>(NEARBY_KEY, (old) => (old ? { ...old, matches } : old)),
    [qc],
  );

  const save = useCallback(
    async (patch: NearbySettingsPatch) => {
      await api.nearby.save(patch);
      await qc.invalidateQueries({ queryKey: NEARBY_KEY });
    },
    [qc],
  );

  /** Ask (only if needed), read once, send. Returns why nothing was stored, if so. */
  const share = useCallback(async (): Promise<{ ok: boolean; reason?: 'denied' | 'unreadable' | string }> => {
    let p = await readPermission();
    if (!p || p.status !== 'granted') {
      if (p && !p.canAskAgain) {
        await api.nearby.save({ locationPermission: 'DENIED' }).catch(() => undefined);
        await qc.invalidateQueries({ queryKey: NEARBY_KEY });
        return { ok: false, reason: 'denied' };
      }
      p = await Location.requestForegroundPermissionsAsync();
      setPermission(p.status === 'granted' ? 'granted' : 'denied');
      setCanAskAgain(p.canAskAgain);
      if (p.status !== 'granted') {
        await api.nearby.save({ locationPermission: 'DENIED' }).catch(() => undefined);
        await qc.invalidateQueries({ queryKey: NEARBY_KEY });
        return { ok: false, reason: 'denied' };
      }
    }
    let position: Location.LocationObject;
    try {
      position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
    const send = positionToSend(position.coords);
    if (!send) return { ok: false, reason: 'unreadable' };
    const state = qc.getQueryData<NearbyState>(NEARBY_KEY);
    if (state?.settings.locationPermission !== 'GRANTED') await api.nearby.save({ locationPermission: 'GRANTED' });
    const result = await api.nearby.sendLocation(send.lat, send.lng, send.accuracy);
    if (result.matches) setMatches(result.matches);
    await qc.invalidateQueries({ queryKey: NEARBY_KEY });
    return result.stored || result.throttled ? { ok: true } : { ok: false, reason: result.reason };
  }, [qc, readPermission, setMatches]);

  // Automatic detection: only while this screen is focused and the app is in front.
  const shareRef = useRef(share);
  shareRef.current = share;
  const auto = shouldDetect(query.data, permission === 'granted');
  const every = detectEveryMs(query.data);
  useFocusEffect(
    useCallback(() => {
      if (!auto) return undefined;
      let timer: ReturnType<typeof setInterval> | null = null;
      const start = () => {
        if (timer) return;
        void shareRef.current().catch(() => undefined);
        timer = setInterval(() => void shareRef.current().catch(() => undefined), every);
      };
      const stop = () => {
        if (timer) clearInterval(timer);
        timer = null;
      };
      if (AppState.currentState === 'active') start();
      const sub = AppState.addEventListener('change', (s) => (s === 'active' ? start() : stop()));
      return () => {
        stop();
        sub.remove();
      };
    }, [auto, every]),
  );

  return { query, permission, canAskAgain, save, share, setMatches };
}
