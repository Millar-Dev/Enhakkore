import Link from 'next/link';
import type { ReactNode } from 'react';
import { apiGet } from '@/lib/api';
import { HUB_BG } from './HubUI';

/**
 * Tournaments and leaderboards open when the gaming communities reach the
 * member count set in Settings → Gaming Hub. Until then these pages explain
 * that, with the real count, and point to the communities.
 */
export async function UnlockGate({ title, children }: { title: string; children: ReactNode }) {
  const hub = await apiGet<{ unlock?: { members: number; threshold: number; unlocked: boolean } }>('/public/gaming/hub', 60);
  const u = hub?.unlock;
  if (!u || u.unlocked) return <>{children}</>;
  const pct = Math.min(100, Math.round((u.members / Math.max(1, u.threshold)) * 100));
  return (
    <div className={`${HUB_BG} min-h-[70vh] text-white`}>
      <div className="shell max-w-xl py-14 text-center">
        <p className="text-4xl" aria-hidden>🔒</p>
        <h1 className="mt-3 font-display text-[clamp(1.8rem,7vw,2.6rem)] uppercase leading-none tracking-wide">{title} open soon</h1>
        <p className="mt-3 text-sm text-white/75">The Gaming Hub starts with communities. {title} open when the gaming communities reach {u.threshold.toLocaleString()} members.</p>
        <div className="mx-auto mt-5 h-2 max-w-xs overflow-hidden rounded-full bg-white/10"><div className="h-full bg-zone-cyan" style={{ width: `${pct}%` }} /></div>
        <p className="mt-2 text-xs text-white/60">{u.members.toLocaleString()} of {u.threshold.toLocaleString()} members</p>
        <Link href="/experiences/gaming/communities" className="mt-6 inline-flex min-h-11 items-center rounded-full bg-zone-cyan px-5 text-sm font-bold text-zone-bg">Join your game’s community</Link>
      </div>
    </div>
  );
}
