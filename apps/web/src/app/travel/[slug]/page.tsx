import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TRIP_STAGE_LABELS, formatMoney } from '@enhakkore/shared';
import { PublicShell } from '@/components/layout/PublicShell';
import { CopyButton, SaveButton } from '@/components/public/Actions';
import { TripRequest } from '@/components/public/TripRequest';
import { VideoBlock } from '@/components/public/Cards';
import { tripDates } from '@/components/public/listings';
import { ShareButton, TrackView } from '@/components/public/Track';
import { SocialIcon } from '@/components/site/SocialIcon';
import { SmartImage } from '@/components/ds/SmartImage';
import { Badge, type DsBadgeTone } from '@/components/ds/Badge';
import { buttonClass } from '@/components/ds/Button';
import { DsIcon } from '@/components/ds/icons';
import { DetailSection, FactList, JumpNav, Paragraphs, PhotoGallery } from '@/components/travel/Detail';
import { JoinTripButton, JoinTripSheet } from '@/components/travel/JoinTrip';
import { nightsLabel, tripTypeLabel } from '@/components/travel/TripCards';
import { PAGE, WHATSAPP_BUTTON } from '@/components/travel/style';
import { apiGet } from '@/lib/api';
import { getSite, waHref, waNumbers } from '@/lib/site';

export const revalidate = 60;

interface Trip {
  id: string;
  slug: string;
  title: string;
  subtitle: string | null;
  summary: string;
  description: string;
  destinationLabel: string | null;
  departureCity: string | null;
  meetingPoint: string | null;
  durationDays: number;
  durationNights: number;
  basePrice: number;
  currency: string;
  priceTiers: { label: string; note?: string; amount: number; currency: string }[];
  depositAmount?: number | null;
  heroImage: string;
  accommodation: string | null;
  transport: string | null;
  minParticipants: number | null;
  maxParticipants?: number | null;
  stage?: string;
  type?: string | null;
  includes: string[];
  excludes: string[];
  toConfirm: string[];
  requirements: string[];
  paymentInstructions: string | null;
  paymentOptions: { method?: string; kind?: string; number?: string; name?: string }[];
  cancellationPolicy: string | null;
  galleryItems: { src: string; alt?: string; credit?: string; licence?: string; source?: string }[];
  videoUrl: string | null;
  isPast: boolean;
  departures: { id: string; startDate: string; endDate: string; seatsLeft: number; bookable: boolean; price: number; bookingDeadline: string | null; past: boolean; capacity: number }[];
  itinerary: { dayNumber: number; title: string; label: string | null; summary: string | null; accommodation: string | null; stops: { name: string; detail?: string; provisional?: boolean }[] }[];
}

const load = (slug: string) => apiGet<Trip>(`/public/trips/${slug}`, 60);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const trip = await load((await params).slug);
  return trip ? { title: trip.title, description: trip.summary, openGraph: { images: [{ url: trip.heroImage }] } } : { title: 'Trip' };
}

function stageTone(stage: string): DsBadgeTone {
  if (stage === 'TRIP_CONFIRMED' || stage === 'DEPARTURE_READY') return 'success';
  if (stage === 'CANCELLED') return 'danger';
  if (stage === 'REGISTRATION_OPEN') return 'primary';
  return 'warning';
}

