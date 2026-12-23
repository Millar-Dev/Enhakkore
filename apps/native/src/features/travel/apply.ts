import type { TripDeparture, TripDetail } from '@enhakkore/api-client';
import { bookingDeposit, fullPaymentRequired } from '@enhakkore/shared';

/**
 * Applying for places on a departure, as the website's Join Trip form does.
 * The places are held at once; the team reviews the application, the
 * traveller pays by a published method, and the booking is confirmed once the
 * payment is checked. Nothing here charges anything: these helpers only work
 * out what the form shows and check it with the same rules as the API.
 */

/** At most ten travellers per application, and never more than the places left. */
export const MAX_TRAVELLERS = 10;

/** The same phone rule the API applies. */
const PHONE = /^[+\d][\d\s()-]{6,}$/;

export function openDepartures(departures: TripDeparture[]): TripDeparture[] {
  return departures.filter((d) => d.bookable);
}

export function maxTravellers(departure: Pick<TripDeparture, 'seatsLeft'> | undefined): number {
  return departure ? Math.max(0, Math.min(MAX_TRAVELLERS, departure.seatsLeft)) : 0;
}

/** Named prices other than the departure's own (the "Standard" choice already covers that one). */
export function tierOptions(trip: Pick<TripDetail, 'priceTiers' | 'currency'>, departure: Pick<TripDeparture, 'price'> | undefined): TripDetail['priceTiers'] {
  return trip.priceTiers.filter((tier) => !(tier.currency === trip.currency && tier.amount === departure?.price));
}

/** Price per traveller and its currency for the chosen tier, or the departure's own price. */
export function unitPrice(trip: Pick<TripDetail, 'priceTiers' | 'currency'>, departure: Pick<TripDeparture, 'price'> | undefined, tierLabel: string | null): { amount: number; currency: string } {
  const tier = tierLabel ? trip.priceTiers.find((item) => item.label === tierLabel) : undefined;
  return tier ? { amount: tier.amount, currency: tier.currency } : { amount: departure?.price ?? 0, currency: trip.currency };
}

/**
 * Total, and the deposit split when the trip has one (the deposit is part of
 * the price, never extra). A deposit set in another currency than the chosen
 * price does not apply: `fullPayment` says the whole price is due instead.
 */
export function totals(unit: { amount: number; currency: string }, travellers: number, trip: Pick<TripDetail, 'depositAmount' | 'currency'>) {
  const total = unit.amount * travellers;
  const terms = { depositPerPerson: trip.depositAmount, depositCurrency: trip.currency, currency: unit.currency };
  const deposit = bookingDeposit({ ...terms, travellers, total });
  return { total, deposit, balance: deposit === null ? null : total - deposit, fullPayment: fullPaymentRequired(terms) };
}

export interface ApplyForm {
  departureId: string;
  names: string[];
  phone: string;
  acceptedTerms: boolean;
}

/** The first thing stopping the application from being sent, as a translation key, or null. */
export function applyProblem(form: ApplyForm, seatsLeft: number): string | null {
  if (!form.departureId) return 'travel.apply.problem.date';
  if (form.names.some((name) => name.trim().length < 2)) return 'travel.apply.problem.name';
  if (form.names.length > seatsLeft) return 'travel.apply.problem.seats';
  if (form.phone.trim().length < 7 || !PHONE.test(form.phone.trim())) return 'travel.apply.problem.phone';
  if (!form.acceptedTerms) return 'travel.apply.problem.terms';
  return null;
}

/** "You already have an application for this date (ENH-AB12CD)." → "ENH-AB12CD". */
export function existingReference(message: string): string | null {
  return /\((ENH-[A-Z0-9]{4,12})\)/.exec(message)?.[1] ?? null;
}
