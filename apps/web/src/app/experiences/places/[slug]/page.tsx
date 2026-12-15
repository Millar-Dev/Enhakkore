import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ROOM_KINDS, detailsOf, roomsOf } from '@enhakkore/shared';
import { PublicShell } from '@/components/layout/PublicShell';
import { ReportButton } from '@/components/public/Actions';
import { Prose, VideoBlock } from '@/components/public/Cards';
import { ReviewForm } from '@/components/public/ReviewForm';
import { ShareButton, TrackView } from '@/components/public/Track';
import { RememberView, WishlistHost } from '@/components/explore/BnbClient';
import { PlaceGallery } from '@/components/experiences/PlaceGallery';
import { Badge, DsIcon, SmartImage, categoryFor } from '@/components/ds';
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
  const lat = typeof place.latitude === 'number' ? place.latitude : null;
  const lng = typeof place.longitude === 'number' ? place.longitude : null;
  const where = [place.area as string, placeLabel(place)].filter(Boolean).join(', ');
  // Directions open the visitor's own maps app; nothing is booked or reserved here.
  const directions = lat !== null && lng !== null
    ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
    : place.address ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent([String(place.address), placeLabel(place)].filter(Boolean).join(', '))}` : null;
  const imageCategory = categoryFor(section ?? (place.category as { name?: string } | null)?.name);

  return (
    <PublicShell footer={false}>
      <div className="bg-ds-surface pb-24 text-ds-ink" data-testid="place-profile">
        <div className="mx-auto max-w-[64rem] md:px-6 md:pt-6">
          <PlaceGallery photos={photos} title={String(place.name)} placeId={place.id} category={imageCategory} isDemo={!!place.isDemo} backHref={section ? `/experiences?section=${section}` : '/experiences'} />
          {data.photoSource === 'GOOGLE' && (
            <p className="px-4 pt-2 text-[0.6875rem] text-ds-ink-muted md:px-0">
              Photos: Google{data.photoCredits?.length ? ' · ' : ''}
              {data.photoCredits?.slice(0, 4).map((c, i) => (
                <span key={c.name}>{i ? ', ' : ''}{c.uri ? <a href={c.uri} target="_blank" rel="noreferrer noopener" className="underline">{c.name}</a> : c.name}</span>
              ))}
            </p>
          )}
        </div>

        <section className="mx-auto max-w-[64rem] px-4 pt-5 md:px-6">
          <p className="text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-ds-primary-strong">{kindOf({ id: place.id, slug: String(place.slug), category: place.category as never })}</p>
          <h1 className="mt-1 font-display text-[1.75rem] leading-[1.1] md:text-[2.5rem]">{String(place.name)}</h1>
          {where ? <p className="mt-2 flex items-center gap-1.5 text-[0.9375rem] text-ds-ink-muted"><DsIcon.location size={16} />{where}</p> : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <PlaceBadges place={place} />
            {place.isDemo ? <Badge tone="demo">Demo</Badge> : null}
            {data.rating ? <Badge tone="neutral">★ {data.rating.average} · {data.rating.count} member review{data.rating.count === 1 ? '' : 's'}</Badge> : null}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {directions ? <a href={directions} target="_blank" rel="noreferrer noopener" className="inline-flex h-10 items-center gap-1.5 rounded-full bg-ds-primary px-4 text-[0.875rem] font-semibold text-ds-primary-ink shadow-ds-1 hover:bg-ds-primary-hover" data-testid="place-directions"><DsIcon.location size={17} />Get directions</a> : null}
            {hasContact ? <Link href={`/experiences/places/${slug}?tab=contact`} scroll={false} replace className="inline-flex h-10 items-center rounded-full border border-ds-line-strong bg-ds-surface-raised px-4 text-[0.875rem] font-semibold text-ds-ink hover:border-ds-ink">Contact</Link> : null}
            <ShareButton subjectType="PLACE" subjectId={place.id} title={String(place.name)} />
            <TrackView subjectType="PLACE" subjectId={place.id} />
          </div>
          {place.sponsored ? <p className="mt-3 text-[0.8125rem] text-ds-ink-muted">This business paid to be featured on Enhakkore. Our opinions on the Our Visit tab are our own.</p> : null}

          <nav className="no-scrollbar sticky top-0 z-20 -mx-4 mt-5 flex gap-5 overflow-x-auto border-b border-ds-line bg-ds-surface/95 px-4 backdrop-blur-md md:mx-0 md:px-0" aria-label="Place sections">
            {TABS.map((t) => (
              <Link key={t.key} href={t.key === 'overview' ? `/experiences/places/${slug}` : `/experiences/places/${slug}?tab=${t.key}`} scroll={false} replace data-testid={`place-tab-${t.key}`} aria-current={tab === t.key ? 'page' : undefined} className={`relative inline-flex h-12 shrink-0 items-center text-[0.875rem] font-semibold ${tab === t.key ? 'text-ds-ink after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-ds-primary' : 'text-ds-ink-muted hover:text-ds-ink'}`}>
                {t.label}{t.key === 'media' && photos.length + videos.length > 0 ? <span className="ml-1 text-[0.75rem] font-medium text-ds-ink-muted">{photos.length + videos.length}</span> : null}
              </Link>
            ))}
          </nav>

          <div className="py-6">
            {tab === 'overview' && (
              <div className="space-y-9" data-testid="place-overview">
                {(place.summary || place.description) && (
                  <div>
                    <h2 className={H2}>About</h2>
                    {place.summary && !String(place.description ?? '').includes(String(place.summary)) && <p className="mt-2 font-display text-[1.25rem] leading-snug text-ds-ink">{String(place.summary)}</p>}
                    <Prose text={place.description} className="mt-3" />
                  </div>
                )}
                {place.infoSource !== 'VERIFIED' && (
                  <p className="rounded-ds-md bg-ds-surface-sunken p-4 text-[0.875rem] leading-relaxed text-ds-ink">
                    {place.infoSource === 'BUSINESS_SUBMITTED'
                      ? 'These details were provided by the business and have not been checked by Enhakkore. Confirm prices and opening hours directly.'
                      : 'These details have not yet been verified. Confirm prices and opening hours directly with the place before you go.'}
                  </p>
                )}
                {photos.length > 1 && (
                  <div>
                    <div className="flex items-end justify-between gap-3"><h2 className={H2}>Photos</h2><Link href={`/experiences/places/${slug}?tab=media`} scroll={false} replace className="text-[0.8125rem] font-semibold text-ds-primary-strong">See all {photos.length + videos.length}</Link></div>
                    <ul className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 md:mx-0 md:grid md:grid-cols-4 md:px-0">
                      {photos.slice(1, 5).map((src) => <li key={src} className="relative aspect-[4/3] w-[46%] shrink-0 overflow-hidden rounded-ds-md bg-ds-surface-sunken md:w-auto"><SmartImage src={src} alt="" category={imageCategory} sizes="(max-width: 768px) 46vw, 240px" /></li>)}
                    </ul>
                  </div>
                )}
                {offers.length > 0 && (
                  <div>
                    <h2 className={H2}>What you can experience</h2>
                    <ul className="mt-3 grid gap-2.5 sm:grid-cols-2">{offers.map((f) => <li key={f} className="flex items-center gap-2.5 text-[0.9375rem]"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ds-primary-soft text-ds-primary-strong" aria-hidden><DsIcon.check size={14} strokeWidth={2.4} /></span>{f}</li>)}</ul>
                  </div>
                )}
                {rooms.length > 0 && (
                  <div>
                    <h2 className={H2}>Rooms</h2>
                    <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                      {rooms.map((r, i) => (
                        <li key={i} className="rounded-ds-md border border-ds-line bg-ds-surface-raised p-3.5">
                          <p className="font-semibold">{r.name || ROOM_KINDS.find((k) => k.value === r.kind)?.label || 'Room'}</p>
                          <p className="text-[0.875rem] text-ds-ink-muted">{[r.beds, r.guests ? `${r.guests} guest${r.guests === 1 ? '' : 's'}` : null, r.sizeM2 ? `${r.sizeM2} m²` : null].filter(Boolean).join(' · ')}</p>
                          {r.price ? <p className="mt-1 text-[0.875rem] font-semibold">{r.currency || 'TZS'} {Number(r.price).toLocaleString('en-US')} <span className="font-normal text-ds-ink-muted">{r.priceNote || 'per night'}</span></p> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <FactsBlock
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
                  ]}
                />
                {hours.length > 0 && (
                  <div>
                    <h2 className={H2}>Opening hours</h2>
                    <dl className="mt-3 divide-y divide-ds-line rounded-ds-md border border-ds-line bg-ds-surface-raised">
                      {hours.map((row) => <div key={row.days} className="flex justify-between gap-4 px-4 py-2.5 text-[0.875rem]"><dt className="text-ds-ink-muted">{row.days}</dt><dd className="text-right font-semibold">{row.hours}</dd></div>)}
                    </dl>
                  </div>
                )}
                {place.menu || place.menuUrl ? (
                  <div>
                    <h2 className={H2}>Menu</h2>
                    {place.menu ? <Prose text={String(place.menu)} className="mt-2 text-sm" /> : null}
                    {place.menuUrl ? <a href={String(place.menuUrl)} target="_blank" rel="noreferrer noopener" className="mt-2 inline-block font-semibold text-ds-primary-strong underline">Open the menu ↗</a> : null}
                  </div>
                ) : null}
                {place.offers ? <div className="rounded-ds-md bg-ds-citrus-soft p-4"><p className="font-semibold text-ds-citrus-ink">Current offer</p><Prose text={String(place.offers)} className="mt-1 text-sm" /></div> : null}
                {data.deals.map((deal) => (
                  <div key={deal.id} className="rounded-ds-md bg-ds-citrus-soft p-4"><p className="font-semibold text-ds-citrus-ink">{String(deal.title)}</p><Prose text={deal.description} className="mt-1 text-sm" /></div>
                ))}
                {(place.address || directions) && (
                  <div>
                    <h2 className={H2}>Location</h2>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-ds-md border border-ds-line bg-ds-surface-raised p-4">
                      <p className="flex min-w-0 items-start gap-2 text-[0.9375rem]"><DsIcon.location size={18} className="mt-0.5 text-ds-ink-muted" /><span className="[overflow-wrap:anywhere]">{String(place.address ?? '') || where || 'Location on the map'}</span></p>
                      {directions ? <a href={directions} target="_blank" rel="noreferrer noopener" className="inline-flex h-10 shrink-0 items-center rounded-full border border-ds-line-strong px-4 text-[0.875rem] font-semibold hover:border-ds-ink">Get directions ↗</a> : null}
                    </div>
                  </div>
                )}
                <div>
                  <h2 className={H2}>Member reviews</h2>
                  {data.reviews.length === 0 ? (
                    <p className="mt-2 text-[0.875rem] text-ds-ink-muted">No reviews yet. Reviews come only from Enhakkore members and are checked before they appear.</p>
                  ) : (
                    <ul className="mt-3 space-y-3">
                      {data.reviews.map((review) => (
                        <li key={review.id} className="rounded-ds-md border border-ds-line bg-ds-surface-raised p-4">
                          <p className="text-[0.875rem] font-bold text-ds-warning" aria-label={`${review.rating} out of 5`}>{'★'.repeat(review.rating)}<span className="text-ds-line">{'★'.repeat(5 - review.rating)}</span></p>
                          <p className="mt-2 text-[0.9375rem] leading-relaxed">{review.body}</p>
                          <p className="mt-2 text-[0.75rem] text-ds-ink-muted">{review.author.name}{review.author.country ? `, ${review.author.country}` : ''} · {new Date(review.createdAt).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-4"><ReviewForm slug={slug} /></div>
                </div>
              </div>
            )}

            {tab === 'media' && (
              <div className="space-y-8" data-testid="place-media">
                {videos.length > 0 && (
                  <div>
                    <h2 className={H2}>Videos</h2>
                    <div className="mt-3 grid gap-4 md:grid-cols-2">
                      {videos.map((v) => <div key={v.url}><VideoBlock url={v.url} />{v.title ? <p className="mt-1.5 text-[0.875rem] font-semibold">{v.title}</p> : null}</div>)}
                    </div>
                  </div>
                )}
                {photos.length > 0 && (
                  <div>
                    <h2 className={H2}>Photos</h2>
                    <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-3">
                      {photos.map((src, i) => (
                        <a key={src} href={src} target="_blank" rel="noreferrer noopener" aria-label={`Open photo ${i + 1} of ${photos.length}`} className="relative block aspect-square overflow-hidden rounded-ds-md bg-ds-surface-sunken focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus">
                          <SmartImage src={src} alt="" category={imageCategory} sizes="(max-width: 768px) 50vw, 330px" />
                        </a>
                      ))}
                    </div>
                    {place.imageCredit ? <p className="mt-2 text-[0.75rem] text-ds-ink-muted">{String(place.imageCredit)}</p> : null}
                  </div>
                )}
                {photos.length + videos.length === 0 && <p className="text-[0.875rem] text-ds-ink-muted">No photos or videos yet.</p>}
              </div>
            )}

            {tab === 'visit' && (
              <div className="space-y-5" data-testid="place-visit">
                {place.visitedAt ? (
                  <>
                    <Badge tone="primary" icon={<DsIcon.check size={12} strokeWidth={2.6} />}>Visited by Enhakkore · {day(place.visitedAt)}</Badge>
                    {place.visitNotes ? <Prose text={String(place.visitNotes)} /> : <p className="text-[0.875rem] text-ds-ink-muted">The team visited on this date. A write-up hasn’t been added yet.</p>}
                    {videos.length > 0 && <div className="grid gap-4 md:grid-cols-2">{videos.slice(0, 2).map((v) => <div key={v.url}><VideoBlock url={v.url} />{v.title ? <p className="mt-1.5 text-[0.875rem] font-semibold">{v.title}</p> : null}</div>)}</div>}
                  </>
                ) : (
                  <div className="rounded-ds-lg border border-dashed border-ds-line p-6 text-center">
                    <p className="font-semibold">Enhakkore hasn’t visited yet</p>
                    <p className="mt-1 text-[0.875rem] text-ds-ink-muted">We only show a visit when our team has genuinely been here.</p>
                  </div>
                )}
              </div>
            )}

            {tab === 'contact' && (
              <div className="space-y-2.5 text-[0.9375rem]" data-testid="place-contact">
                {place.phone ? <a className={ROW} href={`tel:${String(place.phone).replace(/\s/g, '')}`}><span aria-hidden>📞</span> {String(place.phone)}</a> : null}
                {place.whatsapp ? <a className={ROW} target="_blank" rel="noreferrer noopener" href={`https://wa.me/${String(place.whatsapp).replace(/\D/g, '')}`}><SocialIcon platform="whatsapp" size={18} /> WhatsApp {String(place.whatsapp)}</a> : null}
                {place.email ? <a className={`${ROW} [overflow-wrap:anywhere]`} href={`mailto:${place.email}`}><span aria-hidden>✉️</span> {String(place.email)}</a> : null}
                {place.website ? <a className={ROW} target="_blank" rel="noreferrer noopener" href={String(place.website)}><span aria-hidden>🌐</span> Website ↗</a> : null}
                {socials.length > 0 && <div className="flex flex-wrap gap-2 pt-1">{socials.map((link) => <a key={link.url} className="inline-flex h-10 items-center gap-1.5 rounded-full border border-ds-line bg-ds-surface-raised px-4 font-semibold hover:border-ds-line-strong" target="_blank" rel="noreferrer noopener" href={link.url}>{SOCIAL_ICON[link.label] ?? '🔗'} {link.label}</a>)}</div>}
                {place.address ? <p className="flex items-start gap-2 rounded-ds-md bg-ds-surface-sunken px-4 py-3"><DsIcon.location size={18} className="mt-0.5 text-ds-ink-muted" />{String(place.address)}</p> : null}
                {directions ? <a href={directions} target="_blank" rel="noreferrer noopener" className={ROW}><DsIcon.location size={18} /> Get directions ↗</a> : null}
                {!hasContact && <p className="text-ds-ink-muted">No contact details listed yet.</p>}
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

const H2 = 'text-[1.125rem] font-bold tracking-[-0.01em] text-ds-ink';
const ROW = 'flex min-h-12 items-center gap-3 rounded-ds-md border border-ds-line bg-ds-surface-raised px-4 font-semibold hover:border-ds-line-strong';

/** Visitor information: only the facts the listing states. */
function FactsBlock({ items }: { items: { label: string; value: string | null | undefined }[] }) {
  const shown = items.filter((x) => x.value);
  if (!shown.length) return null;
  return (
    <div>
      <h2 className={H2}>Visitor information</h2>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-4 rounded-ds-md border border-ds-line bg-ds-surface-raised p-4 sm:grid-cols-3">
        {shown.map((item) => (
          <div key={item.label}>
            <dt className="text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted">{item.label}</dt>
            <dd className="mt-1 text-[0.9375rem] font-semibold [overflow-wrap:anywhere]">{item.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
