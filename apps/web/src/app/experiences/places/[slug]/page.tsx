import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ROOM_KINDS, detailsOf, roomsOf } from '@enhakkore/shared';
import { PublicShell } from '@/components/layout/PublicShell';
import { ReportButton } from '@/components/public/Actions';
import { Facts, Prose, VideoBlock } from '@/components/public/Cards';
import { ReviewForm } from '@/components/public/ReviewForm';
import { ShareButton, TrackView } from '@/components/public/Track';
import { PhotoCarousel, RememberView, WishlistHost } from '@/components/explore/BnbClient';
import { kindOf } from '@/components/explore/BnbUI';
import { SocialIcon } from '@/components/site/SocialIcon';
import { apiGet } from '@/lib/api';
import { PlaceBadges } from '@/components/experiences/PlaceBadges';
import { placeLabel, type Listing } from '@/lib/public';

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

interface Video { url: string; title?: string; poster?: string; addedAt?: string }

const load = (slug: string) => apiGet<PlaceResponse>(`/public/places/${slug}`, 60);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const data = await load((await params).slug);
  return data ? { title: String(data.place.name), description: data.place.summary ?? undefined } : { title: 'Place' };
}

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'media', label: 'Media' },
  { key: 'visit', label: 'Our Visit' },
  { key: 'contact', label: 'Contact' },
] as const;
type Tab = (typeof TABS)[number]['key'];

