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
 * running as `development` or `test`, or someone explicitly opted in with
 * ALLOW_SIMULATED_PAYMENTS=true (e.g. a staging demo). ALLOW_SIMULATED_PAYMENTS
 * =false turns it off anywhere. Production ignores both: there is no switch
 * that lets the simulator settle money there.
 */

/** Largest contribution, in minor units, accepted in one go (checkout add-on or standalone gift). */
export const MAX_CONTRIBUTION = 10_000_000;

let override: boolean | null = null;

/**
 * Tests use this to run the API under production payment rules without
 * changing NODE_ENV for the whole process. `true` can never enable simulation
 * in production; `null` restores the default.
 */
export function setSimulatedPaymentsOverride(value: boolean | null) {
  override = value;
}

export function simulatedPaymentsAllowed(): boolean {
  if (env.isProduction) return false;
  if (override !== null) return override;
  const flag = process.env.ALLOW_SIMULATED_PAYMENTS?.trim().toLowerCase();
  if (flag === 'false' || flag === '0') return false;
  if (flag === 'true' || flag === '1') return true;
  return env.nodeEnv === 'development' || env.nodeEnv === 'test';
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
