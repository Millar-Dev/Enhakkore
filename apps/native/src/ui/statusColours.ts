import type { Theme } from './theme';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'muted';

/** The fill and the words of a small status label. Green, amber and red keep their meaning in every theme. */
export function statusColours(t: Theme, tone: StatusTone): { bg: string; fg: string } {
  if (tone === 'muted') return { bg: t.colors.surfaceRaised, fg: t.colors.textMuted };
  return { bg: t.colors[`${tone}Surface`], fg: t.colors[tone] };
}
