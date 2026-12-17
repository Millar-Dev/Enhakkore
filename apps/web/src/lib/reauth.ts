/**
 * "Confirm it's you" (step-up) for sensitive team actions.
 *
 * The API refuses some changes (roles, team accounts, password links, resetting
 * someone's two-factor, suspending a team account, some report actions) with
 * 403 `reauth_required` unless the person signed in within the last 10 minutes
 * or sends an `X-Reauth` token from POST /auth/reauth. This module:
 *  - keeps that short-lived token in memory only (never in storage), tied to
 *    the sign-in it was issued for, so signing out or switching account drops it;
 *  - lets `api.ts` ask the mounted sheet (ReauthSheetHost) to confirm, sharing
 *    one sheet between requests that are refused at the same moment.
 */

interface Held {
  token: string;
  expiresAt: number;
  /** Fingerprint of the sign-in token the step-up token belongs to. */
  session: string;
}

let held: Held | null = null;

/** A short fingerprint of the sign-in token (not the token itself). */
export function sessionKey(token: string | null): string {
  if (!token) return '';
  let h = 0;
  for (let i = 0; i < token.length; i++) h = (h * 31 + token.charCodeAt(i)) | 0;
  return `${token.length}:${h}`;
}

/** The step-up token to send with a request, if one is held for this sign-in and still valid. */
export function heldReauthToken(sessionToken: string | null): string | null {
  if (!held) return null;
  // A little margin so a token is never sent in its final seconds.
  if (held.session !== sessionKey(sessionToken) || held.expiresAt - 15_000 <= Date.now()) {
    held = null;
    return null;
  }
  return held.token;
}

export function holdReauthToken(token: string, expiresAt: string, sessionToken: string | null) {
  const at = Date.parse(expiresAt);
  held = { token, expiresAt: Number.isFinite(at) ? at : Date.now() + 10 * 60 * 1000, session: sessionKey(sessionToken) };
}

export function clearReauthToken() {
  held = null;
}

/* ------------------------------ asking the sheet ------------------------------ */

type Asker = () => Promise<boolean>;
let asker: Asker | null = null;
let pending: Promise<boolean> | null = null;

/** Registered by ReauthSheetHost while it is mounted. */
export function registerReauthAsker(fn: Asker | null) {
  asker = fn;
}

/**
 * Shows the "Confirm it's you" sheet and resolves true once the person has
 * confirmed (a step-up token is then held), false if they cancel or no sheet
 * is mounted. Simultaneous callers share one sheet.
 */
export function askReauth(): Promise<boolean> {
  if (typeof window === 'undefined' || !asker) return Promise.resolve(false);
  if (!pending) {
    pending = asker().finally(() => {
      pending = null;
    });
  }
  return pending;
}
