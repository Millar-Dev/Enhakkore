'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { GeoJSONSource, Map as MapLibreMap, Marker } from 'maplibre-gl';
import { api } from '@/lib/api';
import { globeStyle, meElement, pinElement } from './globeStyle';
import { DIRECTIONS_EVENT, arrow, fetchRoute, instruction, km, metres, minutes, offRoute, type Destination, type LngLat, type Route } from './navigation';

interface Spot { slug: string; name: string; image: string | null; category: string | null; where: string; latitude: number; longitude: number; rating: { average: number; count: number } | null; verified: boolean }

const SPIN_MS = 6000;
const CARD_MS = 4000;

/**
 * The Explore hero. The Enhakkore globe is the background (turning slowly and
 * stopping at trending places with a 4-second card), with the page's title,
 * search and location on top — like the home page.
 *
 * Directions: when a visitor presses Directions on a place, the page scrolls
 * up here, the words fade away, the globe zooms in with a pin for the visitor
 * and one for the place, draws the route and guides them turn by turn as they
 * move ("In 120 m, turn left onto …"), optionally out loud, until they arrive.
 */
export function ExploreGlobe({ children, tour = true }: { children?: ReactNode; tour?: boolean }) {
  const section = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const navigating = useRef(false);
  const planTicket = useRef(0);
  const lastTarget = useRef("");
  const lastBegin = useRef(0);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [cardOn, setCardOn] = useState(false);
  const [ready, setReady] = useState(false);

  // Navigation state
  const [dest, setDest] = useState<Destination | null>(null);
  const [route, setRoute] = useState<Route | null>(null);
  const [mode, setMode] = useState<'driving' | 'walking'>('driving');
  const [me, setMe] = useState<LngLat | null>(null);
  const [stepIndex, setStepIndex] = useState(1);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [voice, setVoice] = useState(false);
  const [arrived, setArrived] = useState(false);
  const markers = useRef<{ me?: Marker; dest?: Marker }>({});
  const watch = useRef<number | null>(null);
  const lastReroute = useRef(0);
  const spoken = useRef<string>('');

  /* ------------------------------ the globe ------------------------------ */
  useEffect(() => {
    let map: MapLibreMap | null = null;
    let disposed = false;
    let visible = true;
    let spinning = true;
    let frame = 0;
    let timer: number | undefined;
    let marker: Marker | null = null;
    let spots: Spot[] = [];
    let index = 0;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const wait = (ms: number) => new Promise<void>((resolve) => { timer = window.setTimeout(resolve, ms); });
    const settle = () => new Promise<void>((resolve) => { if (!map || !map.isMoving()) return resolve(); map.once('moveend', () => resolve()); });

    // Steady revolution whatever the screen's refresh rate; gentler with "reduce motion".
    let last = 0;
    const turn = (now: number) => {
      const dt = last ? Math.min(now - last, 100) : 0;
      last = now;
      if (!disposed && map && spinning && visible && !document.hidden && !navigating.current && !map.isMoving()) {
        const c = map.getCenter();
        map.setCenter([c.lng + ((reduce ? 1.5 : 5) * dt) / 1000, c.lat]);
      }
      frame = requestAnimationFrame(turn);
    };

    async function trending() {
      while (!disposed) {
        await wait(SPIN_MS);
        if (disposed || !map || !spots.length || !visible || navigating.current) continue;
        const next = spots[index++ % spots.length]!;
        spinning = false;
        const maplibre = await import('maplibre-gl');
        map.flyTo({ center: [next.longitude, next.latitude], zoom: 14.5, pitch: 40, speed: 0.75, curve: 1.7, essential: true });
        await settle();
        if (disposed || navigating.current) { spinning = true; continue; }
        marker?.remove();
        marker = new maplibre.Marker({ element: pinElement(), anchor: 'bottom' }).setLngLat([next.longitude, next.latitude]).addTo(map);
        setSpot(next);
        setCardOn(true);
        await wait(CARD_MS);
        setCardOn(false);
        marker?.remove();
        if (disposed || !map || navigating.current) { spinning = true; continue; }
        map.flyTo({ center: [next.longitude, next.latitude - 8], zoom: 1.6, pitch: 0, speed: 0.8, curve: 1.5, essential: true });
        await settle();
        spinning = true;
      }
    }

    const start = async () => {
      const [maplibre, data] = await Promise.all([import('maplibre-gl'), tour ? api.get<{ items: Spot[] }>('/public/explore/spotlight', { token: null }).catch(() => ({ items: [] as Spot[] })) : Promise.resolve({ items: [] as Spot[] })]);
      if (disposed || !box.current) return;
      spots = data.items;
      try {
        map = new maplibre.Map({ container: box.current, style: globeStyle(window.location.origin), center: [35, -2], zoom: window.innerWidth < 640 ? 1.1 : 1.6, maxZoom: 19, attributionControl: { compact: true }, pixelRatio: Math.min(window.devicePixelRatio || 1, 2), fadeDuration: 0 });
      } catch {
        return;
      }
      // A background until directions start: no dragging or zooming in the way of the page.
      map.dragPan.disable(); map.scrollZoom.disable(); map.touchZoomRotate.disable(); map.doubleClickZoom.disable(); map.keyboard.disable(); map.dragRotate.disable();
      map.on('load', () => setReady(true));
      map.on('dragstart', () => setFollow(false));
      mapRef.current = map;
      (window as unknown as { __enhExploreMap?: MapLibreMap }).__enhExploreMap = map;
      frame = requestAnimationFrame(turn);
      if (tour && !reduce) void trending();
    };
    const observer = new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting);
      if (visible && !map && !disposed) void start();
    }, { rootMargin: '100px' });
    if (box.current) observer.observe(box.current);
    return () => {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      if (timer) window.clearTimeout(timer);
      map?.remove();
      mapRef.current = null;
    };
  }, [tour]);

  /* ---------------------------- directions ---------------------------- */
  const say = useCallback((text: string) => {
    if (!voice || !('speechSynthesis' in window) || spoken.current === text) return;
    spoken.current = text;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }, [voice]);

  const draw = useCallback((r: Route) => {
    const map = mapRef.current;
    (map?.getSource('route') as GeoJSONSource | undefined)?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: r.line } });
  }, []);

  const plan = useCallback(async (from: LngLat, to: Destination, travel: 'driving' | 'walking', fit: boolean) => {
    // Only the latest request counts: an older answer arriving late must not overwrite it.
    const ticket = ++planTicket.current;
    let r: Route;
    try {
      r = await fetchRoute({ lat: from[1], lng: from[0] }, to, travel);
    } catch {
      if (ticket === planTicket.current && navigating.current) setStatus('Directions could not be loaded. Check your connection and try again.');
      return;
    }
    if (ticket !== planTicket.current || !navigating.current) return;
    setStatus(null);
    try {
      setRoute(r);
      setStepIndex(1);
      setRemaining(r.distance);
      draw(r);
      if (fit && mapRef.current) {
        const lngs = r.line.map((p) => p[0]);
        const lats = r.line.map((p) => p[1]);
        mapRef.current.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: { top: 140, bottom: 220, left: 50, right: 50 }, maxZoom: 16.5, duration: 1600 });
      }
    } catch {
      // Drawing on the map failed (map still loading); the route itself is fine.
    }
  }, [draw]);

  const stop = useCallback(() => {
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
    markers.current.me?.remove();
    markers.current.dest?.remove();
    markers.current = {};
    (mapRef.current?.getSource('route') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
    const map = mapRef.current;
    if (map) {
      map.dragPan.disable(); map.scrollZoom.disable(); map.touchZoomRotate.disable(); map.doubleClickZoom.disable(); map.dragRotate.disable();
      map.flyTo({ center: [35, -2], zoom: window.innerWidth < 640 ? 1.1 : 1.6, pitch: 0, bearing: 0, speed: 1, essential: true });
    }
    window.speechSynthesis?.cancel();
    navigating.current = false;
    planTicket.current++;
    setDest(null); setRoute(null); setMe(null); setStatus(null); setArrived(false); setFollow(true);
  }, []);

  const begin = useCallback(async (target: Destination) => {
    // The same place asked twice in a row (a double tap, or ?go= racing a click) starts once.
    if (navigating.current && lastTarget.current === target.slug + ':' + target.latitude + ',' + target.longitude && Date.now() - lastBegin.current < 3000) return;
    lastTarget.current = target.slug + ':' + target.latitude + ',' + target.longitude;
    lastBegin.current = Date.now();
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
    navigating.current = true;
    setDest(target);
    setArrived(false);
    setRoute(null);
    setCardOn(false);
    setStatus('Turn on your location so we can guide you…');
    section.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    const maplibre = await import('maplibre-gl');
    const map = mapRef.current;
    if (map) {
      map.dragPan.enable(); map.scrollZoom.enable(); map.touchZoomRotate.enable(); map.doubleClickZoom.enable(); map.dragRotate.enable();
      markers.current.dest?.remove();
      markers.current.dest = new maplibre.Marker({ element: pinElement(target.name), anchor: 'bottom' }).setLngLat([target.longitude, target.latitude]).addTo(map);
      map.flyTo({ center: [target.longitude, target.latitude], zoom: 14, speed: 0.9, curve: 1.6, essential: true });
    }
    if (!navigator.geolocation) return setStatus('This browser cannot share your location. The place is pinned on the map.');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const here: LngLat = [pos.coords.longitude, pos.coords.latitude];
        setMe(here);
        setStatus(null);
        if (mapRef.current) {
          markers.current.me?.remove();
          markers.current.me = new maplibre.Marker({ element: meElement() }).setLngLat(here).addTo(mapRef.current);
        }
        await plan(here, target, mode, true);
        // Live guidance: follow the visitor and move through the steps as they go.
        watch.current = navigator.geolocation.watchPosition(
          (p) => setMe([p.coords.longitude, p.coords.latitude]),
          () => undefined,
          { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 },
        );
      },
      (error) => navigating.current && setStatus(error.code === error.PERMISSION_DENIED ? 'Location is off for this site. Allow it in your browser settings to get directions — the place is pinned on the map meanwhile.' : 'Your location could not be found. Try again with location turned on.'),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 },
    );
  }, [mode, plan]);

  // Listen for Directions buttons on the page, and ?go=<place> links from elsewhere.
  useEffect(() => {
    const w = window as unknown as { __enhExploreNav?: boolean };
    w.__enhExploreNav = true;
    const onRequest = (event: Event) => void begin((event as CustomEvent<Destination>).detail);
    window.addEventListener(DIRECTIONS_EVENT, onRequest);
    const go = new URLSearchParams(window.location.search).get('go');
    if (go) {
      api.get<{ place: { name: string; slug: string; latitude: number | null; longitude: number | null; address: string | null } }>(`/public/places/${go}`, { token: null })
        .then(({ place }) => {
          if (place.latitude == null || place.longitude == null) return;
          // Wait for the globe before starting.
          const t = window.setInterval(() => {
            if (!mapRef.current) return;
            window.clearInterval(t);
            void begin({ name: place.name, slug: place.slug, latitude: place.latitude!, longitude: place.longitude!, address: place.address });
          }, 300);
        })
        .catch(() => undefined);
    }
    return () => {
      w.__enhExploreNav = false;
      window.removeEventListener(DIRECTIONS_EVENT, onRequest);
      if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Each new position: move the blue dot, advance the steps, re-route if off the way, announce turns.
  useEffect(() => {
    if (!me || !route || !dest) return;
    markers.current.me?.setLngLat(me);
    const map = mapRef.current;
    if (follow && map && !map.isMoving()) map.easeTo({ center: me, zoom: Math.max(map.getZoom(), 16), duration: 800 });
    const toDest = metres(me, [dest.longitude, dest.latitude]);
    setRemaining(toDest);
    if (toDest < (mode === 'walking' ? 20 : 35)) {
      if (!arrived) {
        setArrived(true);
        say(`You have arrived at ${dest.name}`);
      }
      return;
    }
    // Passed the next turn? Move on to the one after.
    let i = stepIndex;
    while (i < route.steps.length - 1 && metres(me, route.steps[i]!.at) < (mode === 'walking' ? 12 : 25)) i++;
    if (i !== stepIndex) setStepIndex(i);
    const next = route.steps[i];
    if (next) {
      const d = metres(me, next.at);
      if (d < (mode === 'walking' ? 40 : 150) && next.action !== 'arrive') say(`In ${km(d)}, ${instruction(next, dest.name)}`);
    }
    // Off the route by more than ~60 m: work out a new one (at most every 20 s).
    if (route.kind === 'ROAD' && offRoute(me, route.line) > 60 && Date.now() - lastReroute.current > 20_000) {
      lastReroute.current = Date.now();
      setStatus('Finding a new route…');
      void plan(me, dest, mode, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  const next = route?.steps[stepIndex];
  const nextDistance = me && next ? metres(me, next.at) : next?.distance ?? null;
  const active = !!dest;

  return (
    <section ref={section} aria-label={active ? `Directions to ${dest?.name}` : 'Explore'} className={`relative isolate overflow-hidden bg-[radial-gradient(circle_at_50%_40%,#0b2342,#020a14_70%)] text-white transition-[min-height] duration-700 ${active ? 'min-h-[calc(100svh-3.5rem)] md:min-h-[calc(100svh-4rem)]' : 'min-h-[min(36rem,78svh)] md:min-h-[34rem]'}`}>
      <div ref={box} className="absolute inset-0" aria-hidden={!active} />
      <div className={`pointer-events-none absolute inset-0 transition-opacity duration-1000 ${ready ? 'opacity-0' : 'opacity-100'}`}>
        <div className="absolute left-1/2 top-[42%] h-56 w-56 -translate-x-1/2 -translate-y-1/2 animate-pulse rounded-full bg-[radial-gradient(circle_at_35%_35%,#1d3f8f,#06152a)] shadow-[0_0_80px_rgba(212,166,74,0.25)] md:h-80 md:w-80" />
      </div>
      {/* The page's own hero text, search and filters — fade away while giving directions. */}
      <div className={`pointer-events-none absolute inset-0 bg-gradient-to-b from-[#06172b]/10 via-[#06172b]/30 to-[#06172b] transition-opacity duration-700 ${active ? 'opacity-0' : 'opacity-100'}`} />
      <div className={`relative transition-all duration-700 ${active ? 'pointer-events-none -translate-y-4 opacity-0' : 'opacity-100'}`} aria-hidden={active}>
        {children}
      </div>

      {/* Trending place card (only while browsing). */}
      {spot && !active && (
        <Link href={`/explore/${spot.slug}`} aria-live="polite" className={`absolute left-1/2 top-3 z-10 flex w-[min(92vw,24rem)] -translate-x-1/2 items-center gap-3 rounded-2xl bg-white/95 p-2 text-ink shadow-2xl backdrop-blur transition-all duration-500 md:left-auto md:right-6 md:top-5 md:translate-x-0 ${cardOn ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-3 opacity-0'}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {spot.image ? <img src={spot.image} alt="" className="h-16 w-20 shrink-0 rounded-xl object-cover" /> : <span className="flex h-16 w-20 shrink-0 items-center justify-center rounded-xl bg-[#06152a] text-2xl" aria-hidden>📍</span>}
          <span className="min-w-0 flex-1">
            <span className="block text-[0.6875rem] font-bold uppercase tracking-wider text-[#b8862b]">Trending{spot.category ? ` · ${spot.category}` : ''}</span>
            <span className="block truncate font-bold">{spot.name}</span>
            <span className="block truncate text-xs text-ink-muted">📍 {spot.where}</span>
            <span className="block text-xs text-ink-soft">{spot.rating ? `★ ${spot.rating.average.toFixed(1)} (${spot.rating.count})` : spot.verified ? '✓ Verified by Enhakkore' : 'View details'}</span>
          </span>
        </Link>
      )}

      {/* Turn-by-turn navigation. */}
      {active && dest && (
        <>
          <div className="absolute inset-x-3 top-3 z-20 mx-auto max-w-xl md:top-5">
            <div className="flex items-center gap-3 rounded-2xl bg-[#06152a]/95 p-3 shadow-2xl ring-1 ring-white/10 backdrop-blur" role="status" aria-live="polite">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#d4a64a] text-2xl" aria-hidden>{arrived ? '🏁' : arrow(next)}</span>
              <span className="min-w-0 flex-1">
                {arrived ? <span className="block text-lg font-bold">You have arrived at {dest.name}</span> : next ? (
                  <>
                    <span className="block text-lg font-bold leading-tight">{nextDistance != null ? `In ${km(nextDistance)}` : ''}</span>
                    <span className="block text-sm text-white/85">{next.action === 'arrive' ? `Continue to ${dest.name}` : instruction(next, dest.name)}</span>
                  </>
                ) : <span className="block text-sm text-white/85">{status ?? `Showing ${dest.name}`}</span>}
              </span>
            </div>
            {status && route && <p className="mt-2 rounded-xl bg-white/90 px-3 py-2 text-xs text-ink shadow">{status}</p>}
          </div>
          <div className="absolute inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-20 mx-auto max-w-xl md:bottom-6">
            <div className="grid gap-2 rounded-2xl bg-white/95 p-3 text-ink shadow-2xl backdrop-blur">
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0">
                  <span className="block truncate font-bold">{dest.name}</span>
                  {dest.address && <span className="block truncate text-xs text-ink-muted">📍 {dest.address}</span>}
                  {route && <span className="block text-sm font-semibold text-acacia-700">{km(remaining ?? route.distance)}{route.duration ? ` · ${minutes((route.duration * (remaining ?? route.distance)) / Math.max(1, route.distance))}` : ' in a straight line'}</span>}
                  {route?.kind === 'STRAIGHT' && <span className="block text-xs text-ink-muted">{route.note}</span>}
                </span>
                <button type="button" onClick={stop} className="inline-flex min-h-10 shrink-0 items-center rounded-full bg-[#c0392b] px-4 text-sm font-bold text-white">End</button>
              </div>
              <div className="flex flex-wrap gap-2 text-sm">
                <span className="inline-flex overflow-hidden rounded-full border border-line">
                  {(['driving', 'walking'] as const).map((m) => (
                    <button key={m} type="button" aria-pressed={mode === m} onClick={() => { setMode(m); if (me) void plan(me, dest, m, true); }} className={`min-h-10 px-3 ${mode === m ? 'bg-[#06152a] text-white' : ''}`}>{m === 'driving' ? '🚗 Drive' : '🚶 Walk'}</button>
                  ))}
                </span>
                <button type="button" aria-pressed={voice} onClick={() => setVoice((v) => !v)} className={`min-h-10 rounded-full border px-3 ${voice ? 'border-[#d4a64a] bg-[#fff8e6]' : 'border-line'}`}>{voice ? '🔊 Voice on' : '🔇 Voice off'}</button>
                {me && <button type="button" onClick={() => { setFollow(true); mapRef.current?.easeTo({ center: me, zoom: 16.5, duration: 800 }); }} className="min-h-10 rounded-full border border-line px-3">◎ Recentre</button>}
                {!me && <button type="button" onClick={() => void begin(dest)} className="min-h-10 rounded-full bg-clay-400 px-3 font-bold text-acacia-700">📍 Use my location</button>}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
