import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { ReportButton, SaveButton } from '@/components/public/Actions';
import { Sessions } from '@/components/public/Sessions';
import { ShareButton, TrackView } from '@/components/public/Track';
import { ActivityJoin } from '@/components/xp/ActivityJoin';
import { ActivityRecaps } from '@/components/recaps/Recaps';
import { ListingTabs } from '@/components/xp/ListingTabs';
import { SUB_ICON } from '@/components/xp/XpUI';
import { YourTime } from '@/components/ui/When';
import { apiGet } from '@/lib/api';
import { DEFAULT_TIMEZONE, resolveTimeZone, zoneLabel } from '@enhakkore/shared';
import { placeLabel, priceLabel, type Listing } from '@/lib/public';

export const revalidate = 30;

interface ActivityResponse {
  activity: Listing;
  approvedCount: number;
  host?: { group: { name: string; slug: string; parent: { name: string; slug: string } | null } | null; organiser: { name: string; username: string | null; avatarUrl: string | null } | null };
}
const load = (slug: string) => apiGet<ActivityResponse>(`/public/activities/${slug}`, 30);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const data = await load((await params).slug);
  return data ? { title: String(data.activity.title), description: data.activity.summary ?? undefined, openGraph: data.activity.coverImage ? { images: [String(data.activity.coverImage)] } : undefined } : { title: 'Activity' };
}

