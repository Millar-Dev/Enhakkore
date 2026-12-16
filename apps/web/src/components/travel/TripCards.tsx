import Link from 'next/link';
import { TRIP_TYPE_LABELS, formatMoney } from '@enhakkore/shared';
import { SmartImage } from '@/components/ds/SmartImage';
import { Badge } from '@/components/ds/Badge';
import { DsIcon } from '@/components/ds/icons';
import { cx } from '@/components/ui';
import { tripDates, type TripListing } from '@/components/public/listings';

/** Trip `type` as words, from the shared labels (only a trip's own type is ever shown). */
export const tripTypeLabel = (type?: string | null) => (type ? (TRIP_TYPE_LABELS as Record<string, string>)[type] ?? null : null);

export type TripCardData = TripListing & { type?: string | null; stage?: string | null; depositAmount?: number | null };

export const nightsLabel = (days: number, nights: number) =>
  `${days} day${days === 1 ? '' : 's'}${nights ? ` · ${nights} night${nights === 1 ? '' : 's'}` : ''}`;

function facts(trip: TripCardData) {
  const next = trip.nextDeparture;
  const last = trip.departures[trip.departures.length - 1];
  const dates = next ? tripDates(next.startDate, next.endDate) : last ? tripDates(last.startDate, last.endDate) : null;
  const seats = next && !trip.isPast ? (next.bookable ? `${next.seatsLeft} place${next.seatsLeft === 1 ? '' : 's'} left` : next.seatsLeft === 0 ? 'Full' : 'Applications closed') : null;
  const price = trip.isPast ? null : formatMoney({ amount: next?.price ?? trip.basePrice, currency: trip.currency });
  return { next, dates, seats, price };
}

/**
 * The lead journey on Travel: a cinematic photo with the essentials set on it
 * and the price in a clear corner. Everything shown comes from the trip.
 */
export function TripFeatureCard({ trip, priority }: { trip: TripCardData; priority?: boolean }) {
  const { dates, seats, price } = facts(trip);
  return (
    <Link href={`/travel/${trip.slug}`} className="group relative block overflow-hidden rounded-ds-lg bg-ds-ink text-white shadow-ds-2 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ds-focus">
      <div className="relative aspect-[4/5] sm:aspect-[16/10] lg:aspect-[21/9]">
        <SmartImage src={trip.heroImage} alt="" category="travel" priority={priority} sizes="(max-width: 1280px) 100vw, 1216px" className="transition-transform duration-[var(--ds-dur-slow)] ease-ds-standard group-hover:scale-[1.03]" />
        <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/0 lg:bg-gradient-to-r lg:from-black/80 lg:via-black/40 lg:to-transparent" />
        <span className="absolute left-3 top-3 flex flex-wrap gap-1.5 md:left-5 md:top-5">
          <Badge tone="overlay">{trip.isPast ? 'Completed journey' : 'Enhakkore original'}</Badge>
          {tripTypeLabel(trip.type) && <Badge tone="overlay">{tripTypeLabel(trip.type)}</Badge>}
        </span>
        <span className="absolute inset-x-0 bottom-0 grid gap-3 p-4 md:p-7 lg:max-w-[34rem]">
          <span>
            {trip.destinationLabel && (
              <span className="inline-flex items-center gap-1 text-[0.8125rem] font-semibold text-white/90"><DsIcon.location size={15} />{trip.destinationLabel}</span>
            )}
            <span className="mt-1 block font-display text-[2rem] leading-[1.02] tracking-[-0.01em] md:text-[2.75rem]">{trip.title}</span>
            {trip.subtitle && <span className="mt-1 block text-[0.9375rem] text-white/85">{trip.subtitle}</span>}
          </span>
          <span className="flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] text-white/90">
            {dates && <span className="inline-flex items-center gap-1.5"><DsIcon.calendar size={15} />{dates}</span>}
            <span>{nightsLabel(trip.durationDays, trip.durationNights)}</span>
            {seats && <span className="inline-flex items-center gap-1.5"><DsIcon.people size={15} />{seats}</span>}
          </span>
          <span className="flex items-center justify-between gap-3 border-t border-white/20 pt-3">
            {price ? (
              <span><span className="block text-[0.6875rem] uppercase tracking-[0.12em] text-white/75">From, per person</span><span className="text-[1.25rem] font-bold">{price}</span></span>
            ) : <span className="text-[0.875rem] text-white/85">This journey has taken place</span>}
            <span className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-ds-surface-raised px-5 text-[0.875rem] font-semibold text-ds-ink transition-transform group-hover:translate-x-0.5">
              {trip.isPast ? 'See the trip' : 'View journey'} <DsIcon.arrowRight size={16} />
            </span>
          </span>
        </span>
      </div>
    </Link>
  );
}

/** A trip in a grid or rail: photo, then the facts and the price beneath it. */
export function TripTile({ trip, className, priority }: { trip: TripCardData; className?: string; priority?: boolean }) {
  const { dates, seats, price } = facts(trip);
  return (
    <Link href={`/travel/${trip.slug}`} className={cx('group block rounded-ds-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ds-focus', className)}>
      <div className="relative aspect-[4/3] overflow-hidden rounded-ds-md bg-ds-surface-sunken">
        <SmartImage src={trip.heroImage} alt="" category="travel" priority={priority} sizes="(max-width: 640px) 85vw, (max-width: 1024px) 45vw, 400px" className={cx('transition-transform duration-[var(--ds-dur-slow)] ease-ds-standard group-hover:scale-[1.03]', trip.isPast && 'saturate-[0.85]')} />
        <span className="absolute left-2.5 top-2.5 flex flex-wrap gap-1">
          <Badge tone="overlay">{trip.isPast ? 'Completed' : tripTypeLabel(trip.type) ?? 'Trip'}</Badge>
        </span>
      </div>
      <div className="pt-3">
        {trip.destinationLabel && <p className="truncate text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-primary-strong">{trip.destinationLabel}</p>}
        <h3 className="mt-0.5 line-clamp-2 text-[1.0625rem] font-semibold leading-snug text-ds-ink">{trip.title}</h3>
        <p className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[0.8125rem] text-ds-ink-muted">
          {dates && <span>{dates}</span>}
          <span>{nightsLabel(trip.durationDays, trip.durationNights)}</span>
        </p>
        {(price || seats) && (
          <p className="mt-2 flex items-baseline justify-between gap-2">
            {price && <span className="text-[0.9375rem] font-bold text-ds-ink">{price}<span className="ml-1 text-[0.75rem] font-normal text-ds-ink-muted">/ person</span></span>}
            {seats && <span className="text-[0.75rem] font-semibold text-ds-coral-ink">{seats}</span>}
          </p>
        )}
      </div>
    </Link>
  );
}
