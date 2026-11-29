'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';

/** Street map style used for pins and directions (same provider as the globe's close-up layer). */
export const STREET_STYLE = {
  version: 8 as const,
  sources: {
    streets: { type: 'raster' as const, tiles: ['a', 'b', 'c', 'd'].map((s) => `https://${s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png`), tileSize: 256, attribution: '© OpenStreetMap contributors © CARTO' },
  },
  layers: [{ id: 'streets', type: 'raster' as const, source: 'streets' }],
};

/**
 * A small map for setting a place's exact pin: tap the map or drag the pin.
 * Loads the map library only when shown.
 */
export function PinPicker({ latitude, longitude, onChange, height = 260 }: { latitude: number | null; longitude: number | null; onChange: (lat: number, lng: number) => void; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const change = useRef(onChange);
  change.current = onChange;

  useEffect(() => {
    let cancelled = false;
    void import('maplibre-gl').then((maplibre) => {
      if (cancelled || !box.current) return;
      const center: [number, number] = longitude != null && latitude != null ? [longitude, latitude] : [39.2083, -6.7924];
      const m = new maplibre.Map({ container: box.current, style: STREET_STYLE, center, zoom: latitude != null ? 16 : 11, attributionControl: { compact: true } });
      m.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
      const pin = new maplibre.Marker({ color: '#d4a64a', draggable: true }).setLngLat(center);
      if (latitude != null) pin.addTo(m);
      pin.on('dragend', () => {
        const p = pin.getLngLat();
        change.current(Math.round(p.lat * 1e6) / 1e6, Math.round(p.lng * 1e6) / 1e6);
      });
      m.on('click', (event) => {
        pin.setLngLat(event.lngLat).addTo(m);
        change.current(Math.round(event.lngLat.lat * 1e6) / 1e6, Math.round(event.lngLat.lng * 1e6) / 1e6);
      });
      map.current = m;
      marker.current = pin;
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A pin set from outside (pasted link) moves the map there.
  useEffect(() => {
    if (!map.current || !marker.current || latitude == null || longitude == null) return;
    marker.current.setLngLat([longitude, latitude]).addTo(map.current);
    map.current.flyTo({ center: [longitude, latitude], zoom: Math.max(map.current.getZoom(), 16), speed: 1.4 });
  }, [latitude, longitude]);

  return <div ref={box} className="w-full overflow-hidden rounded-xl border border-line" style={{ height }} role="application" aria-label="Map: tap to set the pin, or drag it" />;
}
