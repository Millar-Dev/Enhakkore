import type { Metadata } from 'next';
import Link from 'next/link';
import { DemoNotice } from '@/components/public/DemoNotice';
import { notFound } from 'next/navigation';
import { INFO_SOURCE_LABELS, ROOM_KINDS, detailsOf, listingKindOf, reserveMessage, roomsOf, whatsappLink } from '@enhakkore/shared';
import { PlaceLocation } from '@/components/maps/PlaceLocation';
import { PublicShell } from '@/components/layout/PublicShell';
import { EnquiryForm, ReportButton, SaveButton } from '@/components/public/Actions';
import { Facts, Gallery, Prose, VideoBlock } from '@/components/public/Cards';
import { ReviewForm } from '@/components/public/ReviewForm';
import { SmartImage } from '@/components/public/SmartImage';
import { SocialIcon } from '@/components/site/SocialIcon';
import { HotelEnquiryForm, RestaurantReservationForm, VenueEnquiryForm } from '@/components/public/Reservations';
import { ShareButton, TrackView } from '@/components/public/Track';
import { apiGet } from '@/lib/api';
import { PhotoCarousel, RememberView, WishlistHost } from '@/components/explore/BnbClient';
import { kindOf } from '@/components/explore/BnbUI';
import { placeLabel, type Listing } from '@/lib/public';
import { getSite, waHref } from '@/lib/site';

export const revalidate = 60;

interface PlaceResponse {
  place: Listing;
  photos?: string[];
  photoSource?: 'OWN' | 'GOOGLE' | null;
  photoCredits?: { name: string; uri: string | null }[];
  rating: { average: number; count: number } | null;
  reviews: { id: string; rating: number; body: string; createdAt: string; author: { name: string; country: string | null } }[];
  deals: Listing[];
}

const load = (slug: string) => apiGet<PlaceResponse>(`/public/places/${slug}`, 60);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const data = await load((await params).slug);
  return data ? { title: String(data.place.name), description: data.place.summary ?? undefined } : { title: 'Place' };
}

const SOURCE_TONE: Record<string, string> = {
  VERIFIED: 'bg-ds-success-soft text-safari-700 ring-safari-100',
  BUSINESS_SUBMITTED: 'bg-ds-primary-soft text-ds-primary-strong ring-clay-100',
  UNVERIFIED: 'bg-ds-surface-sunken text-ink-muted ring-line',
};

const SOCIAL_ICON: Record<string, string> = { Instagram: '📸', TikTok: '🎵', Facebook: '👍', X: '𝕏', YouTube: '▶️', WhatsApp: '💬', LinkedIn: '💼' };

