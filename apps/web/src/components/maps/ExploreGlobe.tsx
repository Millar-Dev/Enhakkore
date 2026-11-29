'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import { api } from '@/lib/api';
import { globeStyle, pinElement } from './globeStyle';

interface Spot { slug: string; name: string; image: string | null; category: string | null; where: string; latitude: number; longitude: number; rating: { average: number; count: number } | null; verified: boolean }

const SPIN_MS = 6000;
const CARD_MS = 4000;

/**
 * The Explore hero: the Enhakkore globe turning slowly, no text. Every few
 * seconds it flies down to a trending place, shows its card for four seconds,
 * zooms back out and turns on to the next. It is part of the page, so it
 * scrolls away normally, and it stops working when off screen.
 */
export function ExploreGlobe() {
  const box = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [cardOn, setCardOn] = useState(false);
  const [ready, setReady] = useState(false);
  const [fallback, setFallback] = useState(false);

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

    const turn = () => {
      if (!disposed && map && spinning && visible && !reduce && !map.isMoving()) {
        const c = map.getCenter();
        map.setCenter([c.lng + 0.06, c.lat]);
      }
      frame = requestAnimationFrame(turn);
    };

    async function tour() {
      while (!disposed) {
        await wait(SPIN_MS);
        if (disposed || !map || !spots.length) continue;
        if (!visible) continue;
        const next = spots[index++ % spots.length]!;
        spinning = false;
        const maplibre = await import('maplibre-gl');
        map.flyTo({ center: [next.longitude, next.latitude], zoom: 14.5, pitch: 40, speed: 0.75, curve: 1.7, essential: true });
        await settle();
        if (disposed) return;
        marker?.remove();
        marker = new maplibre.Marker({ element: pinElement(), anchor: 'bottom' }).setLngLat([next.longitude, next.latitude]).addTo(map);
        setSpot(next);
        setCardOn(true);
        await wait(CARD_MS);
        setCardOn(false);
        marker?.remove();
        if (disposed || !map) return;
        map.flyTo({ center: [next.longitude, next.latitude - 8], zoom: 1.6, pitch: 0, speed: 0.8, curve: 1.5, essential: true });
        await settle();
        spinning = true;
      }
    }

    const start = async () => {
      const [maplibre, data] = await Promise.all([import('maplibre-gl'), api.get<{ items: Spot[] }>('/public/explore/spotlight', { token: null }).catch(() => ({ items: [] as Spot[] }))]);
      if (disposed || !box.current) return;
      spots = data.items;
      try {
        map = new maplibre.Map({
          container: box.current,
          style: globeStyle(window.location.origin),
          center: [35, -2],
          zoom: window.innerWidth < 640 ? 1.1 : 1.6,
          interactive: false,
          attributionControl: { compact: true },
          pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
          fadeDuration: 0,
        });
      } catch {
        setFallback(true);
        return;
      }
      map.on('load', () => setReady(true));
      frame = requestAnimationFrame(turn);
      if (!reduce) void tour();
    };

    // Start when it comes into view; pause the animation whenever it is off screen.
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
    };
  }, []);

  return (
    <section aria-label="Trending places on the globe" className="relative h-[62svh] min-h-[22rem] w-full overflow-hidden bg-[radial-gradient(circle_at_50%_45%,#0b2342,#020a14_70%)] md:h-[72vh]">
      {!fallback && <div ref={box} className="absolute inset-0" aria-hidden />}
      <div className={`pointer-events-none absolute inset-0 transition-opacity duration-1000 ${ready ? 'opacity-0' : 'opacity-100'}`}>
        <div className="absolute left-1/2 top-1/2 h-56 w-56 -translate-x-1/2 -translate-y-1/2 animate-pulse rounded-full bg-[radial-gradient(circle_at_35%_35%,#1d3f8f,#06152a)] shadow-[0_0_80px_rgba(212,166,74,0.25)] md:h-80 md:w-80" />
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#06152a] to-transparent" />
      {spot && (
        <Link
          href={`/explore/${spot.slug}`}
          aria-live="polite"
          className={`absolute bottom-6 left-1/2 z-10 flex w-[min(92vw,26rem)] -translate-x-1/2 items-center gap-3 rounded-2xl bg-white/95 p-2.5 text-ink shadow-2xl ring-1 ring-black/5 backdrop-blur transition-all duration-500 ${cardOn ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-4 opacity-0'}`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {spot.image ? <img src={spot.image} alt="" className="h-20 w-24 shrink-0 rounded-xl object-cover" /> : <span className="flex h-20 w-24 shrink-0 items-center justify-center rounded-xl bg-[#06152a] text-2xl" aria-hidden>📍</span>}
          <span className="min-w-0 flex-1">
            <span className="block text-[0.6875rem] font-bold uppercase tracking-wider text-[#b8862b]">Trending{spot.category ? ` · ${spot.category}` : ''}</span>
            <span className="block truncate text-base font-bold">{spot.name}</span>
            <span className="block truncate text-xs text-ink-muted">📍 {spot.where}</span>
            <span className="mt-0.5 block text-xs text-ink-soft">{spot.rating ? `★ ${spot.rating.average.toFixed(1)} (${spot.rating.count})` : spot.verified ? '✓ Verified by Enhakkore' : 'View details'}</span>
          </span>
          <span className="shrink-0 text-xl text-ink-faint" aria-hidden>›</span>
        </Link>
      )}
    </section>
  );
}
