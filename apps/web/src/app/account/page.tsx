'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { APPLICATION_STATUS_LABELS } from '@enhakkore/shared';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { Avatar } from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { VerifyEmailCard } from '@/components/account/VerifyEmailCard';

interface Application {
  reference: string;
  status: string;
  trip: { title: string };
  departure: { startDate: string };
}

/** A member's home: profile at a glance, open applications, and shortcuts. */
export default function AccountHome() {
  const { user, signOut } = useSession();
  const [applications, setApplications] = useState<Application[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [pendingRequests, setPendingRequests] = useState(0);
  const [nearby, setNearby] = useState<string | null>(null);
  const [heldPending, setHeldPending] = useState(0);
  useEffect(() => {
    api.get<Application[]>('/community/applications').then(setApplications).catch(() => setApplications([]));
    api
      .get<{ items: { read: boolean }[]; unread?: number }>('/me/notifications')
      .then((data) => setUnread(data.unread ?? data.items.filter((item) => !item.read).length))
      .catch(() => undefined);
    api.get<{ counts: { pending: number } }>('/account/requests').then((data) => setPendingRequests(data.counts.pending)).catch(() => undefined);
    api.get<{ pending: number }>('/me/held-posts?status=PENDING').then((data) => setHeldPending(data.pending)).catch(() => undefined);
    // Enhakkore Nearby status for the menu: Off, Active, Paused, Invisible or Location needed.
    api.get<{ eligible: boolean; settings: { status: string; invisible: boolean; locationPermission: string } }>('/nearby').then((n) => {
      const st = n.settings;
      setNearby(!n.eligible || st.status === 'OFF' ? 'Off' : st.status === 'PAUSED' ? 'Paused' : st.invisible ? 'Invisible' : st.locationPermission === 'DENIED' ? 'Location needed' : 'Active');
    }).catch(() => undefined);
  }, []);

  /** The Account Centre, in groups — counts only where they are real. */
  const groups: { title: string; items: { href: string; label: string; icon: string; body: string; count?: number; badge?: string; danger?: boolean }[] }[] = [
    {
      title: 'Bookings & trips',
      items: [
        { href: '/account/reservations', label: 'My reservations', icon: '🛎️', body: 'Hotel, restaurant and venue requests, with status and reference.' },
        { href: '/account/requests', label: 'My booking requests', icon: '✉️', body: 'Requests waiting for a decision, and processed ones.', count: pendingRequests },
        { href: '/account/trips', label: 'My trips', icon: '🧭', body: 'Trips you booked that were accepted — upcoming and completed.' },
        { href: '/account/payments', label: 'My trip payments', icon: '💳', body: 'Deposits, receipts, balances and payment status.' },
        { href: '/account/passes', label: 'My passes', icon: '🎟️', body: 'Enhakkore Pass for confirmed events, trips and reservations.' },
        { href: '/account/saved', label: 'Wishlist', icon: '❤️', body: 'Saved trips, places, events and activities.' },
      ],
    },
    {
      title: 'Gaming',
      items: [
        { href: '/experiences/gaming', label: 'Gaming Hub', icon: '🎮', body: 'Game communities, squads, tournaments and your gaming card.' },
      ],
    },
    {
      title: 'Experiences & groups',
      items: [
        { href: '/account/experiences', label: 'My experiences', icon: '📋', body: 'Upcoming and past experiences.' },
        { href: '/account/experiences#registrations', label: 'My registrations', icon: '📝', body: 'Activities, sessions, events and tournaments you registered for.' },
        { href: '/account/experiences#communities', label: 'My communities', icon: '👥', body: 'Communities you belong to.' },
        { href: '/account/study-groups', label: 'My study groups', icon: '📚', body: 'Your study group conversations, Discover and create.' },
        { href: '/account/experiences#plans', label: 'My event plans', icon: '🎉', body: 'Events you asked Enhakkore to plan.' },
      ],
    },
    {
      title: 'Notifications',
      items: [
        { href: '/account/notifications', label: 'My notifications', icon: '🔔', body: 'Updates, requests, activity and notification settings.', count: unread },
        { href: '/account/held-posts', label: 'Posts in review', icon: '⏳', body: 'Posts a moderator is checking, and what was decided.', count: heldPending },
      ],
    },
    {
      title: 'Enhakkore Nearby',
      items: [
        { href: '/account/nearby', label: 'Nearby', icon: '📍', body: 'Discover members around you who also turned Nearby on.', badge: nearby ? `Nearby is ${nearby}` : undefined },
      ],
    },
    {
      title: 'Host & organise',
      items: [
        { href: '/account/host', label: 'Host & organise', icon: '🏁', body: 'Create and manage activities, events, gaming and groups.' },
        { href: '/account/hosting', label: 'Activities you host', icon: '🗂️', body: 'Approve people who asked to join.' },
        { href: '/account/scanner', label: 'Check-in scanner', icon: '📷', body: 'Check people in at the entrance.' },
      ],
    },
    {
      title: 'Profile & settings',
      items: [
        { href: user?.username ? `/u/${user.username}` : '/account/profile', label: 'Profile', icon: '🪪', body: 'Your public profile card.' },
        { href: '/account/profile', label: 'Edit profile', icon: '✏️', body: 'Photo, cover, introduction and interests.' },
        { href: '/account/profile#username', label: 'Username', icon: '@', body: 'Your public handle.' },
        { href: '/account/profile#privacy', label: 'Privacy settings', icon: '🛡️', body: 'Who sees each part of your profile.' },
        { href: '/account/settings', label: 'Settings', icon: '⚙️', body: 'Password, devices and preferences.' },
        { href: '/faq', label: 'Help & support', icon: '❓', body: 'Questions, contact and WhatsApp support.' },
        { href: '/account/delete', label: 'Delete my account', icon: '🗑️', body: 'Erase your profile and personal data for good.', danger: true },
      ],
    },
  ];

  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES}>
      {user && (
        <>
        {/* Phones: navy profile card, then the menu in rounded white cards. */}
        <div className="-mx-5 -mt-5 bg-cream pb-6 md:hidden" data-testid="account-phone">
          <div className="th-bar relative overflow-hidden rounded-b-[2rem] bg-gradient-to-br from-acacia-600 via-acacia-700 to-acacia-900 px-5 pb-7 pt-4 text-white shadow-[0_18px_40px_-22px_rgba(17,21,33,0.9)]">
            <span className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-clay-400/20 blur-2xl" aria-hidden />
            <span className="absolute -bottom-12 -left-8 h-36 w-36 rounded-full bg-acacia-500/50 blur-2xl" aria-hidden />
            <div className="relative flex items-center gap-4">
              <span className="inline-block rounded-full bg-clay-400/20 p-1 ring-2 ring-clay-400"><Avatar name={user.name} src={user.avatarUrl} size="xl" /></span>
              <div className="min-w-0">
                <p className="truncate text-[1.45rem] font-black italic leading-tight">{user.name}</p>
                {user.username ? <p className="text-sm text-white/80">@{user.username}</p> : <Link href="/account/profile" className="text-sm font-semibold text-clay-400 underline">Choose a username</Link>}
                <span className="mt-1 inline-block rounded-full bg-clay-400 px-2.5 py-0.5 text-[0.6875rem] font-bold text-acacia-700">{user.role === 'ADMIN' || user.role === 'STAFF' ? 'Team' : 'Member'}</span>
              </div>
            </div>
            {(user.role === 'ADMIN' || user.role === 'STAFF') && (
              <Link href="/admin" className="relative mt-5 flex h-12 items-center justify-center gap-2 rounded-full bg-clay-400 text-sm font-bold text-acacia-700 shadow-lg">Open the control centre <span aria-hidden>›</span></Link>
            )}
          </div>
          <VerifyEmailCard className="mx-4 mt-5" />
          {groups.map((group) => (
            <section key={group.title} className="mx-4 mt-5">
              <h2 className="mb-2 flex items-center gap-2 px-1 text-xs font-extrabold uppercase tracking-wider text-acacia-700"><span className="h-3.5 w-1 rounded-full bg-clay-400" aria-hidden />{group.title}</h2>
              <ul className="divide-y divide-sand-deep overflow-hidden rounded-2xl bg-white shadow-[0_8px_24px_-16px_rgba(17,21,33,0.35)]">
                {group.items.map((item) => (
                  <li key={item.label}>
                    <Link href={item.href} className={`flex min-h-14 items-center gap-3 px-4 text-[0.9375rem] font-semibold hover:bg-clay-50 ${item.danger ? 'text-danger' : 'text-acacia-700'}`}>
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-clay-100 text-lg" aria-hidden>{item.icon}</span>
                      <span className="flex-1">{item.label}</span>
                      {item.badge ? <span className="rounded-full bg-clay-100 px-2.5 text-[0.6875rem] font-bold leading-6 text-clay-700">{item.badge}</span> : null}
                      {item.count ? <span className="min-w-6 rounded-full bg-clay-400 px-2 text-center text-xs font-bold leading-6 text-acacia-700">{item.count}</span> : null}
                      <span className="text-clay-500" aria-hidden>›</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <button type="button" onClick={signOut} className="mx-4 mt-5 flex min-h-14 w-[calc(100%-2rem)] items-center gap-3 rounded-2xl bg-white px-4 text-left text-[0.9375rem] font-bold text-danger shadow-[0_8px_24px_-16px_rgba(17,21,33,0.35)]">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-clay-100 text-lg" aria-hidden>↪</span> Sign out
          </button>
        </div>

        <div className="hidden space-y-8 md:block">
          <div className="flex flex-wrap items-center gap-4">
            <Avatar name={user.name} src={user.avatarUrl} size="xl" />
            <div>
              <h1 className="font-display text-3xl font-black italic text-acacia-700">Hello, {user.name.split(' ')[0]}</h1>
              {user.username ? <p className="text-sm font-semibold text-ink-soft">@{user.username}</p> : <Link href="/account/profile" className="text-sm font-semibold text-acacia-700 underline">Choose a username</Link>}
              <p className="text-sm text-ink-muted">{[user.city, user.country].filter(Boolean).join(', ') || 'Add your city to your profile so people nearby can find you.'}</p>
            </div>
            {(user.role === 'ADMIN' || user.role === 'STAFF') && (
              <Link href="/admin" className="ml-auto inline-flex h-11 items-center rounded-full bg-clay-400 px-5 text-sm font-bold text-acacia-700">Open the control centre</Link>
            )}
          </div>

          <VerifyEmailCard className="max-w-xl" />

          <section>
            <h2 className="text-sm font-bold uppercase tracking-wider text-acacia-700">Your trip applications</h2>
            {applications === null ? (
              <p className="mt-3 text-sm text-ink-muted">Loading…</p>
            ) : applications.length === 0 ? (
              <p className="mt-3 text-sm text-ink-soft">None yet. <Link href="/travel" className="font-semibold text-acacia-600 underline">See upcoming trips</Link>.</p>
            ) : (
              <ul className="mt-3 grid gap-2">
                {applications.slice(0, 4).map((application) => (
                  <li key={application.reference}>
                    <Link href={`/account/applications/${application.reference}`} className="flex items-center justify-between rounded-xl border border-line bg-white p-4 text-sm">
                      <span className="font-semibold">{application.trip.title} · {new Date(application.departure.startDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</span>
                      <span className="text-xs font-bold text-acacia-700">{APPLICATION_STATUS_LABELS[application.status] ?? application.status}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {groups.map((group) => (
            <section key={group.title}>
              <h2 className="text-sm font-bold uppercase tracking-wider text-acacia-700">{group.title}</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {group.items.map((tile) => (
                  <Link key={tile.label} href={tile.href} className="card-lift flex gap-3 rounded-xl border border-line bg-white p-5">
                    <span className="text-xl" aria-hidden>{tile.icon}</span>
                    <span>
                      <span className="flex items-center gap-2 text-lg font-bold text-acacia-700">{tile.label}{tile.badge ? <span className="rounded-full bg-clay-100 px-2 text-xs leading-5 text-clay-700">{tile.badge}</span> : null}{tile.count ? <span className="rounded-full bg-clay-100 px-2 text-xs leading-5 text-clay-700">{tile.count}</span> : null}</span>
                      <span className="mt-1 block text-sm text-ink-muted">{tile.body}</span>
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          ))}

          <button type="button" onClick={signOut} className="inline-flex h-11 items-center rounded-full border border-line-strong bg-white px-5 text-sm font-semibold text-danger">Sign out</button>
          <section className="rounded-xl bg-[color:var(--color-cream)] p-5 text-sm text-ink-soft">
            Looking for something to do? <Link href="/" className="font-semibold text-acacia-600 underline">Browse activities</Link>, <Link href="/?tab=events" className="font-semibold text-acacia-600 underline">see events</Link> or <Link href="/experiences/host" className="font-semibold text-acacia-600 underline">host your own</Link>.
          </section>
        </div>
        </>
      )}
    </DashboardShell>
  );
}
