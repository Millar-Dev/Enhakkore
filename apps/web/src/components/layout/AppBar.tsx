'use client';

import Link from 'next/link';
import { BackLink } from '@/components/ui/BackLink';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

/**
 * The app's top bar (Experiences, Chats): back, title, and icons for
 * notifications and the account. No logo banner, no website menu.
 */
export function AppBar({ title, back, actions, transparent = false, brand = false, hero = false }: { title?: string; back?: string | true; actions?: ReactNode; transparent?: boolean; brand?: boolean; hero?: boolean }) {
  const { status, user } = useSession();
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (status !== 'authenticated') return;
    void api.get<{ unread: number }>('/me/notifications?tab=unread').then((r) => setUnread(r.unread ?? 0)).catch(() => undefined);
  }, [status]);
  // hero: drawn over the page's top photo (white icons, title with a pink underline stroke).
  const icon = `inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${hero ? 'text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.5)]' : transparent ? 'bg-black/35 text-white backdrop-blur' : 'text-ds-ink hover:bg-ds-surface-sunken'}`;
  return (
    <header className={`${hero ? 'absolute inset-x-0 top-0' : transparent ? 'fixed inset-x-0 top-0' : 'sticky top-0 border-b border-ds-line bg-ds-surface-raised/95 text-ds-ink backdrop-blur-xl'} z-40 pt-[env(safe-area-inset-top)]`}>
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-1 px-2 sm:px-4">
        {back ? (
          <BackLink fallback={typeof back === 'string' ? back : '/experiences'} className={icon}><Chevron /></BackLink>
        ) : <span className="w-2" />}
        {brand ? (
          // The brand as plain text, so it sits on the photo or the bar with no box behind it.
          <Link href="/" aria-label="Enhakkore | WSC — Explore" className="flex min-w-0 flex-1 items-center pl-1" data-testid="app-brand">
            <span className={`truncate text-[1.45rem] font-black italic leading-none tracking-tight ${hero || transparent ? 'text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)]' : 'text-ds-ink'}`}>
              Enhakkore <span className={hero || transparent ? 'text-white/70' : 'text-ds-ink-muted'} aria-hidden>|</span> WSC
            </span>
            {title && <span className="sr-only">{title}</span>}
          </Link>
        ) : hero ? (
          <h1 className="relative min-w-0 flex-1 pl-1" data-testid="app-title">
            <span className="relative inline-block text-[1.7rem] font-black italic leading-none tracking-tight text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)]">
              {title}
              <svg className="absolute -bottom-2.5 left-[12%] h-3 w-[78%]" viewBox="0 0 200 14" preserveAspectRatio="none" aria-hidden><defs><linearGradient id="appbar-swoosh" x1="0" x2="1"><stop offset="0" stopColor="#7cc6ee" /><stop offset="1" stopColor="#2e3fe5" /></linearGradient></defs><path d="M4 10C60 3 130 2 196 5c-60 1-118 4-170 9-9 1-27 0-22-4Z" fill="url(#appbar-swoosh)" /></svg>
            </span>
          </h1>
        ) : (
          <h1 className={`min-w-0 flex-1 truncate text-[1.15rem] font-extrabold tracking-tight ${transparent ? 'text-white drop-shadow' : 'text-ds-ink'}`}>{title}</h1>
        )}
        {actions}
        <Link href={status === 'authenticated' ? '/account/notifications' : '/signin?next=/account/notifications'} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} className={`relative ${icon}`}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" /></svg>
          {unread > 0 && <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-ds-coral ring-2 ring-ds-surface-raised" aria-hidden />}
        </Link>
        <Link href={status === 'authenticated' ? '/account' : '/signin'} aria-label="My account" className={icon}>
          {user?.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={user.avatarUrl} alt="" className="h-8 w-8 rounded-full object-cover" />
          ) : status === 'authenticated' && user ? (
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-ds-ink text-xs font-bold text-ds-surface-raised">{user.name.slice(0, 1).toUpperCase()}</span>
          ) : (
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>
          )}
        </Link>
      </div>
    </header>
  );
}
const Chevron = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>;
