'use client';

import Link from 'next/link';
import { useState } from 'react';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';

/** Create New: exactly six categories. Gaming opens its two kinds. Each goes to the one real form for that record. */
const OPTIONS = [
  { key: 'activities', icon: '🏃', title: 'Activities', body: 'Jogging, hiking, meet-ups — one-time, recurring or ongoing.', href: '/host?group=ACTIVITY' },
  { key: 'events', icon: '📅', title: 'Events', body: 'Workshops, festivals, seminars and social evenings.', href: '/host?group=EVENT' },
  { key: 'trips', icon: '🚌', title: 'Trips & Tours', body: 'Safaris, excursions and group travel — proposed to the travel team.', href: '/host?group=TRAVEL' },
  { key: 'gaming', icon: '🎮', title: 'Gaming', body: 'Sessions and tournaments (casual or competitive).', href: '' },
  { key: 'study', icon: '📚', title: 'Study Groups', body: 'Academic and professional learning groups.', href: '/experiences/study-groups/new' },
  { key: 'groups', icon: '👥', title: 'Communities & Groups', body: 'Interest communities or organised groups.', href: '' },
];

export default function CreateNewPage() {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="Create new">
      <p className="mb-4 text-sm text-ink-muted">What would you like to create?</p>
      <ul className="grid max-w-2xl gap-3">
        {OPTIONS.map((option) => (
          <li key={option.key}>
            {option.href ? (
              <Link href={option.href} className="flex min-h-[4.5rem] items-center gap-4 rounded-2xl border border-line bg-ds-surface-raised p-4 hover:border-ds-primary">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-ds-ground text-2xl" aria-hidden>{option.icon}</span>
                <span className="min-w-0 flex-1"><span className="block font-bold text-ink [overflow-wrap:anywhere]">{option.title}</span><span className="block text-sm text-ink-muted">{option.body}</span></span>
                <span className="text-ink-faint" aria-hidden>›</span>
              </Link>
            ) : (
              <>
                <button type="button" aria-expanded={open === option.key} onClick={() => setOpen(open === option.key ? null : option.key)} className={`flex min-h-[4.5rem] w-full items-center gap-4 rounded-2xl border bg-ds-surface-raised p-4 text-left hover:border-ds-primary ${open === option.key ? 'border-ds-primary' : 'border-line'}`}>
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-ds-ground text-2xl" aria-hidden>{option.icon}</span>
                  <span className="min-w-0 flex-1"><span className="block font-bold text-ink [overflow-wrap:anywhere]">{option.title}</span><span className="block text-sm text-ink-muted">{option.body}</span></span>
                  <span className="text-ink-faint" aria-hidden>{open === option.key ? '⌃' : '⌄'}</span>
                </button>
                {open === option.key && (
                  <div className="ml-6 mt-2 grid gap-2 border-l-2 border-ds-primary pl-4">
                    {(option.key === 'gaming'
                      ? [
                          { href: '/experiences/gaming/sessions?create=1', title: 'Gaming Session', body: 'A casual match, practice, training or meet-up.' },
                          { href: '/experiences/gaming/tournaments/new', title: 'Tournament', body: 'Brackets or a league, with free entry.' },
                        ]
                      : [
                          { href: '/experiences/communities/new', title: 'Community', body: 'A space to connect and share ideas — local or global.' },
                          { href: '/experiences/communities/new?kind=group', title: 'Group', body: 'An organised group with a specific purpose or place.' },
                        ]
                    ).map((sub) => (
                      <Link key={sub.href} href={sub.href} className="flex min-h-14 items-center justify-between gap-3 rounded-xl border border-line bg-ds-surface-raised px-4 py-2 hover:border-ds-primary">
                        <span><span className="block font-semibold">{sub.title}</span><span className="block text-xs text-ink-muted">{sub.body}</span></span>
                        <span aria-hidden>›</span>
                      </Link>
                    ))}
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </DashboardShell>
  );
}