const SOCIAL_ICON: Record<string, string> = { Instagram: '📸', TikTok: '🎵', Facebook: '👍', X: '𝕏', YouTube: '▶️', WhatsApp: '💬', LinkedIn: '💼' };
const day = (iso: unknown) => new Date(String(iso)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export default async function PlaceProfile({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const data = await load(slug);
  if (!data) notFound();
  const tab: Tab = (TABS.find((t) => t.key === sp.tab)?.key ?? 'overview') as Tab;
  const place = data.place;
  const hours = (place.openingHours as { days: string; hours: string }[]) ?? [];
  const socials = (place.socials as { label: string; url: string }[]) ?? [];
  const rooms = roomsOf(place.roomTypes);
  const details = detailsOf(place.details);
  const list = (x: unknown) => (Array.isArray(x) ? (x as string[]).filter(Boolean) : []);
  const photos = data.photos?.length ? data.photos : [place.coverImage, ...((place.gallery as string[] | undefined) ?? [])].filter((p): p is string => !!p);
  const videos: Video[] = [...((place.videos as Video[] | undefined) ?? []).filter((v) => v?.url)];
  if (place.videoUrl && !videos.some((v) => v.url === place.videoUrl)) videos.push({ url: String(place.videoUrl), title: String(place.name) });
  videos.sort((a, b) => String(b.addedAt ?? '').localeCompare(String(a.addedAt ?? '')));
  const section = (place.category as { section?: string } | null)?.section;
  const offers = [...new Set([...list(place.facilities), ...list(place.amenities)])];
  const hasContact = place.phone || place.whatsapp || place.email || place.website || socials.length > 0 || place.address;

  return (
    <PublicShell app footer={false}>
      <div className="bg-white pb-24 text-[#0b0e16]" data-testid="place-profile">
        <div className="mx-auto max-w-[64rem] md:px-6 md:pt-6">
          <PhotoCarousel photos={photos} title={String(place.name)} placeId={place.id} backHref={section ? `/experiences?section=${section}` : '/experiences'} />
          {data.photoSource === 'GOOGLE' && (
            <p className="px-4 pt-2 text-[0.6875rem] text-[#5d6474] md:px-0">
              Photos: Google{data.photoCredits?.length ? ' · ' : ''}
              {data.photoCredits?.slice(0, 4).map((c, i) => (
                <span key={c.name}>{i ? ', ' : ''}{c.uri ? <a href={c.uri} target="_blank" rel="noreferrer noopener" className="underline">{c.name}</a> : c.name}</span>
              ))}
            </p>
          )}
        </div>

        <section className="relative z-10 mx-auto -mt-5 max-w-[64rem] rounded-t-[1.5rem] bg-white px-4 pt-5 md:mt-0 md:px-6">
          <h1 className="text-[1.5rem] font-bold leading-tight text-[#111521] md:text-[2rem]">{String(place.name)}</h1>
          <p className="mt-1 text-[0.9375rem] text-[#5d6474]">{kindOf({ id: place.id, slug: String(place.slug), category: place.category as never })}{placeLabel(place) || place.area ? ` · ${[place.area as string, placeLabel(place)].filter(Boolean).join(', ')}` : ''}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <PlaceBadges place={place} />
            {data.rating ? <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-[#111521] ring-1 ring-[#e9e4da]">★ {data.rating.average} · {data.rating.count} member review{data.rating.count === 1 ? '' : 's'}</span> : null}
            <ShareButton subjectType="PLACE" subjectId={place.id} title={String(place.name)} />
            <TrackView subjectType="PLACE" subjectId={place.id} />
          </div>
          {place.sponsored ? <p className="mt-2 text-xs text-[#5d6474]">This business paid to be featured on Enhakkore. Our opinions on the Our Visit tab are our own.</p> : null}

          <nav className="no-scrollbar sticky top-0 z-20 -mx-4 mt-4 flex gap-1 overflow-x-auto border-b border-[#e9e4da] bg-white px-4 md:mx-0 md:px-0" aria-label="Place sections">
            {TABS.map((t) => (
              <Link key={t.key} href={t.key === 'overview' ? `/experiences/places/${slug}` : `/experiences/places/${slug}?tab=${t.key}`} scroll={false} replace data-testid={`place-tab-${t.key}`} aria-current={tab === t.key ? 'page' : undefined} className={`shrink-0 border-b-2 px-3 py-3 text-sm font-semibold ${tab === t.key ? 'border-[#a87d45] text-[#111521]' : 'border-transparent text-[#5d6474]'}`}>
                {t.label}{t.key === 'media' && photos.length + videos.length > 0 ? <span className="ml-1 text-xs text-[#8d93a1]">{photos.length + videos.length}</span> : null}
              </Link>
            ))}
          </nav>

          <div className="py-6">
            {tab === 'overview' && (
              <div className="space-y-8" data-testid="place-overview">
                {place.summary && <p className="text-lg leading-snug text-[#111521]">{String(place.summary)}</p>}
                <Prose text={place.description} />
                {place.infoSource !== 'VERIFIED' && (
                  <p className="rounded-xl bg-[#f7f4ee] p-4 text-sm leading-relaxed text-[#232838]">
                    {place.infoSource === 'BUSINESS_SUBMITTED'
                      ? 'These details were provided by the business and have not been checked by Enhakkore. Confirm prices and opening hours directly.'
                      : 'These details have not yet been verified. Confirm prices and opening hours directly with the place before you go.'}
                  </p>
                )}
                {offers.length > 0 && (
                  <div>
                    <h2 className="text-lg font-bold text-[#111521]">What this place offers</h2>
                    <ul className="mt-3 grid gap-2 sm:grid-cols-2">{offers.map((f) => <li key={f} className="flex items-center gap-2 text-[0.9375rem]"><span className="text-[#a87d45]" aria-hidden>✓</span>{f}</li>)}</ul>
                  </div>
                )}
                {rooms.length > 0 && (
                  <div>
                    <h2 className="text-lg font-bold text-[#111521]">Rooms</h2>
                    <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                      {rooms.map((r, i) => (
                        <li key={i} className="rounded-xl border border-[#e9e4da] p-3">
                          <p className="font-semibold">{r.name || ROOM_KINDS.find((k) => k.value === r.kind)?.label || 'Room'}</p>
                          <p className="text-sm text-[#5d6474]">{[r.beds, r.guests ? `${r.guests} guest${r.guests === 1 ? '' : 's'}` : null, r.sizeM2 ? `${r.sizeM2} m²` : null].filter(Boolean).join(' · ')}</p>
                          {r.price ? <p className="mt-1 text-sm font-semibold">{r.currency || 'TZS'} {Number(r.price).toLocaleString('en-US')} <span className="font-normal text-[#5d6474]">{r.priceNote || 'per night'}</span></p> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <Facts
                  items={[
                    { label: 'Price range', value: place.priceRange as string },
                    { label: 'Cuisine', value: list(details.cuisines).join(', ') },
                    { label: 'Meals', value: list(details.meals).join(', ') },
                    { label: 'Music', value: String(details.music ?? '') },
                    { label: 'Entry', value: String(details.entryFee ?? '') },
                    { label: 'Age limit', value: String(details.ageLimit ?? '') },
                    { label: 'Dress code', value: String(details.dressCode ?? '') },
                    { label: 'Capacity', value: details.capacitySeated || details.capacityStanding ? [details.capacitySeated ? `${details.capacitySeated} seated` : '', details.capacityStanding ? `${details.capacityStanding} standing` : ''].filter(Boolean).join(' · ') : String(details.capacity ?? '') },
                    { label: 'Events', value: list(details.eventTypes).join(', ') },
                    { label: 'Best time', value: String(details.bestTime ?? '') },
                  ].filter((x) => x.value)}
                />
                {hours.length > 0 && (
                  <div>
                    <h2 className="text-lg font-bold text-[#111521]">Opening hours</h2>
                    <dl className="mt-3 divide-y divide-[#e9e4da] rounded-xl border border-[#e9e4da]">
                      {hours.map((row) => <div key={row.days} className="flex justify-between px-4 py-2.5 text-sm"><dt className="text-[#5d6474]">{row.days}</dt><dd className="font-semibold">{row.hours}</dd></div>)}
                    </dl>
                  </div>
                )}
                {place.menu || place.menuUrl ? (
                  <div>
                    <h2 className="text-lg font-bold text-[#111521]">Menu</h2>
                    {place.menu ? <Prose text={String(place.menu)} className="mt-2 text-sm" /> : null}
                    {place.menuUrl ? <a href={String(place.menuUrl)} target="_blank" rel="noreferrer noopener" className="mt-2 inline-block font-semibold text-[#a87d45] underline">Open the menu ↗</a> : null}
                  </div>
                ) : null}
                {place.offers ? <div className="rounded-xl border border-[#ecd9ae] bg-[#fbf6ec] p-4"><p className="font-bold text-[#6b4f24]">Current offer</p><Prose text={String(place.offers)} className="mt-1 text-sm" /></div> : null}
                {data.deals.map((deal) => (
                  <div key={deal.id} className="rounded-xl border border-[#ecd9ae] bg-[#fbf6ec] p-4"><p className="font-bold text-[#6b4f24]">{String(deal.title)}</p><Prose text={deal.description} className="mt-1 text-sm" /></div>
                ))}
                <div>
                  <h2 className="text-lg font-bold text-[#111521]">Member reviews</h2>
                  {data.reviews.length === 0 ? (
                    <p className="mt-2 text-sm text-[#5d6474]">No reviews yet. Reviews come only from Enhakkore members and are checked before they appear.</p>
                  ) : (
                    <ul className="mt-3 space-y-3">
                      {data.reviews.map((review) => (
                        <li key={review.id} className="rounded-xl border border-[#e9e4da] p-4">
                          <p className="text-sm font-bold text-[#a87d45]">{'★'.repeat(review.rating)}<span className="text-[#e9e4da]">{'★'.repeat(5 - review.rating)}</span></p>
                          <p className="mt-2 text-[0.9375rem] leading-relaxed">{review.body}</p>
                          <p className="mt-2 text-xs text-[#5d6474]">{review.author.name}{review.author.country ? `, ${review.author.country}` : ''} · {new Date(review.createdAt).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-4"><ReviewForm slug={slug} /></div>
                </div>
              </div>
            )}

            {tab === 'media' && (
              <div className="space-y-6" data-testid="place-media">
                {videos.length > 0 && (
                  <div>
                    <h2 className="text-lg font-bold text-[#111521]">Videos</h2>
                    <div className="mt-3 grid gap-4 md:grid-cols-2">
                      {videos.map((v) => <div key={v.url}><VideoBlock url={v.url} />{v.title ? <p className="mt-1.5 text-sm font-semibold">{v.title}</p> : null}</div>)}
                    </div>
                  </div>
                )}
                {photos.length > 0 && (
                  <div>
                    <h2 className="text-lg font-bold text-[#111521]">Photos</h2>
                    <div className="mt-3 grid grid-cols-2 gap-1.5 md:grid-cols-3">
                      {photos.map((src) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <a key={src} href={src} target="_blank" rel="noreferrer noopener"><img src={src} alt="" loading="lazy" className="aspect-square w-full rounded-lg object-cover" /></a>
                      ))}
                    </div>
                    {place.imageCredit ? <p className="mt-2 text-xs text-[#5d6474]">{String(place.imageCredit)}</p> : null}
                  </div>
                )}
                {photos.length + videos.length === 0 && <p className="text-sm text-[#5d6474]">No photos or videos yet.</p>}
              </div>
            )}

            {tab === 'visit' && (
              <div className="space-y-5" data-testid="place-visit">
                {place.visitedAt ? (
                  <>
                    <p className="inline-flex rounded-full bg-[#111521] px-3 py-1.5 text-sm font-bold text-[#ecd9ae]">★ Visited by Enhakkore · {day(place.visitedAt)}</p>
                    {place.visitNotes ? <Prose text={String(place.visitNotes)} /> : <p className="text-sm text-[#5d6474]">The team visited on this date. A write-up hasn’t been added yet.</p>}
                    {videos.length > 0 && <div className="grid gap-4 md:grid-cols-2">{videos.slice(0, 2).map((v) => <div key={v.url}><VideoBlock url={v.url} />{v.title ? <p className="mt-1.5 text-sm font-semibold">{v.title}</p> : null}</div>)}</div>}
                  </>
                ) : (
                  <div className="rounded-xl border border-dashed border-[#e9e4da] p-6 text-center">
                    <p className="font-semibold text-[#111521]">Enhakkore hasn’t visited yet</p>
                    <p className="mt-1 text-sm text-[#5d6474]">We only show a visit when our team has genuinely been here.</p>
                  </div>
                )}
              </div>
            )}

            {tab === 'contact' && (
              <div className="space-y-3 text-[0.9375rem]" data-testid="place-contact">
                {place.phone ? <a className="flex min-h-12 items-center gap-3 rounded-xl border border-[#e9e4da] px-4 font-semibold" href={`tel:${String(place.phone).replace(/\s/g, '')}`}>📞 {String(place.phone)}</a> : null}
                {place.whatsapp ? <a className="flex min-h-12 items-center gap-3 rounded-xl border border-[#e9e4da] px-4 font-semibold" target="_blank" rel="noreferrer noopener" href={`https://wa.me/${String(place.whatsapp).replace(/\D/g, '')}`}><SocialIcon platform="whatsapp" size={18} /> WhatsApp {String(place.whatsapp)}</a> : null}
                {place.email ? <a className="flex min-h-12 items-center gap-3 rounded-xl border border-[#e9e4da] px-4 font-semibold [overflow-wrap:anywhere]" href={`mailto:${place.email}`}>✉️ {String(place.email)}</a> : null}
                {place.website ? <a className="flex min-h-12 items-center gap-3 rounded-xl border border-[#e9e4da] px-4 font-semibold" target="_blank" rel="noreferrer noopener" href={String(place.website)}>🌐 Website ↗</a> : null}
                {socials.length > 0 && <div className="flex flex-wrap gap-2">{socials.map((link) => <a key={link.url} className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#e9e4da] px-4 font-semibold" target="_blank" rel="noreferrer noopener" href={link.url}>{SOCIAL_ICON[link.label] ?? '🔗'} {link.label}</a>)}</div>}
                {place.address ? <p className="rounded-xl bg-[#f7f4ee] px-4 py-3 text-[#232838]">📍 {String(place.address)}</p> : null}
                {!hasContact && <p className="text-[#5d6474]">No contact details listed yet.</p>}
                <div className="pt-3"><ReportButton targetType="PLACE" targetId={place.id} /></div>
              </div>
            )}
          </div>
        </section>
      </div>
      <WishlistHost />
      <RememberView place={{ id: place.id, slug: String(place.slug), name: String(place.name), coverImage: photos[0] ?? null, category: place.category as never, city: place.city as never, infoSource: place.infoSource as string, isDemo: !!place.isDemo }} />
    </PublicShell>
  );
}