export default async function PlacePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [data, { settings }] = await Promise.all([load(slug), getSite()]);
  if (!data) notFound();
  const place = data.place;
  const hours = (place.openingHours as { days: string; hours: string }[]) ?? [];
  const socials = (place.socials as { label: string; url: string }[]) ?? [];
  const source = String(place.infoSource);
  const enquiryType = place.enquiryKind === 'ROOM' ? 'ROOM' : place.enquiryKind === 'TABLE' ? 'TABLE' : place.enquiryKind === 'VENUE' ? 'VENUE' : 'PLACE';
  const kind = listingKindOf(place.category as { name?: string; slug?: string; section?: string } | null);
  const rooms = roomsOf(place.roomTypes);
  const details = detailsOf(place.details);
  const roomTypes = rooms.map((r) => r.name || ROOM_KINDS.find((k) => k.value === r.kind)?.label || '').filter(Boolean);
  // Reservations go straight to the place's own WhatsApp, with a message saying they found it on Enhakkore.
  const placeWa = place.whatsapp && place.bookingMode !== 'NONE' ? String(place.whatsapp) : null;
  const reserveHref = (room?: string) => (placeWa ? whatsappLink(placeWa, reserveMessage(String(place.name), kind, { room })) : null);
  const money = (n: number, c = 'TZS') => `${c} ${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  const list = (x: unknown) => (Array.isArray(x) ? (x as string[]).filter(Boolean) : []);
  const hasRules = ['checkInFrom', 'checkInUntil', 'checkOutFrom', 'checkOutUntil', 'children', 'pets', 'smoking', 'parties', 'cancellation'].some((k) => details[k]) || list(details.payments).length > 0;
  const photos = data.photos?.length ? data.photos : [place.coverImage, ...((place.gallery as string[] | undefined) ?? [])].filter((p): p is string => !!p);

  return (
    <PublicShell footer={false}>
      <div className="bnb bg-ds-surface-raised text-ds-ink">
      <div className="mx-auto max-w-[80rem] md:px-6 md:pt-6 lg:px-10">
        <PhotoCarousel photos={photos} title={String(place.name)} placeId={place.id} backHref={(place.category as { section?: string } | null)?.section ? `/explore?section=${(place.category as { section?: string }).section}` : '/explore'} />
        {data.photoSource === 'GOOGLE' && (
          <p className="px-5 pt-2 text-[0.6875rem] text-ds-ink-muted md:px-0">
            Photos: Google{data.photoCredits?.length ? ' · ' : ''}
            {data.photoCredits?.slice(0, 4).map((c, i) => (
              <span key={c.name}>{i ? ', ' : ''}{c.uri ? <a href={c.uri} target="_blank" rel="noreferrer noopener" className="underline">{c.name}</a> : c.name}</span>
            ))}
          </p>
        )}
      </div>

      {/* Title sheet, centred like the reference. */}
      <section className="relative z-10 -mt-6 rounded-t-[1.75rem] bg-ds-surface-raised px-5 pt-6 text-center md:mt-0 md:pt-8">
        <h1 className="mx-auto max-w-3xl text-[1.75rem] font-semibold leading-tight tracking-tight md:text-[2.1rem]">{String(place.name)}</h1>
        <p className="mt-2 text-[1rem] text-ds-ink-muted">{kindOf({ id: place.id, slug: String(place.slug), category: place.category as never })} in {[place.area as string, placeLabel(place)].filter(Boolean).join(', ')}</p>
        {((place.facilities as string[]) ?? []).length > 0 && <p className="mt-1 text-[0.9375rem] text-ds-ink-muted">{((place.facilities as string[]) ?? []).slice(0, 3).join(' · ')}</p>}
        <div className="mx-auto mt-5 grid max-w-xl grid-cols-3 items-center rounded-2xl border border-ds-line py-4">
          <div>{data.rating ? <><p className="text-[1.15rem] font-semibold">{data.rating.average.toFixed(2)}</p><p className="text-[0.75rem] tracking-widest">★★★★★</p></> : <p className="text-[0.8125rem] font-semibold">New</p>}</div>
          <div className="border-x border-ds-line px-2 text-[0.8125rem] font-semibold leading-tight">{INFO_SOURCE_LABELS[source]}</div>
          <div><p className="text-[1.15rem] font-semibold">{data.rating?.count ?? 0}</p><p className="text-[0.75rem] underline">Reviews</p></div>
        </div>
      </section>
      <section className="mx-auto grid max-w-[80rem] gap-10 px-5 py-6 md:px-6 md:py-10 lg:grid-cols-[1.6fr_1fr] lg:px-10">
        <div id="overview" className="scroll-mt-20 space-y-8">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-3 py-1.5 text-xs font-bold ring-1 ${SOURCE_TONE[source] ?? SOURCE_TONE.UNVERIFIED}`}>
              {INFO_SOURCE_LABELS[source]}
              {place.lastVerifiedAt && source === 'VERIFIED' ? ` · ${new Date(String(place.lastVerifiedAt)).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}` : ''}
            </span>
            {place.sponsored ? <span className="rounded-full bg-ds-primary px-3 py-1.5 text-xs font-bold text-ds-primary-ink">Sponsored</span> : null}
            {place.hiddenGem ? <span className="rounded-full bg-ds-primary px-3 py-1.5 text-xs font-bold text-ds-primary-ink">Hidden gem</span> : null}
            {data.rating && (
              <span className="rounded-full bg-ds-surface-raised px-3 py-1.5 text-xs font-bold text-acacia-700 ring-1 ring-line">
                ★ {data.rating.average} · {data.rating.count} member review{data.rating.count === 1 ? '' : 's'}
              </span>
            )}
            <ShareButton subjectType="PLACE" subjectId={place.id} title={String(place.name)} />
            <TrackView subjectType="PLACE" subjectId={place.id} />
          </div>
          {place.isDemo ? <DemoNotice what="listing" /> : null}
          {(place.imageCredit || String(place.sourceUrl ?? '').includes('openstreetmap.org')) && (
            <p className="text-xs text-ink-muted">
              {place.imageCredit ? <span>{String(place.imageCredit)}. </span> : null}
              {String(place.sourceUrl ?? '').includes('openstreetmap.org') ? <>Location and details: <a href={String(place.sourceUrl)} target="_blank" rel="noreferrer noopener" className="underline">© OpenStreetMap contributors</a> (ODbL).</> : null}
            </p>
          )}
          {source !== 'VERIFIED' && (
            <p className="rounded-xl bg-[color:var(--color-cream)] p-4 text-sm leading-relaxed text-ink-soft">
              {source === 'BUSINESS_SUBMITTED'
                ? 'These details were provided by the business and have not been checked by Enhakkore. Confirm prices, opening hours and availability directly.'
                : 'These details have not yet been verified. Confirm prices, opening hours and availability directly with the place before you go.'}
            </p>
          )}
          {place.summary && <p className="font-display text-2xl leading-snug text-acacia-700">{place.summary}</p>}
          <Prose text={place.description} />
          <div id="facilities" className="scroll-mt-20 border-t border-ds-line pt-8">
            {[...((place.facilities as string[]) ?? []), ...((place.amenities as string[]) ?? [])].length > 0 && (
              <>
                <h2 className="text-[1.35rem] font-semibold">What this place offers</h2>
                <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                  {[...new Set([...((place.facilities as string[]) ?? []), ...((place.amenities as string[]) ?? [])])].map((f) => (
                    <li key={f} className="flex items-center gap-3 text-[1rem]"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0b0e16" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M20 6 9 17l-5-5" /></svg>{f}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
          {rooms.length > 0 && (
            <div id="rooms" className="scroll-mt-20 border-t border-ds-line pt-8">
              <h2 className="text-[1.35rem] font-semibold">Rooms</h2>
              <ul className="mt-4 grid gap-4">
                {rooms.map((r, i) => (
                  <li key={i} className="overflow-hidden rounded-2xl border border-ds-line">
                    {(r.photos?.length ?? 0) > 0 && (
                      <div className="no-scrollbar flex snap-x gap-1 overflow-x-auto">
                        {r.photos!.map((ph) => (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img key={ph} src={ph} alt="" loading="lazy" className="aspect-[4/3] w-[85%] shrink-0 snap-start object-cover sm:w-1/2" />
                        ))}
                      </div>
                    )}
                    <div className="p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-[1.05rem] font-semibold">{r.name || ROOM_KINDS.find((k) => k.value === r.kind)?.label || 'Room'}</p>
                          <p className="mt-0.5 text-sm text-ds-ink-muted">{[r.beds, r.guests ? `${r.guests} guest${r.guests === 1 ? '' : 's'}` : null, r.sizeM2 ? `${r.sizeM2} m²` : null].filter(Boolean).join(' · ')}</p>
                        </div>
                        {r.price ? <p className="text-right"><span className="text-[1.05rem] font-semibold">{money(Number(r.price), r.currency)}</span><span className="block text-xs text-ds-ink-muted">{r.priceNote || 'per night'}</span></p> : null}
                      </div>
                      {(r.amenities?.length ?? 0) > 0 && <p className="mt-2 text-sm text-ds-ink">{r.amenities!.join(' · ')}</p>}
                      {reserveHref(r.name) && !place.isDemo && (
                        <a href={reserveHref(r.name || undefined)!} target="_blank" rel="noreferrer noopener" className="mt-3 inline-flex h-11 items-center gap-2 rounded-xl bg-ds-success px-4 text-sm font-semibold text-ds-surface"><SocialIcon platform="whatsapp" size={18} /> Reserve this room</a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(details.cuisines || details.meals || details.dressCode || details.entryFee || details.ageLimit || details.music || details.capacity || details.capacitySeated || details.capacityStanding || details.eventTypes || details.duration || details.bestTime || details.whatToBring || details.stars || details.languages) ? (
            <Facts
              items={[
                { label: 'Rating', value: details.stars ? '★'.repeat(Number(details.stars)) : '' },
                { label: 'Cuisine', value: list(details.cuisines).join(', ') },
                { label: 'Meals', value: list(details.meals).join(', ') },
                { label: 'Music', value: String(details.music ?? '') },
                { label: 'Entry', value: String(details.entryFee ?? '') },
                { label: 'Age limit', value: String(details.ageLimit ?? '') },
                { label: 'Dress code', value: String(details.dressCode ?? '') },
                { label: 'Capacity', value: details.capacitySeated || details.capacityStanding ? [details.capacitySeated ? `${details.capacitySeated} seated` : '', details.capacityStanding ? `${details.capacityStanding} standing` : ''].filter(Boolean).join(' · ') : String(details.capacity ?? '') },
                { label: 'Events', value: list(details.eventTypes).join(', ') },
                { label: 'Typical visit', value: String(details.duration ?? '') },
                { label: 'Best time', value: String(details.bestTime ?? '') },
                { label: 'Bring', value: String(details.whatToBring ?? '') },
                { label: 'Languages', value: list(details.languages).join(', ') },
              ].filter((x) => x.value)}
            />
          ) : null}
          {hasRules && (
            <div className="border-t border-ds-line pt-8">
              <h2 className="text-[1.35rem] font-semibold">House rules</h2>
              <dl className="mt-4 divide-y divide-ds-line rounded-2xl border border-ds-line text-sm">
                {[
                  ['Check-in', [details.checkInFrom, details.checkInUntil].filter(Boolean).join(' – ')],
                  ['Check-out', [details.checkOutFrom, details.checkOutUntil].filter(Boolean).join(' – ')],
                  ['Children', details.children],
                  ['Pets', details.pets],
                  ['Smoking', details.smoking],
                  ['Parties', details.parties],
                  ['Cancellation', details.cancellation],
                  ['Payment', list(details.payments).join(', ')],
                ].filter(([, val]) => val).map(([k, val]) => (
                  <div key={String(k)} className="flex justify-between gap-4 px-4 py-3"><dt className="text-ds-ink-muted">{String(k)}</dt><dd className="text-right font-semibold">{String(val)}</dd></div>
                ))}
              </dl>
            </div>
          )}
          <Facts
            items={[
              { label: 'Price range', value: place.priceRange as string },
              { label: 'Address', value: place.address as string },

            ]}
          />
          {hours.length > 0 && (
            <div>
              <p className="font-display text-xl text-acacia-700">Opening hours</p>
              <dl className="mt-3 divide-y divide-line rounded-xl border border-line bg-ds-surface-raised">
                {hours.map((row) => (
                  <div key={row.days} className="flex justify-between px-4 py-2.5 text-sm">
                    <dt className="text-ink-muted">{row.days}</dt>
                    <dd className="font-semibold text-ink">{row.hours}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {place.availabilityNote ? (
            <p className="rounded-xl border border-safari-100 bg-ds-success-soft p-4 text-sm font-semibold text-safari-700">Availability (verified): {String(place.availabilityNote)}</p>
          ) : null}
          {place.menu || place.menuUrl ? (
            <div>
              <p className="font-display text-xl text-acacia-700">Menu</p>
              {place.menu ? <Prose text={String(place.menu)} className="mt-2 text-sm" /> : null}
              {place.menuUrl ? <a href={String(place.menuUrl)} target="_blank" rel="noreferrer noopener" className="mt-2 inline-block font-semibold text-ds-primary-strong underline">Open the menu ↗</a> : null}
            </div>
          ) : null}
          {place.offers ? (
            <div className="rounded-xl border border-clay-100 bg-ds-primary-soft p-4">
              <p className="font-bold text-ds-primary-strong">Current offer</p>
              <Prose text={String(place.offers)} className="mt-1 text-sm" />
            </div>
          ) : null}
          {data.deals.map((deal) => (
            <div key={deal.id} className="rounded-xl border border-clay-100 bg-ds-primary-soft p-4">
              <p className="font-bold text-ds-primary-strong">{String(deal.title)}</p>
              <Prose text={deal.description} className="mt-1 text-sm" />
            </div>
          ))}
          <div id="location" className="scroll-mt-20" />
          {place.latitude && place.longitude ? (
            data.photoSource === 'GOOGLE' ? (
              // Google content is shown with Google's own map (their terms), never on another map.
              <div className="border-t border-ds-line pt-8">
                <h2 className="text-[1.35rem] font-semibold">Where you’ll be</h2>
                {process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY ? (
                  <iframe title={`Map: ${String(place.name)}`} loading="lazy" className="mt-4 h-72 w-full rounded-2xl border-0" referrerPolicy="no-referrer-when-downgrade" src={`https://www.google.com/maps/embed/v1/place?key=${process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY}&q=${place.googlePlaceId ? `place_id:${String(place.googlePlaceId)}` : `${Number(place.latitude)},${Number(place.longitude)}`}`} />
                ) : null}
                <a href={`https://www.google.com/maps/search/?api=1&query=${Number(place.latitude)},${Number(place.longitude)}`} target="_blank" rel="noreferrer noopener" className="mt-3 inline-flex min-h-11 items-center rounded-lg border border-ds-ink px-4 text-sm font-semibold">Open in Google Maps ↗</a>
              </div>
            ) : (
              <PlaceLocation name={String(place.name)} slug={String(place.slug)} latitude={Number(place.latitude)} longitude={Number(place.longitude)} />
            )
          ) : null}
          <VideoBlock url={place.videoUrl} />


          <div>
            <p className="font-display text-2xl text-acacia-700">Member reviews</p>
            {data.reviews.length === 0 ? (
              <p className="mt-2 text-sm text-ink-muted">No reviews yet. Reviews come only from Enhakkore members and are checked before they appear.</p>
            ) : (
              <ul className="mt-4 space-y-3">
                {data.reviews.map((review) => (
                  <li key={review.id} className="rounded-xl border border-line bg-ds-surface-raised p-4">
                    <p className="text-sm font-bold text-acacia-700">{'★'.repeat(review.rating)}<span className="text-line-strong">{'★'.repeat(5 - review.rating)}</span></p>
                    <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink-soft">{review.body}</p>
                    <p className="mt-2 text-xs text-ink-muted">{review.author.name}{review.author.country ? `, ${review.author.country}` : ''} · {new Date(review.createdAt).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}</p>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4">
              <ReviewForm slug={slug} />
            </div>
          </div>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-28 lg:self-start">
          <div className="rounded-[1.2rem] border border-line bg-ds-surface-raised p-5 shadow-[var(--shadow-card)]">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-ds-primary-strong">{kind === 'STAY' ? 'Reserve a room' : kind === 'FOOD' || kind === 'NIGHTLIFE' ? 'Reserve' : 'Book or ask'}</p>
            {placeWa && !place.isDemo ? (
              <>
                <a href={reserveHref()!} target="_blank" rel="noreferrer noopener" className="mt-3 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-ds-success text-[0.9375rem] font-bold text-ds-surface"><SocialIcon platform="whatsapp" size={20} /> Reserve on WhatsApp</a>
                <p className="mt-2 text-xs leading-relaxed text-ink-muted">Your message goes straight to {String(place.name)}, saying you found them on Enhakkore Travel &amp; Impact. They confirm availability and price with you.</p>
              </>
            ) : null}
            <div id="book" className={placeWa ? 'hidden' : 'mt-4 scroll-mt-20'}>
              {(place.bookingMode === 'ENQUIRY' || place.bookingMode === 'WHATSAPP') && enquiryType === 'ROOM' && (
                <HotelEnquiryForm placeId={place.id} placeName={String(place.name)} roomTypes={roomTypes} whatsappHref={waHref(settings, 'place', String(place.name))} />
              )}
              {(place.bookingMode === 'ENQUIRY' || place.bookingMode === 'WHATSAPP') && enquiryType === 'TABLE' && (
                <RestaurantReservationForm placeId={place.id} placeName={String(place.name)} whatsappHref={waHref(settings, 'place', String(place.name))} />
              )}
              {(place.bookingMode === 'ENQUIRY' || place.bookingMode === 'WHATSAPP') && enquiryType === 'VENUE' && (
                <VenueEnquiryForm placeId={place.id} placeName={String(place.name)} whatsappHref={waHref(settings, 'place', String(place.name))} />
              )}
              {(place.bookingMode === 'ENQUIRY' || place.bookingMode === 'WHATSAPP') && enquiryType === 'PLACE' && (
                <EnquiryForm type="PLACE" subjectType="PLACE" subjectId={place.id} subjectTitle={String(place.name)} heading="Ask about this place" whatsappHref={waHref(settings, 'place', String(place.name))} />
              )}
            </div>
            {enquiryType === 'ROOM' && !placeWa && place.bookingMode !== 'NONE' && place.bookingMode !== 'EXTERNAL' && (
              <p className="mt-3 text-xs leading-relaxed text-ink-muted">Live room availability is not connected. Availability and prices are confirmed with the property.</p>
            )}
            {place.bookingUrl ? (
              <a href={String(place.bookingUrl)} target="_blank" rel="noreferrer noopener" className="mt-3 inline-flex h-11 w-full items-center justify-center rounded-full bg-ds-primary text-sm font-bold text-ds-primary-ink">
                Reserve on their website ↗
              </a>
            ) : null}
            {!placeWa && (
              <a href={waHref(settings, 'place', String(place.name))} target="_blank" rel="noreferrer noopener" className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-ds-success text-sm font-bold text-ds-surface">
                <SocialIcon platform="whatsapp" size={18} /> Ask Enhakkore on WhatsApp
              </a>
            )}
          </div>
          <div className="rounded-[1.2rem] border border-line bg-ds-surface-raised p-5 text-sm">
            <p className="font-bold text-acacia-700">Contact the place</p>
            <div className="mt-3 grid gap-2">
              {place.phone ? <a className="inline-flex min-h-10 items-center font-semibold text-ds-primary-strong [overflow-wrap:anywhere]" href={`tel:${String(place.phone).replace(/\s/g, '')}`}>{String(place.phone)}</a> : null}
              {place.whatsapp ? <a className="inline-flex min-h-10 items-center font-semibold text-ds-primary-strong [overflow-wrap:anywhere]" target="_blank" rel="noreferrer noopener" href={`https://wa.me/${String(place.whatsapp).replace(/\D/g, '')}`}>WhatsApp {String(place.whatsapp)}</a> : null}
              {place.email ? <a className="inline-flex min-h-10 items-center font-semibold text-ds-primary-strong [overflow-wrap:anywhere]" href={`mailto:${place.email}`}>{String(place.email)}</a> : null}
              {(place.website || socials.length > 0) && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {place.website ? <a className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-ds-primary px-4 font-semibold text-ds-primary-ink" target="_blank" rel="noreferrer noopener" href={String(place.website)}>🌐 Website</a> : null}
                  {socials.map((link) => (
                    <a key={link.url} className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line px-4 font-semibold text-ink hover:border-ds-primary" target="_blank" rel="noreferrer noopener" href={link.url}>{SOCIAL_ICON[link.label] ?? '🔗'} {link.label}</a>
                  ))}
                </div>
              )}
              {place.address ? <p className="text-ink-soft">📍 {String(place.address)}</p> : null}
              {place.latitude && place.longitude ? <a className="inline-flex min-h-10 items-center font-semibold text-ds-primary-strong" href={`/explore?go=${place.slug}`}>🧭 Directions, turn by turn</a> : null}
              {!place.phone && !place.whatsapp && !place.email && !place.website && socials.length === 0 && <p className="text-ink-muted">No direct contact details listed — message Enhakkore and we will help.</p>}
            </div>
            <div className="mt-4"><ReportButton targetType="PLACE" targetId={place.id} /></div>
          </div>
        </aside>
      </section>

      <WishlistHost />
      <RememberView place={{ id: place.id, slug: String(place.slug), name: String(place.name), coverImage: photos[0] ?? null, category: place.category as never, city: place.city as never, infoSource: place.infoSource as string, isDemo: !!place.isDemo }} />
      {/* Phones: call, WhatsApp and enquire always within reach (never on a demo listing). */}
      <div className="h-24 md:hidden" aria-hidden />
      {place.isDemo ? (
        <div className="kb-hide fixed inset-x-0 bottom-0 z-40 border-t border-line bg-ds-surface-raised/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 text-center text-sm font-semibold text-ds-ink backdrop-blur md:hidden">Demo listing — an example only, it cannot be booked</div>
      ) : (
      <div className="kb-hide fixed inset-x-0 bottom-0 z-40 flex items-center gap-2 border-t border-line bg-ds-surface-raised/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur md:hidden">
        {place.phone ? (
          <a href={`tel:${String(place.phone).replace(/\s/g, '')}`} className="flex h-12 w-14 shrink-0 flex-col items-center justify-center text-[0.6875rem] font-semibold text-acacia-700">
            <span aria-hidden className="text-lg leading-none">📞</span>Call
          </a>
        ) : null}
        {!placeWa && (
          <a href={waHref(settings, 'place', String(place.name))} target="_blank" rel="noreferrer noopener" className="flex h-12 w-16 shrink-0 flex-col items-center justify-center text-[0.6875rem] font-semibold text-ds-success">
            <SocialIcon platform="whatsapp" size={20} />WhatsApp
          </a>
        )}
        <a href={placeWa ? reserveHref()! : place.bookingMode === 'EXTERNAL' && place.bookingUrl ? String(place.bookingUrl) : rooms.length ? '#rooms' : '#book'} target={placeWa || place.bookingMode === 'EXTERNAL' ? '_blank' : undefined} rel="noreferrer noopener" className={`inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-xl text-[0.9375rem] font-semibold ${placeWa ? 'bg-ds-success text-ds-surface' : 'bg-ds-primary text-ds-primary-ink'}`}>
          {placeWa ? <SocialIcon platform="whatsapp" size={20} /> : null}{kind === 'STAY' ? 'Reserve a room' : kind === 'FOOD' || kind === 'NIGHTLIFE' ? 'Reserve a table' : placeWa ? 'Reserve on WhatsApp' : 'Enquire'}
        </a>
      </div>
      )}
      </div>
    </PublicShell>
  );
}
