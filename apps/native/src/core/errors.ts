import { ApiError } from '@enhakkore/api-client';
import { i18n } from './i18n';

/**
 * Turns any failure into text for the member, in their language. Known API
 * codes are translated; otherwise the server's own message is shown (it is in
 * English until the API learns the member's language), and as a last resort a
 * generic line. Codes like `error` or `conflict` are too broad to translate.
 */
const BROAD_CODES = new Set(['error', 'conflict', 'unprocessable']);

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    // Shown only if the member closed the code sheet: "Confirm your email" (approved wording, no new phrase).
    if (error.code === 'email_unconfirmed') return i18n.t('verifyEmail.title');
    if (!BROAD_CODES.has(error.code)) {
      const key = `errors.${error.code}`;
      if (i18n.exists(key)) return i18n.t(key);
    }
    if (error.message && !error.isNetwork) return error.message;
  }
  return i18n.t('errors.generic');
}

/** Field-level messages from a validation error, keyed by field name. */
export function fieldErrors(error: unknown): Record<string, string> {
  return error instanceof ApiError && error.fields ? error.fields : {};
}
