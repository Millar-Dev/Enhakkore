import { currencyDef } from '@enhakkore/shared';
import { env } from '../../env';
import { ApiError } from '../../lib/http';
import type { ChargeResult, PaymentGateway } from './types';

/**
 * The one rule every payment path goes through: a SIMULATED result (from a
 * gateway that moves no real money) must never confirm a booking, record a
 * successful donation, earn commission or change an impact total in
 * production.
 *
 * Simulation is allowed only outside production, and only when the process is
 * running as `development` or `test` (NODE_ENV, trimmed, any case), or someone
 * explicitly opted in with ALLOW_SIMULATED_PAYMENTS=true (e.g. a staging demo).
 * An unset or unrecognised NODE_ENV refuses unless that opt-in is given. ALLOW_SIMULATED_PAYMENTS
 * =false turns it off anywhere. Production ignores both: there is no switch
 * that lets the simulator settle money there.
 */

/** Largest contribution, in minor units, accepted in one go (checkout add-on or standalone gift). */
export const MAX_CONTRIBUTION = 10_000_000;

/**
 * Largest single payment, in minor units, the team may record by hand (a
 * transfer or cash they checked). Also never more than the amount due on the
 * booking or registration it is recorded against.
 */
export const MAX_MANUAL_PAYMENT = 1_000_000_000;

/**
 * An amount sent in minor units must say its currency, and it must be the
 * booking's own: amounts are never converted.
 *
 * App versions and open pages from before this rule sent the number exactly as
 * typed, with no currency. In shillings that is the right amount, so it is still
 * accepted. In a currency with cents "250" would be recorded as 2.50, so it is
 * refused, before anything is saved, with a message those versions show as it is.
 */
export function assertAmountCurrency(sent: string | undefined, currency: string) {
  if (sent && sent.toUpperCase() !== currency.toUpperCase()) {
    throw ApiError.unprocessable(`This booking is in ${currency}. Enter the amount in ${currency}. Nothing has been saved.`, 'currency_mismatch');
  }
  if (!sent && currencyDef(currency).decimals > 0) {
    throw ApiError.unprocessable(`This version cannot send ${currency} amounts correctly. Nothing has been saved. Please update the app, or refresh the page, and try again.`, 'currency_required');
  }
}

/**
 * Impact project statuses that take contributions (checkout add-ons and
 * standalone gifts). DRAFT and PAUSED are not public or not open; FUNDED and
 * COMPLETED projects are finished and must not keep collecting money.
 */
export const OPEN_PROJECT_STATUSES: readonly string[] = ['ACTIVE'];

export function projectAcceptsContributions<T extends { status: string }>(project: T | null | undefined): project is T {
  return !!project && OPEN_PROJECT_STATUSES.includes(project.status);
}

let override: boolean | null = null;

/**
 * Tests use this to run the API under production payment rules without
 * changing NODE_ENV for the whole process. `true` can never enable simulation
 * in production; `null` restores the default.
 */
export function setSimulatedPaymentsOverride(value: boolean | null) {
  override = value;
}

/**
 * NODE_ENV as this policy reads it: trimmed and lower-cased, so `Production`,
 * ` PRODUCTION ` and `production` all count as production. `null` when unset or
 * blank. Read straight from the process rather than `env.nodeEnv`, which
 * defaults an unset NODE_ENV to `development` — fine for logging and rate
 * limits, but too permissive for deciding whether fake money may settle.
 */
function normalizedNodeEnv(): string | null {
  const value = process.env.NODE_ENV?.trim().toLowerCase();
  return value ? value : null;
}

/** Production as far as payments are concerned (case- and whitespace-insensitive). */
export function isProductionForPayments(): boolean {
  return env.isProduction || normalizedNodeEnv() === 'production';
}

export function simulatedPaymentsAllowed(): boolean {
  if (isProductionForPayments()) return false;
  if (override !== null) return override;
  const flag = process.env.ALLOW_SIMULATED_PAYMENTS?.trim().toLowerCase();
  if (flag === 'false' || flag === '0') return false;
  if (flag === 'true' || flag === '1') return true;
  // Fail closed: only a recognised development or test process simulates by
  // default. Unset, blank, `staging`, `prod`, typos… need the explicit opt-in.
  const nodeEnv = normalizedNodeEnv();
  return nodeEnv === 'development' || nodeEnv === 'test';
}

/** True when this gateway may be used to take money (or simulate it) right now. */
export function gatewayUsable(gateway: PaymentGateway): boolean {
  return gateway.isLive || simulatedPaymentsAllowed();
}

/**
 * Refuses up front, before any seat is held or record created, when the only
 * gateway available is a simulator that may not settle anything here.
 */
export function assertGatewayUsable(gateway: PaymentGateway, what: 'booking' | 'donation') {
  if (gatewayUsable(gateway)) return;
  throw new ApiError(
    503,
    what === 'booking'
      ? 'Online payment is not available yet. Apply for this trip and pay by one of the listed methods, then upload your receipt — the team confirms your place once the payment is verified.'
      : 'Online contributions are not available yet. Please give by one of the listed transfer methods; the team records your contribution once it has arrived.',
    'payments_unavailable',
  );
}

/**
 * Whether a charge result may be treated as settled money. A real gateway's
 * SUCCEEDED counts; a simulated one counts only where simulation is allowed.
 */
export function chargeSettles(gateway: PaymentGateway, result: ChargeResult): boolean {
  if (result.status !== 'SUCCEEDED') return false;
  if (gateway.isLive && !result.simulated) return true;
  return simulatedPaymentsAllowed();
}

/**
 * Whether a stored payment may be refunded through `gateway`: only the gateway
 * that took it, and a simulated payment only where simulation is allowed.
 * Manual (receipt / transfer) payments are never "refunded" by a gateway — a
 * person in finance has to send the money back.
 */
export function refundableThroughGateway(
  gateway: PaymentGateway,
  payment: { provider: string; simulated: boolean; providerRef: string | null },
): boolean {
  if (!payment.providerRef) return false;
  if (payment.provider !== gateway.name) return false;
  if (payment.simulated) return !gateway.isLive && simulatedPaymentsAllowed();
  return gateway.isLive;
}
