import { ApiError } from '@enhakkore/api-client';
import { errorMessage } from '@/core/errors';
import { i18n } from '@/core/i18n';

/** What the sign-in screen should do after a failed attempt. */
export type SignInOutcome = { kind: 'needsCode' } | { kind: 'error'; message: string };

export function signInFailure(error: unknown, codeShown: boolean): SignInOutcome {
  if (error instanceof ApiError) {
    if (error.code === 'two_factor_required') {
      return codeShown ? { kind: 'error', message: i18n.t('errors.two_factor_invalid') } : { kind: 'needsCode' };
    }
    if (error.code === 'two_factor_invalid') return { kind: 'error', message: i18n.t('errors.two_factor_invalid') };
    if (error.status === 429) return { kind: 'error', message: i18n.t('errors.rate_limited') };
    // Any other 401 here means the email and password did not match.
    if (error.status === 401) return { kind: 'error', message: i18n.t('errors.badCredentials') };
  }
  return { kind: 'error', message: errorMessage(error) };
}
