/**
 * Step-up for sensitive account changes (turning on two-factor sign-in,
 * signing other devices out). The API answers `403 reauth_required` unless
 * this session is a full sign-in from the last 10 minutes or the request
 * carries an `X-Reauth` token from POST /auth/reauth.
 *
 * `stepUp` runs the request; on `reauth_required` it asks the person for
 * their password (and, when the server says two-factor is on, the 6-digit
 * code, exactly as the password-change screen does), gets a step-up token and
 * retries once with it. The token is kept in memory only, until it expires,
 * so turning 2FA on (setup, then enable) asks once.
 *
 * Shared by the website and the phone app. Pure on purpose (no React, no
 * fetch): each client passes in its own sheet and API call, so the flow is
 * unit-tested on its own (packages/shared/tests/stepUp.test.ts).
 */

export interface StepUpAnswer {
  password: string;
  code?: string;
}

export interface StepUpPrompt {
  /** The server said two-factor is on: show the code field. */
  needsCode: boolean;
  /** What went wrong with the last try (wrong password, wrong code), if anything. */
  problem: string | null;
}

export interface StepUpDeps {
  /** Shows the sheet. Resolves null when the person cancels. */
  ask: (prompt: StepUpPrompt) => Promise<StepUpAnswer | null>;
  /** POST /auth/reauth. Resolves the token, or throws the API error. */
  confirm: (answer: StepUpAnswer) => Promise<{ reauthToken: string; expiresAt: string }>;
  now?: () => number;
}

/** Thrown when the person closes the sheet instead of confirming. */
export class StepUpCancelled extends Error {
  readonly code = 'reauth_cancelled';
  constructor() {
    super('Not confirmed.');
  }
}

type Coded = { code?: unknown; message?: unknown };
const codeOf = (error: unknown) => (error && typeof error === 'object' ? String((error as Coded).code ?? '') : '');
const messageOf = (error: unknown) => (error && typeof error === 'object' && typeof (error as Coded).message === 'string' ? ((error as Coded).message as string) : 'That did not work. Try again.');

export const isReauthRequired = (error: unknown) => codeOf(error) === 'reauth_required';

/** A minute's margin so a token is never sent just as it expires. */
const MARGIN_MS = 60_000;
let held: { token: string; expiresAt: number } | null = null;

/** Forget the step-up token (sign-out, or tests). */
export function forgetStepUp() {
  held = null;
}

export type StepUpHeaders = Record<string, string> | undefined;

export async function stepUp<T>(run: (headers: StepUpHeaders) => Promise<T>, deps: StepUpDeps): Promise<T> {
  const now = deps.now ?? Date.now;
  const fresh = held && held.expiresAt - MARGIN_MS > now() ? held : null;
  try {
    return await run(fresh ? { 'X-Reauth': fresh.token } : undefined);
  } catch (error) {
    if (!isReauthRequired(error)) throw error;
    held = null;
  }

  let needsCode = false;
  let problem: string | null = null;
  let token = '';
  while (!token) {
    const answer = await deps.ask({ needsCode, problem });
    if (!answer || !answer.password) throw new StepUpCancelled();
    try {
      const result = await deps.confirm(answer.code?.trim() ? { password: answer.password, code: answer.code.trim() } : { password: answer.password });
      const expiresAt = Date.parse(result.expiresAt);
      token = result.reauthToken;
      held = { token, expiresAt: Number.isFinite(expiresAt) ? expiresAt : now() + 10 * 60_000 };
    } catch (error) {
      const code = codeOf(error);
      // Too many tries is final: show it rather than asking again.
      if (code === 'rate_limited') throw error;
      if (code === 'two_factor_required') {
        needsCode = true;
        problem = null;
      } else {
        if (code === 'two_factor_invalid') needsCode = true;
        problem = messageOf(error);
      }
    }
  }
  return run({ 'X-Reauth': token });
}
