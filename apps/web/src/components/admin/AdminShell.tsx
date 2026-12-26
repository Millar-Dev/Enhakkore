'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Avatar, cx } from '@/components/ui';
import { MENU, can, canAll, heldForTwoFactor, isPartnerAccount, visibleMenu } from '@/lib/admin';
import { useSession } from '@/lib/session';

/**
 * The control centre's frame: a sidebar on a computer, a drawer on a phone,
 * and a search box that finds any section or setting by name.
 *
 * It checks the account is the owner or a staff member before showing
 * anything. That is for the screen only — every request the pages make is
 * checked again by the API.
 */
export function AdminShell({ title, actions, children, permission, team = false }: { title?: string; actions?: ReactNode; children: ReactNode; permission?: string; /** Not for partners: about everyone's listings. */ team?: boolean }) {
  const { user, status, signOut } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (status === 'anonymous') router.replace(`/admin/login?next=${encodeURIComponent(pathname)}`);
  }, [status, router, pathname]);
  useEffect(() => setOpen(false), [pathname]);

  const menu = useMemo(() => visibleMenu(user), [user]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return menu.flatMap((group) => group.items).filter((item) => `${item.label} ${item.keywords ?? ''}`.toLowerCase().includes(q)).slice(0, 8);
  }, [menu, query]);

  if (status !== 'authenticated' || !user) {
    return <div className="flex min-h-screen items-center justify-center bg-[#f7f4ee] text-[#5d6474]">Loading the control centre…</div>;
  }
  if (user.role !== 'ADMIN' && user.role !== 'STAFF') {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[color:var(--color-cream)] p-6 text-center">
        <p className="font-display text-3xl text-acacia-700">This area is for the Enhakkore team</p>
        <Link href="/" className="font-semibold text-acacia-600 underline">Back to the website</Link>
      </div>
    );
  }
  const allowed = team ? (permission ? canAll(user, permission) : !isPartnerAccount(user)) : !permission || can(user, permission);
  const held = !!permission && heldForTwoFactor(user, permission);
  const heldAreas = user.twoFactorHeld ?? [];
  const isActive = (href: string) => {
    const path = href.split('?')[0]!;
    return path === '/admin' ? pathname === '/admin' : pathname === path || pathname.startsWith(`${path}/`);
  };

  const nav = (
    <nav className="space-y-5" aria-label="Control centre">
      {menu.map((group) => (
        <div key={group.title}>
          <p className="flex items-center gap-2 rounded-lg bg-[#f7f4ee] px-3 py-2 text-[0.72rem] font-extrabold uppercase tracking-[0.12em] text-[#111521] ring-1 ring-black/[0.04]"><span aria-hidden className="h-2 w-2 rounded-full bg-[#d4b07a]" />{group.title}</p>
          <ul className="mt-2 space-y-0.5">
            {group.items.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={cx(
                    'relative flex min-h-10 items-center rounded-lg px-3 py-1.5 text-[0.875rem] font-medium transition-colors',
                    isActive(item.href) ? 'bg-[#fbf6ec] font-bold text-[#8a6630] before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-[#d4b07a]' : 'text-[#232838] hover:bg-[#f7f4ee] hover:text-[#0b0e16]',
                  )}
                >
                  {item.label}
                  {heldForTwoFactor(user, item.permission) && <span className="ml-auto pl-2 text-[0.6875rem] font-semibold text-[#8a6630]" title="Needs two-step sign-in">🔒</span>}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="admin-theme min-h-screen bg-[#f7f4ee] text-[#0b0e16]">
      <aside className="no-scrollbar fixed inset-y-0 left-0 hidden w-64 overflow-y-auto border-r border-[#e9e4da] bg-white px-3 py-5 lg:block">
        <Link href="/admin" className="mb-6 flex items-center gap-3 rounded-2xl border border-[#e9e4da] bg-white p-2.5 text-[#111521] shadow-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/refined/enhakkore-icon-192.png" alt="Enhakkore" width={44} height={44} className="h-11 w-11 rounded-xl" />
          <span className="text-[0.875rem] font-extrabold leading-tight">Control centre<span className="block text-[0.6875rem] font-semibold text-[#8a6630]">Enhakkore</span></span>
        </Link>
        <SiteLink />
        {nav}
      </aside>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button className="absolute inset-0 bg-black/40" aria-label="Close menu" onClick={() => setOpen(false)} />
          <aside className="enh-drawer absolute inset-y-0 left-0 w-[82%] max-w-xs overflow-y-auto bg-white px-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-[calc(1.25rem+env(safe-area-inset-top))]">
            <div className="mb-5 flex items-center justify-between px-1">
              <span className="flex items-center gap-2.5 text-[#111521]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/brand/refined/enhakkore-icon-192.png" alt="Enhakkore" width={44} height={44} className="h-11 w-11 rounded-xl ring-1 ring-black/5" />
                <span className="text-[0.875rem] font-extrabold leading-tight">Control centre<span className="block text-[0.6875rem] font-semibold text-[#8a6630]">Enhakkore</span></span>
              </span>
              <button onClick={() => setOpen(false)} className="inline-flex h-11 w-11 items-center justify-center rounded-full text-[#0b0e16] hover:bg-[#f7f4ee]" aria-label="Close menu">✕</button>
            </div>
            <SiteLink onClick={() => setOpen(false)} />
            {nav}
          </aside>
        </div>
      )}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-40 border-b border-[#e9e4da] bg-white/95 pt-[env(safe-area-inset-top)] text-[#0b0e16] backdrop-blur">
          <div className="flex h-14 items-center gap-2 px-3 md:h-16 md:px-6">
            <button onClick={() => setOpen(true)} className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-[#f7f4ee] lg:hidden" aria-label="Open menu">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M4 7h16M4 12h16M4 17h16" /></svg>
            </button>
            <div className="relative flex-1">
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Find a section or setting — e.g. “WhatsApp”, “prices”, “expenses”"
                className="h-11 w-full max-w-xl text-ellipsis rounded-full border border-[#ddd] bg-white px-4 text-sm text-[#0b0e16] shadow-[0_2px_10px_-6px_rgba(0,0,0,.25)] placeholder:text-[#5d6474] focus:border-[#0b0e16] focus:outline-none"
                aria-label="Search the control centre"
              />
              {matches.length > 0 && (
                <ul className="absolute left-0 top-12 w-full max-w-xl overflow-hidden rounded-2xl bg-white p-1.5 text-[#0b0e16] shadow-[0_18px_48px_-12px_rgba(17,17,17,.35)] ring-1 ring-black/5">
                  {matches.map((item) => (
                    <li key={item.href}>
                      <Link href={item.href} onClick={() => setQuery('')} className="block rounded-xl px-3 py-2.5 text-sm hover:bg-[#f7f4ee]">{item.label}</Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <Link href="/admin/notifications" aria-label="Notifications" className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-[#f7f4ee]">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
            </Link>
            <Link href="/" data-testid="admin-to-site" aria-label="Go to the website" className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full bg-[#fbf6ec] px-3 text-sm font-bold text-[#8a6630] hover:bg-[#fbf6ec]"><span aria-hidden>🌐</span><span className="hidden min-[420px]:inline">Website</span></Link>
            <div className="flex items-center gap-2">
              <Avatar name={user.name} src={user.avatarUrl} size="sm" />
              <div className="hidden text-xs leading-tight md:block">
                <p className="font-semibold text-[#0b0e16]">{user.name}</p>
                <p className="text-[#5d6474]">{user.adminRoleName ?? 'Owner'}</p>
              </div>
              <button onClick={() => { signOut(); router.replace('/signin'); }} className="ml-1 inline-flex min-h-10 items-center px-1 text-xs font-semibold text-danger hover:underline">Sign out</button>
            </div>
          </div>
        </header>

        <main className="px-3 py-5 md:px-8 md:py-8">
          {heldAreas.length > 0 && !held && pathname !== '/admin/two-factor' && (
            <div className="mb-5 flex flex-col gap-3 rounded-[1.25rem] bg-[#fbf6ec] p-4 ring-1 ring-[#d4b07a]/40 sm:flex-row sm:items-center sm:justify-between" data-testid="two-factor-banner">
              <p className="text-sm text-[#232838]"><strong className="font-bold text-[#0b0e16]">Set up two-step sign-in</strong> to open {heldAreaNames(heldAreas)}. Everything else works as usual.</p>
              <Link href="/admin/two-factor" className={`${btn.gold} shrink-0 whitespace-nowrap self-start sm:self-auto`}>Set it up</Link>
            </div>
          )}
          {(title || actions) && (
            <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between md:mb-7">
              {title && <h1 className="text-[1.75rem] font-extrabold leading-tight tracking-tight text-[#0b0e16] md:text-[2.1rem]">{title}</h1>}
              {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
            </div>
          )}
          {held ? (
            <TwoFactorNotice />
          ) : allowed ? (
            children
          ) : (
            <p className="rounded-2xl bg-white p-6 text-[#5d6474] ring-1 ring-black/5">Your role does not include this section. Ask the owner if you need it.</p>
          )}
        </main>
      </div>
    </div>
  );
}

const AREA_NAMES: Record<string, string> = { finance: 'Finance', donations: 'Donations', payments: 'Payment settings', settings: 'Website settings', staff: 'Team & roles', security: 'Security' };
const heldAreaNames = (areas: string[]) => {
  const names = areas.map((area) => AREA_NAMES[area] ?? area);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
};

/** Shown in place of an area that waits for two-step sign-in. The API refuses it too. */
function TwoFactorNotice() {
  return (
    <section className="mx-auto max-w-lg rounded-[1.25rem] bg-white p-6 text-center shadow-[0_6px_20px_-14px_rgba(0,0,0,0.35)] ring-1 ring-black/5 md:p-8" data-testid="two-factor-notice">
      <span aria-hidden className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#fbf6ec] text-2xl">🔒</span>
      <h2 className="mt-4 text-xl font-extrabold tracking-tight text-[#0b0e16]">Set up two-step sign-in to open this area</h2>
      <p className="mt-2 text-sm text-[#5d6474]">Money, payment details, settings, the team and security need a 6-digit code from an authenticator app on your phone when you sign in. It takes about two minutes. Everything else in the control centre keeps working.</p>
      <Link href="/admin/two-factor" className={cx(btn.gold, 'mt-5 h-12 w-full max-w-xs text-[0.95rem]')} data-testid="two-factor-notice-setup">Set up two-step sign-in</Link>
    </section>
  );
}

/** Leave the control centre for the website in the same tab; the site's account menu leads back here. */
function SiteLink({ onClick }: { onClick?: () => void }) {
  return (
    <Link href="/" onClick={onClick} className="mb-4 flex min-h-11 items-center gap-2 rounded-xl bg-[#fbf6ec] px-3 text-sm font-bold text-[#8a6630]">
      <span aria-hidden>←</span> Go to the website
    </Link>
  );
}

/* Small shared pieces for admin screens. */

export function Panel({ title, children, className, actions }: { title?: string; children: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <section className={cx('rounded-[1.25rem] bg-white p-4 shadow-[0_6px_20px_-14px_rgba(0,0,0,0.35)] ring-1 ring-black/5 md:p-6', className)}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-[1.05rem] font-extrabold tracking-tight text-[#0b0e16]">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function StatusPill({ status }: { status: string }) {
  const tone =
    ['PUBLISHED', 'CONFIRMED', 'ACTIVE', 'VERIFIED', 'SUCCEEDED', 'ENABLED', 'APPROVED', 'OPEN', 'COMPLETED', 'RESOLVED', 'CONVERTED'].includes(status)
      ? 'bg-safari-50 text-safari-700'
      : ['PENDING_REVIEW', 'APPLIED', 'PENDING_PAYMENT', 'PENDING', 'PLEDGED', 'NEW', 'REQUESTED', 'WAITLIST', 'REVIEWING', 'IN_PROGRESS', 'CONTACTED'].includes(status)
        ? 'bg-[#fbf6ec] text-warning'
        : ['REJECTED', 'CANCELLED', 'DECLINED', 'FAILED', 'SUSPENDED', 'DISABLED', 'SPAM', 'REFUNDED'].includes(status)
          ? 'bg-danger-soft text-danger'
          : 'bg-sand text-ink-muted';
  return <span className={cx('inline-flex rounded-full px-2.5 py-1 text-[0.6875rem] font-bold uppercase tracking-wide', tone)}>{status.replace(/_/g, ' ').toLowerCase()}</span>;
}

export const btn = {
  /** Small buttons for actions inside a card or list row. */
  small: 'inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-[#ddd] bg-white px-3 text-xs font-semibold text-[#0b0e16] hover:border-[#0b0e16] disabled:opacity-50',
  smallDanger: 'inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-danger/30 bg-white px-3 text-xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-50',
  primary: 'inline-flex h-10 items-center justify-center gap-2 rounded-full bg-[#d4b07a] px-4 text-sm font-bold text-[#0b0d14] shadow-[0_8px_18px_-10px_rgba(212,176,122,0.9)] hover:bg-[#d4b07a] disabled:opacity-50',
  gold: 'inline-flex h-10 items-center justify-center gap-2 rounded-full bg-[#0b0e16] px-4 text-sm font-bold text-white hover:bg-black disabled:opacity-50',
  secondary: 'inline-flex h-10 items-center justify-center gap-2 rounded-full border border-[#ddd] bg-white px-4 text-sm font-semibold text-[#0b0e16] hover:border-[#0b0e16] disabled:opacity-50',
  danger: 'inline-flex h-10 items-center justify-center gap-2 rounded-full border border-danger/30 bg-white px-4 text-sm font-semibold text-danger hover:bg-danger-soft disabled:opacity-50',
  green: 'inline-flex h-10 items-center justify-center gap-2 rounded-full bg-safari-500 px-4 text-sm font-bold text-white hover:bg-safari-600 disabled:opacity-50',
};

export { MENU };
