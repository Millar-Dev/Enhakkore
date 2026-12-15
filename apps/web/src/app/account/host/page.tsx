'use client';

import Link from 'next/link';
import { STATUS_LABELS } from '@enhakkore/shared';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { useApi } from '@/lib/useApi';
import { When } from '@/components/ui/When';
import { venueText } from '@/lib/venueTime';

interface Overview {
  organiser: { approvedSections: string[]; application: string | null };
  totals: { activities: number; live: number; waiting: number; participants: number; checkedIn: number };
  activities: { id: string; slug: string; title: string; status: string; scheduleType: string; coverImage: string | null; startsAt: string | null; timeZone?: string | null; capacity: number | null; approved: number; waiting: number; checkedIn: number; reviewNotes: string | null }[];
  events: { id: string; slug: string; title: string; status: string; startsAt: string; poster: string | null; registrations: number }[];
  trips: { id: string; slug: string; title: string; status: string; image: string | null; bookings: number }[];
  gaming: { kind: string; id: string; title: string; status: string; startsAt: string | null; timeZone?: string | null; count: number; href: string }[];
  groups: { id: string; slug: string; name: string; kind: string; status: string; role: string; members: number }[];
}

const TONE: Record<string, string> = { PUBLISHED: 'bg-[#217a4d] text-white', FULL: 'bg-[#217a4d] text-white', DRAFT: 'bg-sand text-ink-soft', PAUSED: 'bg-[#d4b07a] text-[#07090f]', PENDING_REVIEW: 'bg-[#d4b07a] text-[#07090f]', CANCELLED: 'bg-[#b42318] text-white', COMPLETED: 'bg-[#d4b07a] text-[#0b0d14]', REJECTED: 'bg-[#b42318] text-white' };
/** A date at the place it happens, with its zone label. */
const day = (value: string | null, zone?: string | null) => (value ? venueText(value, zone) : 'No date');

function Section({ title, count, children, empty }: { title: string; count: number; children: React.ReactNode; empty: string }) {
  return (
    <section className="mt-8">
      <h2 className="text-sm font-bold uppercase tracking-wider text-ink-muted">{title} <span className="font-normal">({count})</span></h2>
      {count === 0 ? <p className="mt-2 text-sm text-ink-muted">{empty}</p> : <ul className="mt-3 grid gap-2">{children}</ul>}
    </section>
  );
}

