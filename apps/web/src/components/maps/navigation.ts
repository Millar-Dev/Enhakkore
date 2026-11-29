import { api } from '@/lib/api';

/** A place someone wants to go to. */
export interface Destination { name: string; slug?: string; latitude: number; longitude: number; address?: string | null }

export interface Step { distance: number; road: string | null; action: string; direction: string | null; exit: number | null; at: [number, number] }
export interface Route { kind: 'ROAD' | 'STRAIGHT'; mode: 'driving' | 'walking'; distance: number; duration: number | null; line: [number, number][]; steps: Step[]; note: string }

export type LngLat = [number, number];

export async function fetchRoute(from: { lat: number; lng: number }, to: Destination, mode: 'driving' | 'walking') {
  return api.get<Route>(`/public/route?from=${from.lat.toFixed(5)},${from.lng.toFixed(5)}&to=${to.latitude},${to.longitude}&mode=${mode}`, { token: null });
}

/** Metres between two [lng, lat] points. */
export function metres(a: LngLat, b: LngLat) {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/** Rough distance from a point to the route line (to notice when someone has left it). */
export function offRoute(point: LngLat, line: LngLat[]) {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    // Project onto the segment in a flat local frame — accurate enough over a few hundred metres.
    const k = Math.cos(point[1] * (Math.PI / 180));
    const ax = a[0] * k, ay = a[1], bx = b[0] * k, by = b[1], px = point[0] * k, py = point[1];
    const dx = bx - ax, dy = by - ay;
    const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
    best = Math.min(best, metres(point, [(ax + t * dx) / k, ay + t * dy]));
  }
  return best;
}

export const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10_000 ? 0 : 1)} km` : `${Math.max(0, Math.round(m / 10) * 10)} m`);
export const minutes = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.max(1, Math.round(s / 60))} min`);

/** "Turn left onto Toure Drive", "Take the 2nd exit at the roundabout"… */
export function instruction(step: Step, destination?: string) {
  const dir = (step.direction ?? '').replace('slight ', 'slightly ').replace('sharp ', 'sharply ');
  const onto = step.road ? ` onto ${step.road}` : '';
  switch (step.action) {
    case 'depart': return step.road ? `Head off along ${step.road}` : 'Start along the highlighted route';
    case 'arrive': return destination ? `You have arrived at ${destination}` : 'You have arrived';
    case 'roundabout':
    case 'rotary':
    case 'exit roundabout': return step.exit ? `At the roundabout, take the ${ordinal(step.exit)} exit${onto}` : `Go round the roundabout${onto}`;
    case 'turn':
    case 'end of road': return dir === 'straight' ? `Continue straight${onto}` : dir === 'uturn' ? 'Make a U-turn' : `Turn ${dir}${onto}`;
    case 'fork': return `Keep ${dir.includes('left') ? 'left' : 'right'} at the fork${onto}`;
    case 'merge': return `Merge${dir ? ` ${dir}` : ''}${onto}`;
    case 'on ramp': return `Take the ramp${dir ? ` on the ${dir.replace('slightly ', '')}` : ''}${onto}`;
    case 'off ramp': return `Take the exit${dir ? ` on the ${dir.replace('slightly ', '')}` : ''}${onto}`;
    case 'new name':
    case 'continue': return `Continue${dir && dir !== 'straight' ? ` ${dir}` : ''}${onto}`;
    default: return `Continue${onto}`;
  }
}
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

/** An arrow for the instruction banner. */
export function arrow(step: Step | undefined) {
  if (!step) return '⬆️';
  if (step.action === 'arrive') return '🏁';
  if (step.action === 'roundabout' || step.action === 'rotary') return '🔄';
  const d = step.direction ?? '';
  if (d === 'uturn') return '↩️';
  if (d.includes('left')) return d.includes('slight') ? '↖️' : '⬅️';
  if (d.includes('right')) return d.includes('slight') ? '↗️' : '➡️';
  return '⬆️';
}

/** How the page asks the Explore hero globe to start directions. */
export const DIRECTIONS_EVENT = 'enh:directions';
export function requestDirections(destination: Destination) {
  const w = window as unknown as { __enhExploreNav?: boolean };
  if (w.__enhExploreNav) {
    window.dispatchEvent(new CustomEvent<Destination>(DIRECTIONS_EVENT, { detail: destination }));
    return true;
  }
  return false;
}
