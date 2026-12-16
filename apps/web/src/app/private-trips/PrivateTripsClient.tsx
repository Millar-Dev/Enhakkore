'use client';

import Link from 'next/link';
import { Suspense, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { TRAVEL_STYLES, TRAVEL_STYLE_LABELS } from '@enhakkore/shared';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { SmartImage } from '@/components/ds/SmartImage';
import { Button } from '@/components/ds/Button';
import { DsIcon } from '@/components/ds/icons';
import { ChoiceCard, ChoiceChip, Field, Stepper, TextArea, TextInput } from '@/components/ds/FormControls';
import { PAGE } from '@/components/travel/style';

function Block({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`pt-${n}`} className="rounded-ds-lg bg-ds-surface-raised p-5 shadow-ds-1 md:p-7">
      <h2 id={`pt-${n}`} className="flex items-center gap-3 text-[1.0625rem] font-bold text-ds-ink">
        <span aria-hidden className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-ds-ink text-[0.8125rem] font-bold text-ds-surface">{n}</span>
        {title}
      </h2>
      <div className="mt-5">{children}</div>
    </section>
  );
}

/**
 * Private and custom trip requests.
 *
 * This is a demand-capture form, not a booking. It asks only what an operator
 * needs to quote — anything else is a question they can ask once a conversation
 * has started, and every extra field here costs completions.
 */

const ACTIVITIES = [
  'Game drives',
  'Walking safari',
  'Beach & swimming',
  'Snorkelling or diving',
  'Trekking',
  'Cultural visits',
  'Food & cooking',
  'Photography',
  'Birdwatching',
  'Hot air balloon',
  'Kitesurfing',
  'Wellness & rest',
];

const ACCOMMODATION = [
  'Camping',
  'Guesthouse',
  'Mid-range lodge',
  'Luxury lodge or camp',
  'Beach hotel',
  'Mixed — advise me',
];

const STYLE_HINTS: Record<string, string> = {
  BUDGET: 'Camping and guesthouses, shared transport, self-catering where it makes sense.',
  COMFORT: 'Good lodges, private vehicle, meals included. The middle of the market.',
  LUXURY: 'Premium camps and lodges, private guide, flights between parks where useful.',
};