export default async function TripPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [trip, { settings, paymentMethods }] = await Promise.all([load(slug), getSite()]);
  if (!trip) notFound();
  const upcoming = trip.departures.filter((departure) => !departure.past);
  const next = upcoming[0];
  const wa = waHref(settings, 'trip', trip.title);
  // Which WhatsApp number(s) take trip enquiries — Settings → Contacts → routing.
  const allNumbers = waNumbers(settings);
  const route = settings.contact.routing?.TRIP ?? 'all';
  const routed = /^\d+$/.test(route) && allNumbers[Number(route) - 1] ? [allNumbers[Number(route) - 1]!] : allNumbers;
  const tripNumbers = routed.map((number) => ({ display: number.display, digits: number.digits }));
  const tripMethods = paymentMethods.filter((method) => method.scopes.includes('TRIPS'));
  const paymentOptions = trip.paymentOptions.filter((option) => option.number);
  const fromPrice = next?.price ?? trip.basePrice;
  const showPayment = !trip.isPast && (paymentOptions.length > 0 || tripMethods.length > 0 || !!trip.paymentInstructions);
  const description = trip.description.startsWith(trip.summary) ? trip.description.slice(trip.summary.length).trim() : trip.description;
  const type = tripTypeLabel(trip.type);

  const jump = [
    { href: '#overview', label: 'Overview' },
    ...(trip.itinerary.length ? [{ href: '#itinerary', label: 'Itinerary' }] : []),
    { href: '#package', label: 'Package' },
    ...(trip.galleryItems.length ? [{ href: '#photos', label: 'Photos' }] : []),
    ...(showPayment ? [{ href: '#payment', label: 'Payment' }] : []),
    { href: '#group', label: 'Trip group' },
  ];

  return (
    <PublicShell>
      <div className="min-h-[70svh] bg-ds-surface text-ds-ink">
      <TrackView subjectType="TRIP" subjectId={trip.id} />

      {/* Cinematic cover. */}
      <section className="relative isolate">
        <div className="relative h-[46svh] min-h-[17rem] overflow-hidden bg-ds-ink md:h-[62vh] md:max-h-[40rem] md:min-h-[24rem]">
          <SmartImage src={trip.heroImage} alt="" category="travel" priority sizes="100vw" />
          <span aria-hidden className="absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/10 md:bg-gradient-to-t md:from-black/80 md:via-black/25 md:to-black/30" />
          <div className={`${PAGE} absolute inset-x-0 top-0 flex items-center justify-between gap-2 pt-3`}>
            <Link href="/travel" aria-label="Back to Travel" className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md hover:bg-black/60 focus-visible:outline-2 focus-visible:outline-white">
              <DsIcon.back size={22} />
            </Link>
            <div className="flex items-center gap-1.5 [&_a]:h-9 [&_a]:min-h-9! [&_a]:rounded-full! [&_a]:bg-white! [&_a]:px-3.5! [&_a]:text-[0.75rem]! [&_a]:font-bold! [&_a]:text-[#15171f]! [&_a]:no-underline! [&>button]:h-9 [&>button]:min-h-9! [&>button]:rounded-full! [&>button]:bg-white! [&>button]:px-3.5! [&>button]:text-[0.75rem]! [&>button]:text-[#15171f]! [&>button]:no-underline!">
              <SaveButton itemType="TRIP" itemId={trip.id} />
              <ShareButton subjectType="TRIP" subjectId={trip.id} title={trip.title} />
            </div>
          </div>
          <div className={`${PAGE} absolute inset-x-0 bottom-0 hidden pb-10 text-white md:block`}>
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="overlay">{trip.isPast ? 'Completed journey' : 'Enhakkore original'}</Badge>
              {type && <Badge tone="overlay">{type}</Badge>}
              {trip.stage && <Badge tone="overlay">{TRIP_STAGE_LABELS[trip.stage] ?? trip.stage}</Badge>}
            </div>
            {trip.destinationLabel && <p className="mt-4 inline-flex items-center gap-1.5 text-[0.9375rem] font-semibold text-white/90"><DsIcon.location size={17} />{trip.destinationLabel}</p>}
            <h1 className="mt-1 max-w-3xl font-display text-[3.25rem] leading-[1.02] tracking-[-0.015em]">{trip.title}</h1>
            {trip.subtitle && <p className="mt-2 text-[1.125rem] text-white/85">{trip.subtitle}</p>}
          </div>
        </div>
      </section>

      {/* Phones: the essentials on a sheet over the picture. */}
      <section className="relative -mt-6 rounded-t-[1.5rem] bg-ds-surface pt-5 md:hidden">
        <div className={PAGE}>
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="primary">{trip.isPast ? 'Completed journey' : 'Enhakkore original'}</Badge>
            {type && <Badge tone="sky">{type}</Badge>}
            {trip.stage && <Badge tone={stageTone(trip.stage)}>{TRIP_STAGE_LABELS[trip.stage] ?? trip.stage}</Badge>}
          </div>
          {trip.destinationLabel && <p className="mt-3 inline-flex items-center gap-1 text-[0.8125rem] font-semibold text-ds-ink-muted"><DsIcon.location size={15} />{trip.destinationLabel}</p>}
          <h1 className="mt-0.5 font-display text-[2rem] leading-[1.05] text-ds-ink">{trip.title}</h1>
          {trip.subtitle && <p className="mt-1 text-[0.9375rem] text-ds-ink-muted">{trip.subtitle}</p>}
        </div>
      </section>

      <div className={`${PAGE} pb-10 md:pb-16`}>
        {/* Key facts. */}
        <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-ds-lg bg-ds-line md:mt-8 md:grid-cols-4">
          {[
            { label: trip.isPast ? 'Took place' : 'Next departure', value: next ? tripDates(next.startDate, next.endDate) : trip.departures.at(-1) ? tripDates(trip.departures.at(-1)!.startDate, trip.departures.at(-1)!.endDate) : null, icon: <DsIcon.calendar size={18} /> },
            { label: 'Duration', value: nightsLabel(trip.durationDays, trip.durationNights), icon: <DsIcon.travel size={18} /> },
            { label: 'Places', value: next && !trip.isPast ? `${next.seatsLeft} of ${next.capacity} left` : null, icon: <DsIcon.people size={18} /> },
            { label: 'From, per person', value: trip.isPast ? null : formatMoney({ amount: fromPrice, currency: trip.currency }), icon: <DsIcon.ticket size={18} /> },
          ].filter((fact) => fact.value).map((fact) => (
            <div key={fact.label} className="bg-ds-surface-raised p-3.5 md:p-4">
              <dt className="flex items-center gap-1.5 text-[0.75rem] font-medium text-ds-ink-muted"><span aria-hidden>{fact.icon}</span>{fact.label}</dt>
              <dd className="mt-1 text-[0.9375rem] font-bold leading-snug text-ds-ink md:text-[1rem]">{fact.value}</dd>
            </div>
          ))}
        </dl>

        <div className="mt-5 md:mt-8"><JumpNav items={jump} /></div>

        <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:gap-14">
          <div className="min-w-0 space-y-12">
            <section id="overview" className="scroll-mt-28 space-y-6">
              <p className="font-display text-[1.375rem] leading-snug text-ds-ink md:text-[1.625rem]">{trip.summary}</p>
              {/* The description often opens with the summary; show only what it adds. */}
              <Paragraphs text={description} className="text-ds-ink-muted" />
              <FactList items={[
                { label: 'Departs from', value: trip.departureCity, icon: <DsIcon.location size={18} /> },
                { label: 'Meeting point', value: trip.meetingPoint, icon: <DsIcon.location size={18} /> },
                { label: 'Group', value: next ? `${next.capacity} places` : null, icon: <DsIcon.people size={18} /> },
                { label: 'Minimum', value: trip.minParticipants ? `${trip.minParticipants} travellers` : null, icon: <DsIcon.people size={18} /> },
                { label: 'Maximum', value: trip.maxParticipants ? `${trip.maxParticipants} travellers` : null, icon: <DsIcon.people size={18} /> },
                { label: 'Accommodation', value: trip.accommodation, icon: <DsIcon.stay size={18} /> },
                { label: 'Transport', value: trip.transport, icon: <DsIcon.travel size={18} /> },
              ]} />
            </section>

            {trip.itinerary.length > 0 && (
              <DetailSection id="itinerary" eyebrow="Day by day" title="Itinerary">
                <ol className="relative">
                  {trip.itinerary.map((day, index) => (
                    <li key={day.dayNumber} className="relative grid grid-cols-[2.5rem_1fr] gap-x-4 pb-8 last:pb-0">
                      {index < trip.itinerary.length - 1 && <span aria-hidden className="absolute bottom-0 left-5 top-11 w-px -translate-x-1/2 bg-ds-line" />}
                      <span className="inline-flex h-10 w-10 flex-col items-center justify-center rounded-full bg-ds-primary-soft text-ds-primary-strong" aria-hidden>
                        <span className="text-[0.5625rem] font-bold uppercase leading-none tracking-wider">Day</span>
                        <span className="text-[0.9375rem] font-bold leading-none">{day.dayNumber}</span>
                      </span>
                      <div className="min-w-0 pt-0.5">
                        <p className="text-[0.75rem] font-semibold text-ds-ink-muted"><span className="sr-only">Day {day.dayNumber}</span>{day.label}</p>
                        <h3 className="mt-0.5 text-[1.125rem] font-bold leading-snug text-ds-ink">{day.title}</h3>
                        {day.summary && <p className="mt-1 text-[0.9375rem] leading-relaxed text-ds-ink-muted">{day.summary}</p>}
                        {day.stops.length > 0 && (
                          <ul className="mt-4 grid gap-2">
                            {day.stops.map((stop) => (
                              <li key={stop.name} className="rounded-ds-md bg-ds-surface-raised px-4 py-3 shadow-ds-1">
                                <p className="flex flex-wrap items-center gap-2 text-[0.9375rem] font-semibold text-ds-ink">
                                  {stop.name}
                                  {stop.provisional && <Badge tone="warning">To be confirmed</Badge>}
                                </p>
                                {stop.detail && <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-ds-ink-muted">{stop.detail}</p>}
                              </li>
                            ))}
                          </ul>
                        )}
                        {day.accommodation && <p className="mt-3 inline-flex items-center gap-1.5 text-[0.8125rem] text-ds-ink-muted"><DsIcon.stay size={16} />Overnight: {day.accommodation}</p>}
                      </div>
                    </li>
                  ))}
                </ol>
              </DetailSection>
            )}

            <DetailSection id="package" eyebrow="The package" title="What’s included">
              <div className="grid gap-4 sm:grid-cols-2">
                {trip.includes.length > 0 && (
                  <div className="rounded-ds-lg bg-ds-success-soft/70 p-5">
                    <p className="text-[0.9375rem] font-bold text-ds-ink">Included</p>
                    <ul className="mt-3 space-y-2.5 text-[0.9375rem] leading-snug text-ds-ink">{trip.includes.map((line) => <li key={line} className="flex gap-2.5"><DsIcon.check size={18} strokeWidth={2.4} className="mt-0.5 text-ds-success" />{line}</li>)}</ul>
                  </div>
                )}
                <div className="rounded-ds-lg border border-ds-line p-5">
                  <p className="text-[0.9375rem] font-bold text-ds-ink">Not included</p>
                  {trip.excludes.length > 0 ? (
                    <ul className="mt-3 space-y-2.5 text-[0.9375rem] leading-snug text-ds-ink">{trip.excludes.map((line) => <li key={line} className="flex gap-2.5"><DsIcon.close size={18} className="mt-0.5 text-ds-ink-muted" />{line}</li>)}</ul>
                  ) : (
                    <p className="mt-3 text-[0.9375rem] leading-relaxed text-ds-ink-muted">Not listed yet. Anything not under “Included” is not covered — ask the team if you are unsure.</p>
                  )}
                </div>
              </div>
              {trip.toConfirm.length > 0 && (
                <div className="mt-4 rounded-ds-lg bg-ds-warning-soft p-5">
                  <p className="text-[0.9375rem] font-bold text-ds-warning">Still being confirmed</p>
                  <ul className="mt-2 space-y-1.5 text-[0.9375rem] leading-snug text-ds-ink">{trip.toConfirm.map((line) => <li key={line}>{line}</li>)}</ul>
                </div>
              )}
              {trip.requirements.length > 0 && (
                <div className="mt-6">
                  <p className="text-[0.9375rem] font-bold text-ds-ink">What to bring</p>
                  <ul className="mt-2 flex flex-wrap gap-2">{trip.requirements.map((line) => <li key={line} className="rounded-full bg-ds-surface-sunken px-3 py-1.5 text-[0.8125rem] text-ds-ink">{line}</li>)}</ul>
                </div>
              )}
            </DetailSection>

            {trip.videoUrl && <VideoBlock url={trip.videoUrl} />}

            {trip.galleryItems.length > 0 && (
              <DetailSection id="photos" eyebrow="Photographs" title="Where you are going">
                <PhotoGallery images={trip.galleryItems} />
              </DetailSection>
            )}

            {trip.cancellationPolicy && (
              <DetailSection title="Cancellation & refunds">
                <Paragraphs text={trip.cancellationPolicy} className="text-[0.9375rem] text-ds-ink-muted" />
              </DetailSection>
            )}
          </div>

          <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
            <div className="rounded-ds-lg bg-ds-surface-raised p-5 shadow-ds-2">
              {!trip.isPast && (
                <div className="mb-5">
                  <p className="text-[0.8125rem] text-ds-ink-muted">From, per person</p>
                  <p className="text-[1.875rem] font-bold leading-tight tracking-[-0.01em] text-ds-ink">{formatMoney({ amount: fromPrice, currency: trip.currency })}</p>
                  {trip.priceTiers.filter((tier) => tier.currency !== trip.currency).map((tier) => (
                    <p key={tier.label} className="text-[0.875rem] text-ds-ink-muted">{tier.label}: <strong className="text-ds-ink">{formatMoney({ amount: tier.amount, currency: tier.currency })}</strong></p>
                  ))}
                  <p className="mt-1 text-[0.75rem] text-ds-ink-muted">Each price is set separately — not a currency conversion.</p>
                  {trip.depositAmount ? (
                    <div className="mt-4 rounded-ds-md bg-ds-citrus-soft p-3.5 text-[0.8125rem] leading-relaxed text-ds-ink">
                      <p className="font-bold">Booking deposit: {formatMoney({ amount: trip.depositAmount, currency: trip.currency })} <span className="font-normal text-ds-ink-muted">/ person</span></p>
                      <p className="text-ds-ink-muted">Deducted from the total price. Balance after the deposit: <strong className="text-ds-ink">{formatMoney({ amount: Math.max(0, fromPrice - trip.depositAmount), currency: trip.currency })}</strong></p>
                    </div>
                  ) : null}
                  {next && <div className="mt-4 flex items-start gap-2 text-[0.8125rem] text-ds-ink"><DsIcon.calendar size={16} className="mt-0.5 shrink-0 text-ds-ink-muted" /><p>{tripDates(next.startDate, next.endDate)}<span className="block font-semibold text-ds-coral-ink">{next.seatsLeft} of {next.capacity} places left</span></p></div>}
                  <div className="mt-4"><JoinTripButton /></div>
                  <p className="mt-2 text-center text-[0.75rem] text-ds-ink-muted">Members apply for a place. Your place is confirmed once the team verifies your payment.</p>
                </div>
              )}
              {trip.isPast ? (
                <>
                  <p className="text-[0.875rem] leading-relaxed text-ds-ink-muted">This trip has taken place. Message us to hear about the next one.</p>
                  <a href={wa} target="_blank" rel="noreferrer noopener" className={buttonClass({ size: 'lg', full: true, className: `mt-4 ${WHATSAPP_BUTTON}` })}>
                    <SocialIcon platform="whatsapp" size={18} /> Ask on WhatsApp
                  </a>
                </>
              ) : (
                <div id="request" className="scroll-mt-24 border-t border-ds-line pt-4">
                  <TripRequest
                    tripId={trip.id}
                    tripTitle={trip.title}
                    dates={upcoming.map((departure) => ({ value: departure.startDate, label: tripDates(departure.startDate, departure.endDate) }))}
                    whatsapp={tripNumbers}
                  />
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 rounded-ds-lg bg-ds-surface-raised p-4 shadow-ds-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/partners/enhakkore-mark.webp" alt="" className="h-11 w-11 shrink-0 rounded-full bg-ds-surface-raised object-contain p-1 ring-1 ring-ds-line" />
              <div className="min-w-0">
                <p className="text-[0.75rem] text-ds-ink-muted">Organised by</p>
                <p className="text-[0.9375rem] font-bold text-ds-ink">Enhakkore Travel</p>
              </div>
            </div>

            <div id="group" className="scroll-mt-24 rounded-ds-lg bg-ds-ink p-5 text-ds-surface">
              <p className="flex items-center gap-2 text-[1rem] font-bold"><DsIcon.chats size={20} /> Private trip group</p>
              <p className="mt-1.5 text-[0.8125rem] leading-relaxed opacity-80">Confirmed participants get access to this departure’s private group chat — live messages, the itinerary, documents, photos and announcements from the trip leader. Sign in with your member account to open it once your place is confirmed. Creating an account alone does not give access.</p>
              <a href="/chats?tab=groups" className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-full bg-ds-surface px-4 text-[0.8125rem] font-semibold text-ds-ink hover:opacity-90">My trip groups <DsIcon.arrowRight size={16} /></a>
            </div>

            {showPayment && (
              <div id="payment" className="scroll-mt-24 rounded-ds-lg bg-ds-surface-raised p-5 text-[0.875rem] shadow-ds-1">
                <p className="text-[1rem] font-bold text-ds-ink">How payment works</p>
                <p className="mt-1.5 leading-relaxed text-ds-ink-muted">{trip.paymentInstructions ?? 'Apply first. Once your application is approved, pay using the details below and send your confirmation on WhatsApp.'}</p>
                <div className="mt-3 grid gap-2">
                  {paymentOptions.map((option) => (
                    <div key={option.number} className="rounded-ds-md bg-ds-surface-sunken p-3.5">
                      <p className="text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted">{[option.method, option.kind].filter(Boolean).join(' · ') || 'Payment number'}</p>
                      <p className="mt-1 flex flex-wrap items-center justify-between gap-2 font-mono text-[1rem] font-bold text-ds-ink">{option.number} <CopyButton value={String(option.number)} /></p>
                      {option.name && <p className="text-ds-ink-muted">Name: {option.name}</p>}
                    </div>
                  ))}
                  {paymentOptions.length === 0 && tripMethods.map((method) => (
                    <div key={method.id} className="rounded-ds-md bg-ds-surface-sunken p-3.5">
                      <p className="font-bold text-ds-ink">{method.name}</p>
                      {method.accountName && <p className="text-ds-ink-muted">Name: {method.accountName}</p>}
                      {method.accountNumber && <p className="flex items-center justify-between gap-2 font-mono font-bold text-ds-ink">{method.accountNumber} <CopyButton value={method.accountNumber} /></p>}
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-[0.75rem] leading-relaxed text-ds-ink-muted">Confirm availability with us before sending money. A WhatsApp message is an enquiry, not a confirmed booking.</p>
              </div>
            )}
          </aside>
        </div>
      </div>

      {!trip.isPast && <JoinTripSheet slug={trip.slug} title={trip.title} departures={trip.departures} currency={trip.currency} tiers={trip.priceTiers} deposit={trip.depositAmount ?? null} />}

      {/* Phones and tablets: the price and the two actions always within reach. */}
      <div className="h-24 lg:hidden" aria-hidden />
      <div className="kb-hide fixed inset-x-0 bottom-0 z-40 border-t border-ds-line bg-ds-surface-raised/95 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur-xl lg:hidden">
        <div className={`${PAGE} flex items-center gap-2`}>
          {!trip.isPast && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-[1rem] font-bold leading-tight text-ds-ink">{formatMoney({ amount: fromPrice, currency: trip.currency })}<span className="ml-1 text-[0.75rem] font-normal text-ds-ink-muted">/ person</span></p>
              {next && <p className="truncate text-[0.75rem] text-ds-ink-muted">{next.seatsLeft} places left</p>}
            </div>
          )}
          {!trip.isPast && <JoinTripButton full={false} className="px-5">Join trip</JoinTripButton>}
          <a href={wa} target="_blank" rel="noreferrer noopener" aria-label="WhatsApp Enhakkore" className={buttonClass({ size: 'lg', className: `${WHATSAPP_BUTTON} ${trip.isPast ? 'flex-1' : 'w-12 px-0'}` })}>
            <SocialIcon platform="whatsapp" size={20} />{trip.isPast && ' WhatsApp'}
          </a>
        </div>
      </div>
      </div>
    </PublicShell>
  );
}
