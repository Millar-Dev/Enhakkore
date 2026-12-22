'use client';

import { hasSettled, springs, stepSpring, type Motion } from '@enhakkore/design-tokens/redesign';
import { useEffect, useLayoutEffect, useState } from 'react';

/** Runs before paint in the browser and stays quiet on the server. */
export const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect;

const QUERY = '(prefers-reduced-motion: reduce)';
export const lessMotion = () => typeof matchMedia !== 'undefined' && matchMedia(QUERY).matches;

/**
 * Moves one number. Whatever it is doing, `to` sends it somewhere else from
 * where it is, at the speed it has, and `hold` stops it under a finger.
 * With reduced motion it goes straight to the end.
 */
export class Spring {
  private at: Motion = { x: 0, v: 0 };
  private target = 0;
  private frame = 0;
  private done?: () => void;

  constructor(private draw: (x: number) => void, private kind: { stiffness: number; damping: number } = springs.sheet) {}

  get value() { return this.at.x; }
  get moving() { return this.frame !== 0; }

  set(x: number) {
    this.hold();
    this.at = { x, v: 0 };
    this.target = x;
    this.draw(x);
  }

  hold() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.done = undefined;
    this.at = { x: this.at.x, v: 0 };
  }

  to(target: number, { speed, done }: { speed?: number; done?: () => void } = {}) {
    this.target = target;
    this.done = done;
    if (speed !== undefined) this.at = { x: this.at.x, v: speed };
    if (lessMotion()) {
      this.set(target);
      done?.();
      return;
    }
    if (this.frame) return;
    let before = performance.now();
    const tick = (now: number) => {
      this.at = stepSpring(this.at, this.target, Math.max(0, now - before) / 1000, this.kind);
      before = now;
      if (hasSettled(this.at, this.target)) {
        const finished = this.done;
        this.set(this.target);
        finished?.();
        return;
      }
      this.draw(this.at.x);
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }
}

/** One spring for the life of a component. `draw` should write to the page, not to React state. */
export function useSpring(draw: (x: number) => void, kind?: { stiffness: number; damping: number }) {
  const [spring] = useState(() => new Spring(draw, kind));
  useEffect(() => () => spring.hold(), [spring]);
  return spring;
}