/** One organiser dashboard for everything a member hosts. Only sections with content show their lists. */
export default function HostDashboard() {
  const { data, error } = useApi<Overview>('/host/overview');
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="Host & organise">
      <div className="overflow-hidden rounded-3xl bg-[#07090f] p-5 text-white md:p-7">
        <p className="text-2xl font-bold leading-tight md:text-3xl">Turn your ideas into real experiences</p>
        <p className="mt-1 max-w-lg text-sm text-white/75">Create, manage and grow your activities, events, trips, groups and communities.</p>
        <Link href="/account/host/new" className="mt-4 inline-flex h-12 items-center gap-2 rounded-full bg-clay-400 px-6 font-bold text-acacia-700">＋ Create new</Link>
      </div>
      {error && <p className="mt-4 text-sm text-danger">{error}</p>}
      {!data && !error && <p className="mt-6 text-sm text-ink-muted">Loading…</p>}
      {data && (
        <>
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Live now', data.totals.live],
              ['Waiting for you', data.totals.waiting],
              ['Participants', data.totals.participants],
              ['Checked in', data.totals.checkedIn],
            ].map(([label, value]) => <div key={label} className="rounded-2xl border border-line bg-white p-4"><p className="text-2xl font-bold text-acacia-700">{value}</p><p className="text-xs text-ink-muted">{label}</p></div>)}
          </div>
          <div className="mt-4 flex flex-wrap gap-2 text-sm">
            <Link href="/account/scanner" className="inline-flex min-h-10 items-center rounded-full border border-line bg-white px-4 font-semibold">📷 Check-in scanner</Link>
            <Link href="/account/hosting" className="inline-flex min-h-10 items-center rounded-full border border-line bg-white px-4 font-semibold">✅ Participants & requests</Link>
            <Link href="/experiences/host" className="inline-flex min-h-10 items-center rounded-full border border-line bg-white px-4 font-semibold">🪪 Organiser verification{data.organiser.application ? ` · ${data.organiser.application.toLowerCase().replace('_', ' ')}` : ''}</Link>
          </div>

          <Section title="My hosted activities & events" count={data.activities.length} empty="Nothing yet. Tap Create new to publish your first activity.">
            {data.activities.map((a) => (
              <li key={a.id}>
                <Link href={`/account/host/activities/${a.id}`} className="flex items-center gap-3 rounded-2xl border border-line bg-white p-3 hover:border-clay-400">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {a.coverImage ? <img src={a.coverImage} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" /> : <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[#07090f] text-xl" aria-hidden>🏃</span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">{a.title}</span>
                    <span className="block text-xs text-ink-muted [overflow-wrap:anywhere]">{a.scheduleType === 'RECURRING' ? 'Next: ' : ''}{day(a.startsAt, a.timeZone)} · {a.approved}{a.capacity ? ` / ${a.capacity}` : ''} participants{a.waiting ? ` · ${a.waiting} waiting` : ''}</span>
                    {a.reviewNotes && <span className="block text-xs text-[#6b4f24]">{a.reviewNotes}</span>}
                  </span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[0.6875rem] font-bold ${TONE[a.status] ?? 'bg-sand'}`}>{STATUS_LABELS[a.status] ?? a.status}</span>
                </Link>
              </li>
            ))}
          </Section>
          {data.events.length > 0 && (
            <Section title="Events I manage" count={data.events.length} empty="">
              {data.events.map((e) => <li key={e.id}><Link href={`/events/${e.slug}`} className="flex justify-between gap-3 rounded-2xl border border-line bg-white p-3"><span className="min-w-0 truncate font-semibold">{e.title}</span><span className="shrink-0 text-xs text-ink-muted">{e.registrations} registered</span></Link></li>)}
            </Section>
          )}
          {data.trips.length > 0 && (
            <Section title="My trips & tours" count={data.trips.length} empty="">
              {data.trips.map((t) => <li key={t.id}><Link href={`/travel/${t.slug}`} className="flex justify-between gap-3 rounded-2xl border border-line bg-white p-3"><span className="min-w-0 truncate font-semibold">{t.title}</span><span className="shrink-0 text-xs text-ink-muted">{t.bookings} bookings · {STATUS_LABELS[t.status] ?? t.status}</span></Link></li>)}
            </Section>
          )}
          <Section title="My gaming activities" count={data.gaming.length} empty="No tournaments or gaming sessions yet.">
            {data.gaming.map((g) => <li key={g.id}><Link href={g.href} className="flex justify-between gap-3 rounded-2xl border border-line bg-white p-3"><span className="min-w-0"><span className="block truncate font-semibold">{g.title}</span><span className="text-xs text-ink-muted">{g.kind} · {g.startsAt ? <When at={g.startsAt} venueTz={g.timeZone ? g.timeZone : undefined} /> : 'No date'}</span></span><span className="shrink-0 text-xs text-ink-muted">{g.count} {g.kind === 'Tournament' ? 'entries' : 'players'}</span></Link></li>)}
          </Section>
          <Section title="My communities & groups" count={data.groups.length} empty="You don’t manage a community, group or study group yet.">
            {data.groups.map((g) => <li key={g.id}><Link href={`/experiences/communities/${g.slug}`} className="flex justify-between gap-3 rounded-2xl border border-line bg-white p-3"><span className="min-w-0"><span className="block truncate font-semibold">{g.name}</span><span className="text-xs text-ink-muted">{g.kind === 'STUDY_GROUP' ? 'Study group' : g.kind === 'GROUP' ? 'Group' : 'Community'} · {g.role.toLowerCase()}</span></span><span className="shrink-0 text-xs text-ink-muted">{g.members} members</span></Link></li>)}
          </Section>
        </>
      )}
    </DashboardShell>
  );
}
