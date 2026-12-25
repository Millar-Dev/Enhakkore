import { Router } from 'express';
import { z } from 'zod';
import { ApiError, route } from '../lib/http';
import { actionLimiter } from '../middleware/rateLimits';
import { prisma } from '../lib/prisma';
import { freshness, popularityScores } from '../services/popularity';

/**
 * Map features for the Enhakkore globe: the trending places shown on the
 * Explore globe, and directions to a place.
 */
export const mapsPublic = Router();

/** Trending places that have a map pin, for the Explore globe's spotlight cards. Real counts only. */
mapsPublic.get(
  '/explore/spotlight',
  route(async (_req, res) => {
    const places = await prisma.place.findMany({
      where: { status: 'PUBLISHED', isDemo: false, latitude: { not: null }, longitude: { not: null } },
      include: { city: { select: { name: true } }, country: { select: { name: true } }, category: { select: { name: true } }, reviews: { where: { status: 'PUBLISHED' }, select: { rating: true } } },
      take: 300,
    });
    const scores = await popularityScores('PLACE', places.map((p) => p.id));
    const ranked = places
      .map((p) => ({ p, score: (scores.get(p.id) ?? 0) + freshness(p.publishedAt) + (p.featured ? 2 : 0) + (p.coverImage ? 1 : 0) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);
    res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');
    res.json({
      items: ranked.map(({ p }) => ({
        slug: p.slug,
        name: p.name,
        image: p.coverImage,
        category: p.category?.name ?? null,
        where: [p.area, p.city?.name, p.country?.name].filter(Boolean).join(', '),
        latitude: p.latitude,
        longitude: p.longitude,
        rating: p.reviews.length ? { average: Math.round((p.reviews.reduce((s, r) => s + r.rating, 0) / p.reviews.length) * 10) / 10, count: p.reviews.length } : null,
        verified: p.infoSource === 'VERIFIED',
      })),
    });
  }),
);

const ROUTER = process.env.ROUTING_URL || 'https://router.project-osrm.org';
const cache = new Map<string, { at: number; body: unknown }>();
const haversine = (a: [number, number], b: [number, number]) => {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
};

/**
 * Directions from the visitor's position to a place, drawn on the Enhakkore
 * map. Uses an OpenStreetMap road router; if it cannot answer, the straight
 * line and distance are returned and labelled as such — never a made-up road.
 * The visitor's position is used for this request only and not stored.
 */
mapsPublic.get(
  '/route',
  // Each answer asks a free public road router: a fair share per connection.
  actionLimiter(60_000, 30, 'Too many directions requests from this connection. Please wait a minute.'),
  route(async (req, res) => {
    const coord = z.string().regex(/^-?\d{1,2}(\.\d+)?,-?\d{1,3}(\.\d+)?$/);
    const input = z.object({ from: coord, to: coord, mode: z.enum(['driving', 'walking']).default('driving') }).parse(req.query);
    const [fromLat, fromLng] = input.from.split(',').map(Number) as [number, number];
    const [toLat, toLng] = input.to.split(',').map(Number) as [number, number];
    if (Math.abs(fromLat) > 90 || Math.abs(toLat) > 90 || Math.abs(fromLng) > 180 || Math.abs(toLng) > 180) throw ApiError.badRequest('Those coordinates are not on the map.');
    const round = (n: number) => n.toFixed(4); // ~10 m: enough for directions, nothing more precise is kept
    const key = `${input.mode}|${round(fromLat)},${round(fromLng)}|${round(toLat)},${round(toLng)}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return res.json(hit.body);
    const straight = haversine([fromLng, fromLat], [toLng, toLat]);
    let body: unknown;
    try {
      const profile = input.mode === 'walking' ? 'foot' : 'driving';
      const url = `${ROUTER}/route/v1/${profile}/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson&steps=true`;
      const response = await fetch(url, { headers: { 'User-Agent': 'Enhakkore-Directions/1.0 (+https://enhakkore-one.vercel.app)' }, signal: AbortSignal.timeout(12_000) });
      if (!response.ok) throw new Error(String(response.status));
      const data = (await response.json()) as { code: string; routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] }; legs: { steps: { distance: number; duration: number; name: string; maneuver: { type: string; modifier?: string; location: [number, number]; exit?: number } }[] }[] }[] };
      const best = data.routes?.[0];
      if (data.code !== 'Ok' || !best) throw new Error(data.code);
      body = {
        kind: 'ROAD',
        mode: input.mode,
        distance: Math.round(best.distance),
        // Walking speed is estimated at 4.8 km/h when the router gives a car profile.
        duration: Math.round(input.mode === 'walking' ? best.distance / 1.33 : best.duration),
        line: best.geometry.coordinates,
        steps: best.legs[0]!.steps.slice(0, 120).map((s) => ({ distance: Math.round(s.distance), road: s.name || null, action: s.maneuver.type, direction: s.maneuver.modifier ?? null, exit: s.maneuver.exit ?? null, at: s.maneuver.location })),
        note: 'Route from OpenStreetMap road data. Check signs and local conditions as you go.',
      };
    } catch {
      body = { kind: 'STRAIGHT', mode: input.mode, distance: Math.round(straight), duration: null, line: [[fromLng, fromLat], [toLng, toLat]], steps: [{ distance: Math.round(straight), road: null, action: 'depart', direction: null, exit: null, at: [fromLng, fromLat] }, { distance: 0, road: null, action: 'arrive', direction: null, exit: null, at: [toLng, toLat] }], note: 'Road directions are not available right now, so this shows the straight line and distance.' };
    }
    cache.set(key, { at: Date.now(), body });
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
    res.json(body);
  }),
);
