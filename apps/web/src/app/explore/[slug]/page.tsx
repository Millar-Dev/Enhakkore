import type { Metadata } from 'next';
import Link from 'next/link';
import { DemoNotice } from '@/components/public/DemoNotice';
import { notFound } from 'next/navigation';
import { INFO_SOURCE_LABELS } from '@enhakkore/shared';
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
  VERIFIED: 'bg-safari-50 text-safari-700 ring-safari-100',
  BUSINESS_SUBMITTED: 'bg-clay-50 text-clay-700 ring-clay-100',
  UNVERIFIED: 'bg-sand text-ink-muted ring-line',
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
  const verifiedWhatsapp = !!place.whatsapp && source === 'VERIFIED';
  const roomTypes = ((place.roomTypes as string[] | undefined) ?? []).filter(Boolean);
  const photos = data.photos?.length ? data.photos : [place.coverImage, ...((place.gallery as string[] | undefined) ?? [])].filter((p): p is string => !!p);

  return (
    <PublicShell footer={false}>
      <div className="bnb bg-white text-[#222]">
      <div className="mx-auto max-w-[80rem] md:px-6 md:pt-6 lg:px-10">
        <PhotoCarousel photos={photos} title={String(place.name)} placeId={place.id} backHref={(place.category as { section?: string } | null)?.section ? `/explore?section=${(place.category as { section?: string }).section}` : '/explore'} />
        {data.photoSource === 'GOOGLE' && (
          <p className="px-5 pt-2 text-[0.6875rem] text-[#717171] md:px-0">
            Photos: Google{data.photoCredits?.length ? ' · ' : ''}
            {data.photoCredits?.slice(0, 4).map((c, i) => (
              <span key={c.name}>{i ? ', ' : ''}{c.uri ? <a href={c.uri} target="_blank" rel="noreferrer noopener" className="underline">{c.name}</a> : c.name}</span>
            ))}
          </p>
        )}
      </div>

      {/* Title sheet, centred like the reference. */}
      <section className="relative z-10 -mt-6 rounded-t-[1.75rem] bg-white px-5 pt-6 text-center md:mt-0 md:pt-8">
        <h1 className="mx-auto max-w-3xl text-[1.75rem] font-semibold leading-tight tracking-tight md:text-[2.1rem]">{String(place.name)}</h1>
        <p className="mt-2 text-[1rem] text-[#717171]">{kindOf({ id: place.id, slug: String(place.slug), category: place.category as never })} in {[place.area as string, placeLabel(place)].filter(Boolean).join(', ')}</p>
        {((place.facilities as string[]) ?? []).length > 0 && <p className="mt-1 text-[0.9375rem] text-[#717171]">{((place.facilities as string[]) ?? []).slice(0, 3).join(' · ')}</p>}
        <div className="mx-auto mt-5 grid max-w-xl grid-cols-3 items-center rounded-2xl border border-[#dddddd] py-4">
          <div>{data.rating ? <><p className="text-[1.15rem] font-semibold">{data.rating.average.toFixed(2)}</p><p className="text-[0.75rem] tracking-widest">★★★★★</p></> : <p className="text-[0.8125rem] font-semibold">New</p>}</div>
          <div className="border-x border-[#dddddd] px-2 text-[0.8125rem] font-semibold leading-tight">{INFO_SOURCE_LABELS[source]}</div>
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
            {place.sponsored ? <span className="rounded-full bg-clay-400 px-3 py-1.5 text-xs font-bold text-acacia-700">Sponsored</span> : null}
            {place.hiddenGem ? <span className="rounded-full bg-acacia-600 px-3 py-1.5 text-xs font-bold text-white">Hidden gem</span> : null}
            {data.rating && (
              <span className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-acacia-700 ring-1 ring-line">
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
          <div id="facilities" className="scroll-mt-20 border-t border-[#ebebeb] pt-8">
            {[...((place.facilities as string[]) ?? []), ...((place.amenities as string[]) ?? [])].length > 0 && (
              <>
                <h2 className="text-[1.35rem] font-semibold">What this place offers</h2>
                <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                  {[...new Set([...((place.facilities as string[]) ?? []), ...((place.amenities as string[]) ?? [])])].map((f) => (
                    <li key={f} className="flex items-center gap-3 text-[1rem]"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#222" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M20 6 9 17l-5-5" /></svg>{f}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <Facts
            items={[
              { label: 'Price range', value: place.priceRange as string },
              { label: 'Address', value: place.address as string },

            ]}
          />
          {hours.length > 0 && (
            <div>
              <p className="font-display text-xl text-acacia-700">Opening hours</p>
              <dl className="mt-3 divide-y divide-line rounded-xl border border-line bg-white">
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
            <p className="rounded-xl border border-safari-100 bg-safari-50 p-4 text-sm font-semibold text-safari-700">Availability (verified): {String(place.availabilityNote)}</p>
          ) : null}
          {place.menu || place.menuUrl ? (
            <div>
              <p className="font-display text-xl text-acacia-700">Menu</p>
              {place.menu ? <Prose text={String(place.menu)} className="mt-2 text-sm" /> : null}
              {place.menuUrl ? <a href={String(place.menuUrl)} target="_blank" rel="noreferrer noopener" className="mt-2 inline-block font-semibold text-acacia-600 underline">Open the menu ↗</a> : null}
            </div>
          ) : null}
          {place.offers ? (
            <div className="rounded-xl border border-clay-100 bg-clay-50 p-4">
              <p className="font-bold text-clay-700">Current offer</p>
              <Prose text={String(place.offers)} className="mt-1 text-sm" />
            </div>
          ) : null}
          {data.deals.map((deal) => (
            <div key={deal.id} className="rounded-xl border border-clay-100 bg-clay-50 p-4">
              <p className="font-bold text-clay-700">{String(deal.title)}</p>
              <Prose text={deal.description} className="mt-1 text-sm" />
            </div>
          ))}
          <div id="location" className="scroll-mt-20" />
          {place.latitude && place.longitude ? (
            data.photoSource === 'GOOGLE' ? (
              // Google content is shown with Google's own map (their terms), never on another map.
              <div className="border-t border-[#ebebeb] pt-8">
                <h2 className="text-[1.35rem] font-semibold">Where you’ll be</h2>
                {process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY ? (
                  <iframe title={`Map: ${String(place.name)}`} loading="lazy" className="mt-4 h-72 w-full rounded-2xl border-0" referrerPolicy="no-referrer-when-downgrade" src={`https://www.google.com/maps/embed/v1/place?key=${process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY}&q=${place.googlePlaceId ? `place_id:${String(place.googlePlaceId)}` : `${Number(place.latitude)},${Number(place.longitude)}`}`} />
                ) : null}
                <a href={`https://www.google.com/maps/search/?api=1&query=${Number(place.latitude)},${Number(place.longitude)}`} target="_blank" rel="noreferrer noopener" className="mt-3 inline-flex min-h-11 items-center rounded-lg border border-[#222] px-4 text-sm font-semibold">Open in Google Maps ↗</a>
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
                  <li key={review.id} className="rounded-xl border border-line bg-white p-4">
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
          <div className="rounded-[1.2rem] border border-line bg-white p-5 shadow-[var(--shadow-card)]">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-clay-600">How to book</p>
            <ul className="mt-2 grid gap-1.5 text-sm">
              <li className={place.bookingMode === 'ENQUIRY' ? 'text-ink' : 'text-ink-muted line-through'}>① Send a request through Enhakkore (free account)</li>
              <li className={verifiedWhatsapp ? 'text-ink' : 'text-ink-muted line-through'}>② Contact the business on its verified WhatsApp</li>
              <li className={place.bookingUrl ? 'text-ink' : 'text-ink-muted line-through'}>③ Use its own reservation link</li>
            </ul>
            <div id="book" className="mt-4 scroll-mt-20">
              {place.bookingMode === 'ENQUIRY' && enquiryType === 'ROOM' && (
                <HotelEnquiryForm placeId={place.id} placeName={String(place.name)} roomTypes={roomTypes} whatsappHref={waHref(settings, 'place', String(place.name))} />
              )}
              {place.bookingMode === 'ENQUIRY' && enquiryType === 'TABLE' && (
                <RestaurantReservationForm placeId={place.id} placeName={String(place.name)} whatsappHref={waHref(settings, 'place', String(place.name))} />
              )}
              {place.bookingMode === 'ENQUIRY' && enquiryType === 'VENUE' && (
                <VenueEnquiryForm placeId={place.id} placeName={String(place.name)} whatsappHref={waHref(settings, 'place', String(place.name))} />
              )}
              {place.bookingMode === 'ENQUIRY' && enquiryType === 'PLACE' && (
                <EnquiryForm type="PLACE" subjectType="PLACE" subjectId={place.id} subjectTitle={String(place.name)} heading="Ask about this place" whatsappHref={waHref(settings, 'place', String(place.name))} />
              )}
            </div>
            {enquiryType === 'ROOM' && place.bookingMode === 'ENQUIRY' && (
              <p className="mt-3 text-xs leading-relaxed text-ink-muted">Live room availability is not connected. Availability and prices are confirmed with the property.</p>
            )}
            {verifiedWhatsapp && (
              <a href={`https://wa.me/${String(place.whatsapp).replace(/\D/g, '')}`} target="_blank" rel="noreferrer noopener" className="mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full border border-[#1f9d55] text-sm font-bold text-[#1f9d55]">
                <SocialIcon platform="whatsapp" size={18} /> WhatsApp the business (verified)
              </a>
            )}
            {place.bookingUrl ? (
              <a href={String(place.bookingUrl)} target="_blank" rel="noreferrer noopener" className="mt-3 inline-flex h-11 w-full items-center justify-center rounded-full bg-acacia-600 text-sm font-bold text-white">
                Reserve on their website ↗
              </a>
            ) : null}
            <a href={waHref(settings, 'place', String(place.name))} target="_blank" rel="noreferrer noopener" className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#1f9d55] text-sm font-bold text-white">
              <SocialIcon platform="whatsapp" size={18} /> Ask Enhakkore on WhatsApp
            </a>
          </div>
          <div className="rounded-[1.2rem] border border-line bg-white p-5 text-sm">
            <p className="font-bold text-acacia-700">Contact the place</p>
            <div className="mt-3 grid gap-2">
              {place.phone ? <a className="inline-flex min-h-10 items-center font-semibold text-acacia-600 [overflow-wrap:anywhere]" href={`tel:${String(place.phone).replace(/\s/g, '')}`}>{String(place.phone)}</a> : null}
              {place.whatsapp ? <a className="inline-flex min-h-10 items-center font-semibold text-acacia-600 [overflow-wrap:anywhere]" target="_blank" rel="noreferrer noopener" href={`https://wa.me/${String(place.whatsapp).replace(/\D/g, '')}`}>WhatsApp {String(place.whatsapp)}</a> : null}
              {place.email ? <a className="inline-flex min-h-10 items-center font-semibold text-acacia-600 [overflow-wrap:anywhere]" href={`mailto:${place.email}`}>{String(place.email)}</a> : null}
              {(place.website || socials.length > 0) && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {place.website ? <a className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[#06152a] px-4 font-semibold text-white" target="_blank" rel="noreferrer noopener" href={String(place.website)}>🌐 Website</a> : null}
                  {socials.map((link) => (
                    <a key={link.url} className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line px-4 font-semibold text-ink hover:border-clay-400" target="_blank" rel="noreferrer noopener" href={link.url}>{SOCIAL_ICON[link.label] ?? '🔗'} {link.label}</a>
                  ))}
                </div>
              )}
              {place.address ? <p className="text-ink-soft">📍 {String(place.address)}</p> : null}
              {place.latitude && place.longitude ? <a className="inline-flex min-h-10 items-center font-semibold text-acacia-600" href={`/explore?go=${place.slug}`}>🧭 Directions, turn by turn</a> : null}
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
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 text-center text-sm font-semibold text-[#222] backdrop-blur md:hidden">Demo listing — an example only, it cannot be booked</div>
      ) : (
      <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-2 border-t border-line bg-white/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur md:hidden">
        {place.phone ? (
          <a href={`tel:${String(place.phone).replace(/\s/g, '')}`} className="flex h-12 w-14 shrink-0 flex-col items-center justify-center text-[0.6875rem] font-semibold text-acacia-700">
            <span aria-hidden className="text-lg leading-none">📞</span>Call
          </a>
        ) : null}
        <a href={verifiedWhatsapp ? `https://wa.me/${String(place.whatsapp).replace(/\D/g, '')}` : waHref(settings, 'place', String(place.name))} target="_blank" rel="noreferrer noopener" className="flex h-12 w-16 shrink-0 flex-col items-center justify-center text-[0.6875rem] font-semibold text-[#1f9d55]">
          <SocialIcon platform="whatsapp" size={20} />WhatsApp
        </a>
        <a href={place.bookingMode === 'ENQUIRY' ? '#book' : place.bookingUrl ? String(place.bookingUrl) : '#book'} className="inline-flex h-12 flex-1 items-center justify-center rounded-xl bg-[#E31C5F] text-[0.9375rem] font-semibold text-white">
          {enquiryType === 'ROOM' ? 'Enquire / book' : enquiryType === 'TABLE' ? 'Reserve a table' : 'Enquire'}
        </a>
      </div>
      )}
      </div>
    </PublicShell>
  );
}
