/**
 * When the brand intro may play, kept apart from the component so it can be tested on its own.
 *
 * The boot script in BrandIntro decides before the first paint and leaves its decision in two places:
 * `data-intro="off"` on <html> (read by CSS) and `window.__enhIntro` (read by the component). The window
 * value matters because React wipes every attribute on <html> when it rebuilds the page after a hydration
 * failure, so the attribute alone cannot be trusted later on.
 */
export const INTRO_SEEN_KEY = 'enh-intro';
export const INTRO_TOTAL_MS = 3200;

export type IntroDecision = { play: boolean; at: number };

export type IntroEnvironment = {
  /** What the boot script decided, if it ran. */
  decision: IntroDecision | null | undefined;
  /** The `data-intro` attribute on <html>, if still there. */
  attribute: string | null;
  pathname: string;
  reducedMotion: boolean;
};

/** Every check made again by the component itself, so none depends on the <html> attribute surviving. */
export function introAllowed(env: IntroEnvironment): boolean {
  if (env.reducedMotion) return false;
  if (env.pathname === '/admin' || env.pathname.startsWith('/admin/')) return false;
  if (env.decision) return env.decision.play;
  return env.attribute !== 'off';
}

/**
 * What to show when React builds the intro in the browser instead of adopting the server's copy, which only
 * happens when it is rebuilding the page after a hydration failure (the root layout never mounts again on
 * navigation). The server's copy has already been on screen since the first paint, so the intro must not
 * start over: it fades out quickly if it was still running, and otherwise stays away.
 */
export function introAfterRebuild(env: IntroEnvironment, now: number): 'none' | 'fade' {
  if (!introAllowed(env) || !env.decision) return 'none';
  return now - env.decision.at < INTRO_TOTAL_MS ? 'fade' : 'none';
}
