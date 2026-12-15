'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatMoney } from '@enhakkore/shared';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { tripDates } from './listings';
import { buttonClass } from '@/components/ds/Button';
import { DsIcon } from '@/components/ds/icons';
import { CheckLine, ChoiceCard, Field, FormStep, TextArea, TextInput } from '@/components/ds/FormControls';

interface Departure {
  id: string;
  startDate: string;
  endDate: string;
  seatsLeft: number;
  bookable: boolean;
  price: number;
  bookingDeadline: string | null;
}

/**
 * Apply for places on a departure. The places are held at once; the team
 * reviews the application, the traveller pays by the method shown, and the
 * booking is confirmed when the payment has been checked.
 *
 * Redesign: the same fields, values, validation and request as before, laid
 * out as a short vertical stepper with tap-to-pick cards.
 */
export function ApplyForm({ slug, title, departures, currency, tiers, deposit }: { slug: string; title: string; departures: Departure[]; currency: string; tiers: { label: string; amount: number; currency: string; note?: string }[]; deposit?: number | null }) {
  const { status, user } = useSession();
  const router = useRouter();
  const open = departures.filter((departure) => departure.bookable);
  const [departureId, setDepartureId] = useState(open[0]?.id ?? '');
  const [tier, setTier] = useState<string>('');
  const [names, setNames] = useState<string[]>([user?.name ?? '']);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (open.length === 0) {
    return <p className="rounded-ds-md bg-ds-surface-sunken p-4 text-[0.875rem] font-medium text-ds-ink-muted">Applications are not open for this trip right now. Message us on WhatsApp to be told about the next date.</p>;
  }
  if (status !== 'authenticated') {
    return (
      <div className="grid gap-3">
        <Link href={`/signin?next=/travel/${slug}`} className={buttonClass({ size: 'lg', full: true })}>
          Sign in to apply
        </Link>
        <p className="text-[0.8125rem] leading-relaxed text-ds-ink-muted">An account lets you follow your application and, once confirmed, join the private group for your departure.</p>
      </div>
    );
  }

  const departure = open.find((item) => item.id === departureId);
  const chosenTier = tiers.find((item) => item.label === tier);
  const unit = chosenTier ? chosenTier.amount : (departure?.price ?? 0);
  const unitCurrency = chosenTier ? chosenTier.currency : currency;
  const otherTiers = tiers.filter((item) => !(item.currency === currency && item.amount === departure?.price));
  const maxTravellers = departure ? Math.min(10, departure.seatsLeft) : names.length;

  return (
    <form
      className="grid"
      aria-label={`Join ${title}`}
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setBusy(true);
        setError(null);
        try {
          const result = await api.post<{ reference: string }>('/community/trips/apply', {
            departureId,
            priceTier: tier || null,
            contactPhone: String(form.get('phone')),
            notes: String(form.get('notes') ?? ''),
            travellers: names.map((name, index) => ({ fullName: name, notes: String(form.get(`notes-${index}`) ?? '') })),
          });
          router.push(`/account/applications/${result.reference}`);
        } catch (caught) {
          setError(caught instanceof ApiError ? Object.values(caught.fields)[0] ?? caught.message : 'Could not send your application.');
          setBusy(false);
        }
      }}
    >
      <FormStep n={1} title="Departure" hint={open.length > 1 ? 'Choose the date you want to travel.' : undefined}>
        <div role="radiogroup" aria-label="Date" className="grid gap-2">
          {open.map((item) => (
            <ChoiceCard
              key={item.id}
              name="departure"
              value={item.id}
              checked={departureId === item.id}
              onChange={() => setDepartureId(item.id)}
              icon={<DsIcon.calendar size={18} />}
              title={tripDates(item.startDate, item.endDate)}
              description={`${item.seatsLeft} place${item.seatsLeft === 1 ? '' : 's'} left`}
              aside={formatMoney({ amount: item.price, currency })}
            />
          ))}
        </div>
      </FormStep>

      {tiers.length > 0 && (
        <FormStep n={2} title="Price" hint="Each price is set separately — it is not a currency conversion.">
          <div role="radiogroup" aria-label="Price" className="grid gap-2">
            <ChoiceCard name="tier" value="" checked={tier === ''} onChange={() => setTier('')} title="Standard" aside={formatMoney({ amount: departure?.price ?? 0, currency })} />
            {otherTiers.map((item) => (
              <ChoiceCard key={item.label} name="tier" value={item.label} checked={tier === item.label} onChange={() => setTier(item.label)} title={item.label} description={item.note} aside={formatMoney({ amount: item.amount, currency: item.currency })} />
            ))}
          </div>
        </FormStep>
      )}

      <FormStep n={tiers.length > 0 ? 3 : 2} title="Travellers" hint={`Full names as on each traveller’s ID. Up to ${maxTravellers} on this application.`}>
        <ol className="grid gap-2">
          {names.map((name, index) => (
            <li key={index} className="flex items-center gap-2">
              <span aria-hidden className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ds-surface-sunken text-[0.75rem] font-bold text-ds-ink-muted">{index + 1}</span>
              <TextInput
                value={name}
                required
                aria-label={`Traveller ${index + 1} full name`}
                onChange={(event) => setNames((list) => list.map((item, i) => (i === index ? event.target.value : item)))}
                placeholder={`Full name — traveller ${index + 1}`}
              />
              {names.length > 1 && (
                <button
                  type="button"
                  onClick={() => setNames((list) => list.filter((_, i) => i !== index))}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ds-ink-muted hover:bg-ds-surface-sunken hover:text-ds-ink focus-visible:outline-2 focus-visible:outline-ds-focus"
                  aria-label="Remove traveller"
                >
                  <DsIcon.close size={18} />
                </button>
              )}
            </li>
          ))}
        </ol>
        {departure && names.length < Math.min(10, departure.seatsLeft) && (
          <button type="button" onClick={() => setNames((list) => [...list, ''])} className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-1 text-[0.875rem] font-semibold text-ds-primary-strong hover:underline focus-visible:outline-2 focus-visible:outline-ds-focus">
            <DsIcon.plus size={18} strokeWidth={2.2} /> Add a traveller
          </button>
        )}
      </FormStep>

      <FormStep n={tiers.length > 0 ? 4 : 3} title="Contact">
        <div className="grid gap-3">
          <Field label="Your phone / WhatsApp">
            <TextInput name="phone" type="tel" required autoComplete="tel" defaultValue={user?.phone ?? ''} />
          </Field>
          <Field label="Anything we should know" hint="Dietary needs, medical information, questions." optional>
            <TextArea name="notes" maxLength={2000} />
          </Field>
        </div>
      </FormStep>

      <FormStep n={tiers.length > 0 ? 5 : 4} title="Review" last>
        <dl className="grid gap-2 rounded-ds-md bg-ds-surface-sunken p-4 text-[0.875rem]">
          <div className="flex justify-between gap-3"><dt className="text-ds-ink-muted">{names.length} × {formatMoney({ amount: unit, currency: unitCurrency })}</dt><dd className="font-bold text-ds-ink">{formatMoney({ amount: unit * names.length, currency: unitCurrency })}</dd></div>
          {deposit ? (
            <>
              <div className="flex justify-between gap-3"><dt className="text-ds-ink-muted">Deposit to secure {names.length === 1 ? 'your place' : 'the places'}</dt><dd className="shrink-0 whitespace-nowrap text-right font-semibold text-ds-ink">{formatMoney({ amount: Math.min(deposit * names.length, unit * names.length), currency: unitCurrency })}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-ds-ink-muted">Balance after the deposit</dt><dd className="shrink-0 whitespace-nowrap text-right font-semibold text-ds-ink">{formatMoney({ amount: Math.max(0, unit * names.length - deposit * names.length), currency: unitCurrency })}</dd></div>
              <p className="text-[0.75rem] text-ds-ink-muted">The deposit is deducted from the price — never charged on top.</p>
            </>
          ) : null}
        </dl>
        <CheckLine required className="mt-4">I accept the trip’s booking and cancellation terms shown on this page.</CheckLine>
        {error && <p role="alert" className="mt-3 rounded-ds-md bg-ds-danger-soft px-3.5 py-2.5 text-[0.8125rem] font-medium text-ds-danger">{error}</p>}
        <button disabled={busy} className={buttonClass({ size: 'lg', full: true, className: 'mt-4' })}>
          {busy ? 'Sending…' : 'Join Trip — continue to payment'}
        </button>
        <p className="mt-3 text-[0.75rem] leading-relaxed text-ds-ink-muted">
          Next you choose how to pay. Your places are held, but the booking is confirmed only once the team verifies your payment.
        </p>
      </FormStep>
    </form>
  );
}
