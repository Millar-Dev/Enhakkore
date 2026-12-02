import type { StyleSpecification } from 'maplibre-gl';

/**
 * The Enhakkore globe look, shared by the Explore hero and place maps:
 * NASA night Earth from space, fading into dark street maps up close.
 */
export function globeStyle(origin: string): StyleSpecification {
  return {
    version: 8,
    projection: { type: 'globe' },
    sky: { 'sky-color': '#0b2a5c', 'horizon-color': '#3d7bd9', 'fog-color': '#0b2a5c', 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 4, 0.8, 6, 0] },
    sources: {
      earth: { type: 'raster', tiles: [`${origin}/media/globe/earth/{z}/{x}/{y}.jpg`], tileSize: 256, maxzoom: 3, attribution: 'Earth imagery: NASA Blue Marble &amp; Black Marble' },
      streets: {
        type: 'raster',
        tiles: ['a', 'b', 'c', 'd'].map((sub) => `https://${sub}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png`),
        tileSize: 256,
        minzoom: 4,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors © <a href="https://carto.com/attributions">CARTO</a>',
      },
      route: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    },
    layers: [
      { id: 'space', type: 'background', paint: { 'background-color': '#020a14' } },
      { id: 'earth', type: 'raster', source: 'earth', paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 4.5, 1, 6.5, 0], 'raster-fade-duration': 0, 'raster-brightness-min': 0.09, 'raster-contrast': 0.18, 'raster-saturation': 0.3 } },
      { id: 'streets', type: 'raster', source: 'streets', minzoom: 4, paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 4, 0, 6, 0.95] } },
      { id: 'route-glow', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffd27a', 'line-width': 10, 'line-opacity': 0.25, 'line-blur': 4 } },
      { id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#f4c95d', 'line-width': 4 } },
    ],
  } as StyleSpecification;
}

/** A gold pin element for markers. */
export function pinElement(label?: string) {
  const el = document.createElement('div');
  el.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;transform:translateY(-4px)"><div style="width:30px;height:30px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#d4a64a;border:3px solid #06152a;box-shadow:0 4px 14px rgba(0,0,0,.45)"></div>${label ? `<span style="margin-top:6px;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:2px 8px;border-radius:999px;background:#06152a;color:#fff;font:600 12px system-ui">${label.replace(/[<>&"]/g, '')}</span>` : ''}</div>`;
  return el;
}

/** The visitor's own position: a pulsing blue dot. */
export function meElement() {
  const el = document.createElement('div');
  el.innerHTML = '<span style="display:block;width:18px;height:18px;border-radius:50%;background:#3b82f6;border:3px solid #fff;box-shadow:0 0 0 6px rgba(59,130,246,.25)"></span>';
  return el;
}
