'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import type { GeoJSONSource, Map as MapLibreMap, Marker } from 'maplibre-gl';
import { api } from '@/lib/api';
import { globeStyle, meElement, pinElement } from './globeStyle';

interface RouteResult { kind: 'ROAD' | 'STRAIGHT'; mode: string; distance: number; duration: number | null; line: [number, number][]; steps: { distance: number; road: string | null; action: string; direction: string | null }[]; note: string }

const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10_000 ? 0 : 1)} km` : `${m} m`);
const mins = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.max(1, Math.round(s / 60))} min`);
function say(step: RouteResult['steps'][number]) {
  const turn = step.direction ? step.direction.replace('slight ', 'slightly ').replace('sharp ', 'sharply ') : '';
  const road = step.road ? ` onto ${step.road}` : '';
  switch (step.action) {
    case 'depart': return `Start${step.road ? ` on ${step.road}` : ''}`;
    case 'arrive': return 'You have arrived';
    case 'roundabout':
    case 'rotary': return `Take the roundabout${road}`;
    case 'turn':
    case 'end of road':
    case 'fork': return `Turn ${turn}${road}`;
    case 'merge': return `Merge${road}`;
    default: return `Continue${turn ? ` ${turn}` : ''}${road}`;
  }
}

/**
 * Where a place is, on the Enhakkore globe: it opens from space and flies down
 * to the pin. "My location" shows the visitor (only if they allow it, and
 * only in their browser), and "Directions" draws the way there on the same
 * map — no need to leave for another map app.
 */
