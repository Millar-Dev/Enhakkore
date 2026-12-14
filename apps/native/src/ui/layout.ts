import { layout } from '@enhakkore/design-tokens';
import { createContext, useContext } from 'react';

/**
 * The side padding of the screen a component sits in. A rail (chips, a card
 * carousel) reads it to bleed to the screen edge with a negative margin and
 * pad its content back in, so its first and last items are never cut off.
 */
export const GutterContext = createContext<number>(layout.gutter);

export function useGutter(): number {
  return useContext(GutterContext);
}

/** The gutter for a screen this wide: wider on tablets and the web. */
export function gutterFor(width: number): number {
  return width >= layout.breakpoint.wide ? layout.gutterWide : layout.gutter;
}
