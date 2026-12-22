import { springs } from './tokens';
import type { RedesignIcon } from './icons';

/**
 * How the redesigned parts behave, shared by the website and the app so both
 * answer the same way. Plain functions only: no React, no network, no storage.
 */

/* ------------------------------ Navigation ------------------------------- */

export interface Destination {
  key: 'explore' | 'experiences' | 'chats' | 'travel' | 'impact' | 'predictions';
  label: string;
  icon: RedesignIcon;
}

/** The six main destinations, always separate and in this order. Travel is its own, never part of Explore. */
export const destinations: readonly Destination[] = [
  { key: 'explore', label: 'Explore', icon: 'compass' },
  { key: 'experiences', label: 'Experiences', icon: 'storefront' },
  { key: 'chats', label: 'Chats', icon: 'messages-square' },
  { key: 'travel', label: 'Travel', icon: 'plane' },
  { key: 'impact', label: 'Impact', icon: 'hand-heart' },
  { key: 'predictions', label: 'Predictions', icon: 'chart-up' },
];

/** The place to move to for a key press in a row of tabs, or null when the key means nothing here. */
export function moveInRow(key: string, index: number, length: number, rtl = false): number | null {
  if (length < 1) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return length - 1;
  const step = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0;
  return step ? (index + (rtl ? -step : step) + length) % length : null;
}

/* -------------------------------- People --------------------------------- */

export interface Person {
  id: string;
  name: string;
  photo?: string | null;
  /** The person looking. Their own face goes first. */
  me?: boolean;
}

/** Who is looking. A visitor is signed out and only ever sees how many. */
export type Viewer = 'member' | 'visitor';

export interface PeopleSummary {
  faces: Person[];
  /** How many there are beyond the faces drawn. */
  more: number;
  total: number;
}

/**
 * What an avatar stack may draw.
 *
 * `people` must already be the list the SERVER allows this viewer to see:
 * hidden profiles, blocked people, age safety and an organiser's hidden guest
 * list are decided there, never here. This adds one last guard: a visitor gets
 * no faces and no names, even if a list is passed by mistake.
 *
 * The count is never made up. It is the server's `total`, or the list itself
 * when that is longer.
 */
export function summarisePeople({ people = [], total, viewer, max = 3 }: { people?: readonly Person[]; total?: number; viewer: Viewer; max?: number }): PeopleSummary {
  const given = Number.isFinite(total) ? Math.max(0, Math.floor(total as number)) : 0;
  const all = Math.max(given, people.length);
  if (viewer !== 'member') return { faces: [], more: 0, total: all };
  const faces = [...people].sort((a, b) => Number(!!b.me) - Number(!!a.me)).slice(0, Math.max(0, max));
  return { faces, more: all - faces.length, total: all };
}

/** "Amina, Juma and 10 others". Empty when there are no faces, so a visitor never gets a name. */
export function namePeople({ faces, more }: PeopleSummary, words = { you: 'You', and: 'and', other: 'other', others: 'others' }): string {
  if (!faces.length) return '';
  const names = faces.map((p) => (p.me ? words.you : p.name));
  if (more > 0) names.push(`${compactCount(more)} ${more === 1 ? words.other : words.others}`);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} ${words.and} ${names[names.length - 1]}` : (names[0] ?? '');
}

/** 1 to 999 as they are, then 1.2K, 12K, 1.2M. Rounds down, so a count is never overstated. */
export function compactCount(n: number): string {
  const v = Math.max(0, Math.floor(n));
  if (v < 1000) return String(v);
  const [unit, letter] = v < 1e6 ? [1e3, 'K'] : [1e6, 'M'];
  const x = v / unit;
  return `${x < 10 ? Math.floor(x * 10) / 10 : Math.floor(x)}${letter}`;
}

/** Unread counts on icons and tabs: nothing at 0, then 1 to 99, then 99+. */
export function badgeCount(n?: number | null): string {
  return !n || n < 1 ? '' : n > 99 ? '99+' : String(Math.floor(n));
}

/** Letters for someone without a photo: "Amina Juma" is AJ, "@kade" is K. */
export function initials(name: string): string {
  const words = name.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+/u, '')).filter(Boolean);
  const pick = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return pick.map((w) => Array.from(w)[0]).join('').toUpperCase();
}

/* -------------------------------- Motion --------------------------------- */

export interface Motion {
  /** Where it is. */
  x: number;
  /** How fast it is moving, per second. */
  v: number;
}

/**
 * One step of a spring. Position and speed carry over from step to step, so a
 * moving part can be caught, reversed or sent elsewhere without a jump.
 */
export function stepSpring({ x, v }: Motion, target: number, seconds: number, { stiffness, damping }: { stiffness: number; damping: number } = springs.sheet): Motion {
  const steps = Math.max(1, Math.ceil(Math.min(seconds, 0.064) / 0.004));
  const h = Math.min(seconds, 0.064) / steps;
  for (let i = 0; i < steps; i++) {
    v += (-stiffness * (x - target) - damping * v) * h;
    x += v * h;
  }
  return { x, v };
}

/** True once a spring has arrived. `unit` is the size of a movement nobody can see. */
export function hasSettled({ x, v }: Motion, target: number, unit = 0.5): boolean {
  return Math.abs(x - target) < unit && Math.abs(v) < unit * 20;
}

/** Pulling past an edge moves less and less, up to `limit`. */
export function rubberBand(distance: number, limit = 120): number {
  'worklet';
  const d = Math.abs(distance);
  return Math.sign(distance) * limit * (1 - 1 / ((d * 0.55) / limit + 1));
}

/**
 * Whether letting go of a sheet should close it: from where it would coast to,
 * so a short quick flick closes and a slow long drag can still be taken back.
 */
export function closesOnRelease(dragged: number, speed: number, height: number): boolean {
  'worklet';
  return dragged > 0 && dragged + speed * 0.18 > height * 0.5;
}

/* -------------------------------- Search --------------------------------- */

export interface LiveSearch {
  /** Call on every change. Waits for a pause in typing. */
  type(text: string): void;
  /** Call on Enter: searches at once. */
  now(text: string): void;
  /** Call when the field goes away. */
  stop(): void;
}

/**
 * Search as you type, without a request per letter and without old answers
 * replacing new ones. `run` gets an AbortSignal: it is aborted as soon as a newer
 * search starts, so pass it to fetch and ignore the answer if it is aborted.
 */
export function liveSearch(run: (text: string, signal: AbortSignal) => void, wait = 300): LiveSearch {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let open: AbortController | undefined;
  let last: string | undefined;
  const go = (text: string) => {
    clearTimeout(timer);
    const q = text.trim();
    if (q === last) return;
    last = q;
    open?.abort();
    open = new AbortController();
    run(q, open.signal);
  };
  return {
    type(text) {
      clearTimeout(timer);
      if (text.trim()) timer = setTimeout(() => go(text), wait);
      else go('');
    },
    now: go,
    stop() {
      clearTimeout(timer);
      open?.abort();
    },
  };
}