const fmt = (iso: string, zone: string, opts: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString('en-GB', { ...opts, timeZone: zone });

/** Activity Details: image first, then what, when, where, who is going, what to bring — and Join Activity. */
export default async function ActivityPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await load(slug);
  if (!data) notFound();
  const a = data.activity;
  const zone = resolveTimeZone(a.timezone as string | null, DEFAULT_TIMEZONE);
  const ended = a.status === 'COMPLETED' || (!!a.startsAt && !a.recurrence && new Date(String(a.endsAt ?? a.startsAt)).getTime() < Date.now());
  const open = !ended && ['PUBLISHED', 'FULL'].includes(String(a.status));
  const where = [a.meetingPoint as string | null, placeLabel(a)].filter(Boolean).join(', ');
  const mapHref = where ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(where)}` : null;
  const sport = a.category?.name ?? 'Activity';
  const capacity = typeof a.capacity === 'number' ? (a.capacity as number) : null;
  const host = data.host;
  const gallery = ((a.gallery as string[] | undefined) ?? []).filter(Boolean);
  return (
    <PublicShell app footer={false}>
      <AppBar title="" back transparent actions={<span className="inline-flex"><ShareButton subjectType="ACTIVITY" subjectId={a.id} title={String(a.title)} /></span>} />
      <TrackView subjectType="ACTIVITY" subjectId={a.id} />
      <div className="relative aspect-[4/3] max-h-[62svh] w-full overflow-hidden bg-gradient-to-br from-[#217a4d] to-[#1a6340] sm:aspect-[16/7]">
        {a.coverImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={String(a.coverImage)} alt="" className="h-full w-full object-cover" />
        ) : <span aria-hidden className="flex h-full items-center justify-center text-7xl">{SUB_ICON[sport] ?? '🏃'}</span>}
        <span className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-black/25" aria-hidden />
      </div>
      <div className="relative mx-auto -mt-6 max-w-3xl rounded-t-3xl bg-white px-5 pb-36 pt-5 text-[#0b0e16] sm:px-8">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-[#eaf5ef] px-3 py-1 text-xs font-bold text-[#1a6340]">{SUB_ICON[sport] ?? '🏅'} {sport}</span>
          {a.status === 'FULL' && <span className="rounded-full bg-[#0b0e16] px-3 py-1 text-xs font-bold text-white">Full — waiting list</span>}
          {a.status === 'CANCELLED' && <span className="rounded-full bg-[#b42318] px-3 py-1 text-xs font-bold text-white">Cancelled</span>}
          {ended && a.status !== 'CANCELLED' && <span className="rounded-full bg-[#5d6474] px-3 py-1 text-xs font-bold text-white">Has taken place</span>}
          <span className="ml-auto"><SaveButton itemType="ACTIVITY" itemId={a.id} /></span>
        </div>
        <h1 className="mt-3 text-[1.75rem] font-extrabold leading-tight tracking-tight">{String(a.title)}</h1>
        {a.summary && <p className="mt-2 text-[0.98rem] leading-relaxed text-[#232838]">{a.summary}</p>}

        {/* Overview · Participants · Chat (only for people the server lets in) · Recap */}
        <div className="mt-4">
        <ListingTabs kind="ACTIVITY" subjectId={String(a.id)} extra={<ActivityRecaps activityId={String(a.id)} slug={slug} />} overview={<>

        <dl className="mt-5 space-y-3 rounded-2xl bg-[#f7f4ee] p-4 text-[0.95rem]">
          {a.startsAt ? (
            <>
              <div className="flex gap-3"><dt aria-hidden>📅</dt><dd><span className="sr-only">Date: </span><strong>{fmt(String(a.startsAt), zone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</strong></dd></div>
              <div className="flex gap-3"><dt aria-hidden>🕒</dt><dd><span className="sr-only">Time: </span>{fmt(String(a.startsAt), zone, { hour: '2-digit', minute: '2-digit' })}{a.endsAt ? ` – ${fmt(String(a.endsAt), zone, { hour: '2-digit', minute: '2-digit' })}` : ''} {zoneLabel(new Date(String(a.startsAt)), zone)}<YourTime at={String(a.startsAt)} venueTz={zone} /></dd></div>
            </>
          ) : a.recurrence ? <div className="flex gap-3"><dt aria-hidden>🔁</dt><dd>{String(a.recurrence)}</dd></div> : null}
          {where && (
            <div className="flex gap-3"><dt aria-hidden>📍</dt><dd className="min-w-0"><span className="sr-only">Meeting point: </span>{where}{mapHref && <a href={mapHref} target="_blank" rel="noreferrer noopener" className="ml-2 font-semibold text-[#8a6630] underline">Directions</a>}</dd></div>
          )}
          <div className="flex gap-3"><dt aria-hidden>👥</dt><dd><strong>{data.approvedCount}</strong> confirmed{capacity ? ` · ${Math.max(0, capacity - data.approvedCount)} of ${capacity} places left` : ''}</dd></div>
          {priceLabel(a.price, a.currency) && <div className="flex gap-3"><dt aria-hidden>💳</dt><dd>{priceLabel(a.price, a.currency)}</dd></div>}
        </dl>

        {host && (host.group || host.organiser) && (
          <section className="mt-6">
            <h2 className="text-lg font-extrabold">Organiser</h2>
            <div className="mt-2 flex items-center gap-3 rounded-2xl border border-[#e9e4da] p-3">
              {host.organiser?.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={host.organiser.avatarUrl} alt="" className="h-12 w-12 rounded-full object-cover" />
              ) : <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[#0b0e16] font-bold text-white">{(host.organiser?.name ?? host.group?.name ?? 'E').slice(0, 1)}</span>}
              <div className="min-w-0 text-sm">
                <p className="font-bold">{host.organiser ? (host.organiser.username ? `@${host.organiser.username}` : host.organiser.name) : String(a.organiserName ?? 'Enhakkore')}</p>
                {host.group && <p className="truncate text-[#5d6474]">Hosted by <Link href={`/experiences/communities/${host.group.slug}`} className="font-semibold underline">{host.group.name}</Link>{host.group.parent ? <> · <Link href={`/experiences/communities/${host.group.parent.slug}`} className="underline">{host.group.parent.name}</Link></> : null}</p>}
              </div>
            </div>
          </section>
        )}

        <section className="mt-6">
          <h2 className="text-lg font-extrabold">About</h2>
          <p className="mt-1 whitespace-pre-line leading-relaxed text-[#333]">{String(a.description ?? '')}</p>
        </section>
        {Boolean(a.requirements || a.equipment) && (
          <section className="mt-6">
            <h2 className="text-lg font-extrabold">Requirements & what to bring</h2>
            {a.requirements ? <p className="mt-1 whitespace-pre-line text-[#333]">{String(a.requirements)}</p> : null}
            {a.equipment ? <p className="mt-1 whitespace-pre-line text-[#333]">{String(a.equipment)}</p> : null}
          </section>
        )}
        {Boolean(a.eligibility || a.rules || a.cancellationTerms) && (
          <section className="mt-6">
            <h2 className="text-lg font-extrabold">Additional notes</h2>
            {[a.eligibility, a.rules, a.cancellationTerms].filter(Boolean).map((t, i) => <p key={i} className="mt-1 whitespace-pre-line text-[#333]">{String(t)}</p>)}
          </section>
        )}
        <Sessions slug={slug} />
        {gallery.length > 0 && (
          <section className="mt-6">
            <h2 className="text-lg font-extrabold">Photos</h2>
            <ul className="mt-2 grid grid-cols-3 gap-2">{gallery.map((g) => <li key={g} className="aspect-square overflow-hidden rounded-xl">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={g} alt="" className="h-full w-full object-cover" /></li>)}</ul>
          </section>
        )}
        </>} />
        </div>
        <div className="mt-8"><ReportButton targetType="ACTIVITY" targetId={a.id} /></div>
      </div>
      <ActivityJoin slug={slug} open={open} joinMode={String(a.joinMode ?? 'INSTANT')} initialCount={data.approvedCount} capacity={capacity} chatEnabled={Boolean(a.chatEnabled)} activityId={a.id} />
    </PublicShell>
  );
}