export function PlaceLocation({ name, latitude, longitude, slug }: { name: string; latitude: number; longitude: number; slug?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const me = useRef<Marker | null>(null);
  const [ready, setReady] = useState(false);
  const [mine, setMine] = useState<{ lat: number; lng: number } | null>(null);
  const [route, setRoute] = useState<RouteResult | null>(null);
  const [mode, setMode] = useState<'driving' | 'walking'>('driving');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [showSteps, setShowSteps] = useState(false);
  const [full, setFull] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let observer: IntersectionObserver | null = null;
    const start = async () => {
      const maplibre = await import('maplibre-gl');
      if (cancelled || !box.current) return;
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const m = new maplibre.Map({ container: box.current, style: globeStyle(window.location.origin), center: [longitude, latitude - 15], zoom: reduce ? 15 : 1.2, maxZoom: 18, attributionControl: { compact: true }, cooperativeGestures: !window.matchMedia('(pointer: coarse)').matches });
      m.addControl(new maplibre.NavigationControl({ showCompass: true }), 'top-right');
      new maplibre.Marker({ element: pinElement(name), anchor: 'bottom' }).setLngLat([longitude, latitude]).addTo(m);
      m.on('load', () => {
        setReady(true);
        if (!reduce) m.flyTo({ center: [longitude, latitude], zoom: 15.5, speed: 0.9, curve: 1.6, essential: true });
      });
      map.current = m;
      (window as unknown as { __enhPlaceMap?: MapLibreMap }).__enhPlaceMap = m;
    };
    // The map loads only when it scrolls into view, so the page itself stays fast.
    observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        observer?.disconnect();
        void start();
      }
    }, { rootMargin: '200px' });
    if (box.current) observer.observe(box.current);
    return () => {
      cancelled = true;
      observer?.disconnect();
      map.current?.remove();
      map.current = null;
    };
  }, [latitude, longitude, name]);

  useEffect(() => {
    // The map needs to know its new size after going full screen.
    const t = window.setTimeout(() => map.current?.resize(), 50);
    return () => window.clearTimeout(t);
  }, [full]);

  function locate(then?: (pos: { lat: number; lng: number }) => void) {
    if (!navigator.geolocation) return setMessage('This browser cannot share your location.');
    setBusy(true);
    setMessage(null);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const pos = { lat: position.coords.latitude, lng: position.coords.longitude };
        setMine(pos);
        setBusy(false);
        const maplibre = await import('maplibre-gl');
        if (map.current) {
          me.current?.remove();
          me.current = new maplibre.Marker({ element: meElement() }).setLngLat([pos.lng, pos.lat]).addTo(map.current);
          if (!then) map.current.fitBounds([[Math.min(pos.lng, longitude), Math.min(pos.lat, latitude)], [Math.max(pos.lng, longitude), Math.max(pos.lat, latitude)]], { padding: 70, maxZoom: 16, duration: 1200 });
        }
        then?.(pos);
      },
      (error) => {
        setBusy(false);
        setMessage(error.code === error.PERMISSION_DENIED ? 'Location permission was not given. Allow it for this site in your browser settings to see where you are.' : 'Your location could not be found. Try again outside or with location turned on.');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  }

  async function directions(from = mine, travel = mode) {
    if (!from) return locate((pos) => void directions(pos, travel));
    setBusy(true);
    setMessage(null);
    try {
      const result = await api.get<RouteResult>(`/public/route?from=${from.lat.toFixed(5)},${from.lng.toFixed(5)}&to=${latitude},${longitude}&mode=${travel}`, { token: null });
      setRoute(result);
      const source = map.current?.getSource('route') as GeoJSONSource | undefined;
      source?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: result.line } });
      const lngs = result.line.map((p) => p[0]);
      const lats = result.line.map((p) => p[1]);
      map.current?.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 70, maxZoom: 16, duration: 1200 });
    } catch {
      setMessage('Directions could not be loaded. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={full ? 'fixed inset-0 z-[70] flex flex-col bg-ds-ground' : 'overflow-hidden rounded-[1.1rem] border border-line bg-ds-ground'}>
      <div className={`relative ${full ? 'flex-1' : 'h-80 md:h-96'}`}>
        <div ref={box} className="absolute inset-0" role="region" aria-label={`Map showing ${name}`} />
        {!ready && <p className="absolute inset-0 flex items-center justify-center text-sm text-white/70">Loading the globe…</p>}
        <button type="button" onClick={() => setFull((v) => !v)} className="absolute left-3 top-3 z-10 inline-flex h-10 items-center rounded-full bg-[#07090f]/85 px-3 text-xs font-bold text-white ring-1 ring-white/20 backdrop-blur" aria-pressed={full}>{full ? '✕ Close' : '⤢ Full screen'}</button>
      </div>
      <div className="grid gap-2 bg-ds-ground p-3 text-white">
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => locate()} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-white/25 px-4 text-sm font-semibold hover:bg-white/10 disabled:opacity-50">📍 My location</button>
          {slug ? (
            <a href={`/explore?go=${encodeURIComponent(slug)}`} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-ds-primary px-4 text-sm font-bold text-ds-primary-ink">🧭 Directions (turn by turn)</a>
          ) : (
            <button type="button" disabled={busy} onClick={() => void directions()} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-ds-primary px-4 text-sm font-bold text-ds-primary-ink disabled:opacity-50">🧭 {busy ? 'Finding the way…' : 'Directions'}</button>
          )}
          <span className="inline-flex overflow-hidden rounded-full border border-white/25 text-xs">
            {(['driving', 'walking'] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => { setMode(m); if (route && mine) void directions(mine, m); }} className={`min-h-11 px-3 ${mode === m ? 'bg-ds-surface-raised text-ds-ink' : ''}`}>{m === 'driving' ? '🚗 Drive' : '🚶 Walk'}</button>
            ))}
          </span>
          <button type="button" onClick={() => map.current?.flyTo({ center: [longitude, latitude], zoom: 16, speed: 1.2 })} className="inline-flex min-h-11 items-center rounded-full border border-white/25 px-3 text-sm hover:bg-white/10">Centre on {name.length > 18 ? 'place' : name}</button>
        </div>
        {message && <p role="status" className="text-xs text-white/80">{message}</p>}
        {route && (
          <div className="rounded-xl bg-white/5 p-3 text-sm">
            <p className="font-bold">{km(route.distance)}{route.duration ? ` · about ${mins(route.duration)} ${route.mode === 'walking' ? 'on foot' : 'by car'}` : ' in a straight line'}</p>
            <p className="text-xs text-white/60">{route.note}</p>
            {route.steps.length > 0 && (
              <>
                <button type="button" onClick={() => setShowSteps((v) => !v)} className="mt-1 min-h-10 text-xs font-semibold text-ds-primary-strong underline">{showSteps ? 'Hide steps' : `Show ${route.steps.length} steps`}</button>
                {showSteps && <ol className="mt-1 grid max-h-56 gap-1 overflow-y-auto text-xs text-white/85">{route.steps.map((s, i) => <li key={i} className="flex justify-between gap-3 border-b border-white/10 py-1"><span>{say(s)}</span><span className="shrink-0 text-white/50">{s.distance ? km(s.distance) : ''}</span></li>)}</ol>}
              </>
            )}
          </div>
        )}
        <p className="text-[0.6875rem] text-white/45">Your location stays in your browser; it is only used to work out the route.</p>
      </div>
    </div>
  );
}