function RequestForm() {
  const params = useSearchParams();
  const { user } = useSession();

  const [form, setForm] = useState({
    destination: params.get('destination') ?? '',
    startDate: '',
    endDate: '',
    travellers: 2,
    budget: '',
    accommodation: '',
    notes: '',
    contactName: '',
    contactEmail: '',
    contactPhone: '',
  });
  const [style, setStyle] = useState<string>('COMFORT');
  const [activities, setActivities] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  // Prefill contact details from the session so a signed-in traveller does not
  // retype what we already know.
  const contactName = form.contactName || user?.name || '';
  const contactEmail = form.contactEmail || user?.email || '';

  function set(key: keyof typeof form, value: string | number) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function toggleActivity(activity: string) {
    setActivities((current) =>
      current.includes(activity) ? current.filter((item) => item !== activity) : [...current, activity],
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});

    try {
      // Private trip requests land in the same Enquiries inbox as everything
      // else, marked "Private trip", so the team handles them in one place.
      const details: Record<string, string> = {
        Destination: form.destination,
        Style: style,
        ...(form.budget ? { Budget: form.budget } : {}),
        ...(form.accommodation ? { Accommodation: form.accommodation } : {}),
        ...(activities.length ? { Activities: activities.join(', ') } : {}),
      };
      await api.post('/community/enquiries', {
        type: 'PRIVATE_TRIP',
        subjectTitle: form.destination,
        name: contactName,
        email: contactEmail || '',
        phone: form.contactPhone || '',
        startDate: form.startDate || '',
        endDate: form.endDate || '',
        people: Number(form.travellers) || null,
        message: form.notes?.trim() || `Private trip request: ${form.destination}`,
        details,
      });
      setDone(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
        setFields(caught.fields);
      } else {
        setError('We could not send your request. Check your connection and try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="rounded-ds-lg bg-ds-surface-raised p-8 text-center shadow-ds-1 md:p-12">
        <span className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-ds-success text-white">
          <DsIcon.check size={28} strokeWidth={2.4} />
        </span>
        <h2 className="mt-6 font-display text-[1.75rem] leading-tight text-ds-ink text-balance">Your request is in</h2>
        <p className="mx-auto mt-4 max-w-lg text-[0.9375rem] leading-relaxed text-ds-ink-muted">
          The Enhakkore team reviews every request and passes it to verified operators who run that route.
          You should hear back within two working days, at {contactEmail}.
        </p>
        <p className="mx-auto mt-8 max-w-lg rounded-ds-md bg-ds-surface-sunken p-4 text-left text-[0.8125rem] leading-relaxed text-ds-ink-muted">
          Operator matching is handled manually while the platform is pre-launch. The architecture already
          supports routing one request to several operators and collecting competing quotes — that is a
          later milestone, not something happening behind the scenes today.
        </p>
        <Button variant="secondary" className="mt-8" onClick={() => setDone(false)}>
          Send another request
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      {error && (
        <div role="alert" className="rounded-ds-md bg-ds-danger-soft p-4 text-[0.875rem] text-ds-danger">
          <p className="font-bold">We could not send your request</p>
          <p className="mt-0.5">{error}</p>
        </div>
      )}

      <Block n={1} title="Where and when">
        <div className="grid gap-5">
          <Field label="Where do you want to go?" error={fields.destination} hint="A country, a park, a region, or just a rough idea — operators will narrow it with you.">
            <TextInput required value={form.destination} onChange={(event) => set('destination', event.target.value)} invalid={!!fields.destination} placeholder="Serengeti and Zanzibar, Kilimanjaro, somewhere new…" />
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Ideal start date" error={fields.startDate}><TextInput type="date" value={form.startDate} onChange={(event) => set('startDate', event.target.value)} invalid={!!fields.startDate} /></Field>
            <Field label="Ideal end date" error={fields.endDate}><TextInput type="date" value={form.endDate} onChange={(event) => set('endDate', event.target.value)} invalid={!!fields.endDate} /></Field>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <span className="text-[0.8125rem] font-semibold text-ds-ink">How many travellers</span>
              <Stepper value={Number(form.travellers) || 1} onChange={(next) => set('travellers', next)} min={1} max={60} label="Travellers" unit={(n) => (n === 1 ? 'traveller' : 'travellers')} />
              {fields.travellers && <span className="text-[0.75rem] font-medium text-ds-danger">{fields.travellers}</span>}
            </div>
            <Field label="Budget per person (TZS)" optional error={fields.budget} hint="A range is fine. It helps operators quote something realistic rather than guessing.">
              <TextInput inputMode="numeric" value={form.budget} onChange={(event) => set('budget', event.target.value)} invalid={!!fields.budget} placeholder="e.g. 1500000" />
            </Field>
          </div>
        </div>
      </Block>

      <Block n={2} title="How you like to travel">
        <div role="radiogroup" aria-label="Travel style" className="grid gap-2 sm:grid-cols-3">
          {TRAVEL_STYLES.map((option) => (
            <ChoiceCard key={option} name="style" value={option} checked={style === option} onChange={() => setStyle(option)} title={TRAVEL_STYLE_LABELS[option]} description={STYLE_HINTS[option]} />
          ))}
        </div>

        <div role="radiogroup" aria-label="Accommodation preference" className="mt-6 grid gap-2">
          <span className="text-[0.8125rem] font-semibold text-ds-ink">Accommodation preference</span>
          <div className="flex flex-wrap gap-2">
            <ChoiceChip name="accommodation" value="" checked={form.accommodation === ''} onChange={() => set('accommodation', '')}>No preference</ChoiceChip>
            {ACCOMMODATION.map((option) => (
              <ChoiceChip key={option} name="accommodation" value={option} checked={form.accommodation === option} onChange={() => set('accommodation', option)}>{option}</ChoiceChip>
            ))}
          </div>
        </div>

        <div role="group" aria-label="What would you like to do?" className="mt-6 grid gap-2">
          <span className="text-[0.8125rem] font-semibold text-ds-ink">What would you like to do? <span className="font-normal text-ds-ink-muted">Pick as many as you like</span></span>
          <div className="flex flex-wrap gap-2">
            {ACTIVITIES.map((activity) => (
              <ChoiceChip key={activity} type="checkbox" name="activity" value={activity} checked={activities.includes(activity)} onChange={() => toggleActivity(activity)}>{activity}</ChoiceChip>
            ))}
          </div>
        </div>

        <Field label="Anything else" className="mt-6" error={fields.notes}>
          <TextArea value={form.notes} onChange={(event) => set('notes', event.target.value)} invalid={!!fields.notes} placeholder="Who you are travelling with, ages, mobility or dietary needs, dates you cannot move, things you have already done…" />
        </Field>
      </Block>

      <Block n={3} title="How to reach you">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Your name" error={fields.contactName}><TextInput required autoComplete="name" value={contactName} onChange={(event) => set('contactName', event.target.value)} invalid={!!fields.contactName} /></Field>
          <Field label="Email" error={fields.contactEmail}><TextInput type="email" required autoComplete="email" value={contactEmail} onChange={(event) => set('contactEmail', event.target.value)} invalid={!!fields.contactEmail} /></Field>
          <Field label="Phone or WhatsApp" optional className="sm:col-span-2" error={fields.contactPhone} hint="Optional, but it usually gets you a faster answer.">
            <TextInput type="tel" autoComplete="tel" value={form.contactPhone} onChange={(event) => set('contactPhone', event.target.value)} invalid={!!fields.contactPhone} placeholder="+255 7XX XXX XXX" />
          </Field>
        </div>

        <Button type="submit" size="lg" full className="mt-8" disabled={busy}>
          {busy ? 'Sending…' : 'Request custom trip'}
          {!busy && <DsIcon.arrowRight size={18} />}
        </Button>

        <p className="mt-4 text-center text-[0.75rem] leading-relaxed text-ds-ink-muted">
          No payment, no commitment. Your details go to the Enhakkore team and to operators who run this
          route — nobody else.
        </p>
      </Block>
    </form>
  );
}

export function PrivateTripsClient() {
  return (
    <>
      <section className="relative isolate overflow-hidden bg-ds-ground">
        <div className="relative h-56 md:h-72">
          <SmartImage src="/packages/arusha/napuru-waterfalls.webp" alt="Napuru waterfalls" category="travel" priority sizes="100vw" />
          <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-black/20" />
          <div className={`${PAGE} absolute inset-x-0 bottom-0 pb-6 text-white md:pb-9`}>
            <Link href="/travel" className="inline-flex min-h-10 items-center gap-1 text-[0.8125rem] font-semibold text-white/85 hover:text-white"><DsIcon.back size={16} /> Travel</Link>
            <p className="mt-1 text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-[#f4d35e]">Private &amp; custom</p>
            <h1 className="mt-1 font-display text-[2.125rem] leading-[1.05] text-balance md:text-[2.75rem]">Your trip. Your way.</h1>
            <p className="mt-2 max-w-xl text-[0.9375rem] leading-relaxed text-white/85">
              Tell us where you want to go and how you like to travel. We pass it to verified operators who
              run that route, and they come back to you.
            </p>
          </div>
        </div>
      </section>

      <div className={`${PAGE} py-8 md:py-12`}>
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_19rem] lg:gap-12">
          <div className="min-w-0">
            <Suspense fallback={null}>
              <RequestForm />
            </Suspense>
          </div>

          <aside className="lg:relative">
            <div className="space-y-4 lg:sticky lg:top-24">
              <div className="rounded-ds-lg bg-ds-surface-raised p-5 shadow-ds-1">
                <h2 className="text-[0.9375rem] font-bold text-ds-ink">What happens next</h2>
                <ol className="mt-4 space-y-4">
                  {[
                    'We read your request and check it against operators who actually run that route.',
                    'Suitable operators put together an itinerary and a price.',
                    'You get their proposals and pick one, or ask for changes.',
                    'When you are happy, it becomes a booking on Enhakkore like any other.',
                  ].map((step, index) => (
                    <li key={index} className="flex gap-3 text-[0.8125rem] leading-relaxed text-ds-ink-muted">
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ds-primary-soft text-[0.6875rem] font-bold text-ds-primary-strong">
                        {index + 1}
                      </span>
                      {step}
                    </li>
                  ))}
                </ol>
              </div>

              <div className="rounded-ds-lg bg-ds-surface-sunken p-5">
                <h2 className="text-[0.9375rem] font-bold text-ds-ink">Good to know</h2>
                <ul className="mt-3 space-y-3 text-[0.8125rem] leading-relaxed text-ds-ink-muted">
                  <li>Private trips can run on any date — you are not tied to a scheduled departure.</li>
                  <li>Groups of two to sixty. Family trips, company trips, birthdays, anything.</li>
                  <li>
                    You can still add an impact contribution at checkout, exactly as on a group trip.
                  </li>
                </ul>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </>
  );
}
