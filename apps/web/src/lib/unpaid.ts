import { askText, tell } from '@/components/ui/AskSheet';

/** The API asks for at least this many characters (UNPAID_REASON_MIN in cc/operations). */
export const UNPAID_REASON_MIN = 10;

/**
 * Confirming a booking or registration that has not been paid needs the
 * special permission bookings.confirm_unpaid and a written reason, which goes
 * into the audit log and to the finance team. Returns the reason, or null if
 * the person backed out.
 */
export async function askUnpaidReason(what: string, state = 'has not been paid'): Promise<string | null> {
  let initial = '';
  for (;;) {
    const answer = await askText(`${what} ${state}. Why are you confirming it now? This is recorded in the audit log and sent to finance.`, initial);
    if (answer === null) return null;
    const reason = answer.trim();
    if (reason.length >= UNPAID_REASON_MIN) return reason;
    initial = answer;
    if (!(await tell(`Please write a reason of at least ${UNPAID_REASON_MIN} characters.`))) return null;
  }
}
