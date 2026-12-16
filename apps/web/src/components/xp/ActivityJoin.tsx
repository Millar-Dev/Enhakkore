'use client';

import { askConfirm } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';

/**
 * Join Activity, pinned at the bottom. Joining registers the member as a
 * participant only: it never joins a community or group, and never creates a
 * chat. Capacity is enforced by the server (waiting list when full).
 */
export function ActivityJoin({ slug, open, joinMode, initialCount, capacity, chatEnabled, activityId }: { slug: string; open: boolean; joinMode: string; initialCount: number; capacity: number | null; chatEnabled: boolean; activityId: string }) {
  const { status } = useSession();
  const router = useRouter();
  const [state, setState] = useState<{ requestStatus: string | null; isOrganiser: boolean } | null>(null);
  const [count, setCount] = useState(initialCount);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const load = useCallback(async () => {
    const r = await api.get<{ viewer: { requestStatus: string | null; isOrganiser: boolean } | null; approvedCount: number }>(`/public/activities/${slug}`).catch(() => null);
    if (r) { setState(r.viewer); setCount(r.approvedCount); }
  }, [slug]);
  useEffect(() => { if (status === 'authenticated') void load(); }, [status, load]);
  const s = state?.requestStatus;
  const full = !!capacity && count >= capacity;
  const join = async () => {
    if (status !== 'authenticated') return router.push(`/signin?next=${encodeURIComponent(`/activities/${slug}`)}`);
    setBusy(true);
    setNote('');
    try {
      const r = await api.post<{ status: string; message?: string }>(`/community/activities/${slug}/join`, {});
      setNote(r.status === 'APPROVED' ? 'You’re in! See you there.' : r.status === 'WAITLIST' ? 'It’s full — you are on the waiting list.' : 'Request sent to the organiser.');
      await load();
      // The page's section bar shows Chat as soon as the server lets them in.
      window.dispatchEvent(new Event('enh:listing-joined'));
    } catch (e) {
      setNote(e instanceof ApiError ? e.message : 'Could not join. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const leave = async () => {
    if (!(await askConfirm('Leave this activity?'))) return;
    setBusy(true);
    try { await api.post(`/community/activities/${slug}/leave`, {}); setNote('You left the activity.'); await load(); window.dispatchEvent(new Event('enh:listing-joined')); } finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-40 border-t border-ds-line bg-ds-surface-raised/97 px-4 py-3 backdrop-blur md:bottom-[calc(3.75rem+env(safe-area-inset-bottom))]">
      <div className="mx-auto flex max-w-3xl items-center gap-3">
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-bold text-ds-ink">{count} {count === 1 ? 'participant' : 'participants'} confirmed</p>
          <p className="truncate text-xs text-ds-ink-muted">{note || (capacity ? (full ? 'Full — waiting list open' : `${capacity - count} of ${capacity} places left`) : 'Open to everyone')}</p>
        </div>
        {state?.isOrganiser ? (
          <Link href="/account/hosting" className="inline-flex min-h-12 items-center rounded-full bg-ds-primary px-5 text-sm font-bold text-ds-primary-ink">Manage</Link>
        ) : !open ? (
          <span className="inline-flex min-h-12 items-center rounded-full bg-ds-surface-sunken px-5 text-sm font-bold text-ds-ink-muted">Not taking part now</span>
        ) : s === 'APPROVED' ? (
          <span className="flex items-center gap-2">
            {chatEnabled && <Link href={`/account/chats/open?type=ACTIVITY&id=${activityId}`} className="inline-flex min-h-12 items-center rounded-full border border-ds-ink px-4 text-sm font-bold">Chat</Link>}
            <button type="button" disabled={busy} onClick={() => void leave()} className="inline-flex min-h-12 items-center rounded-full bg-ds-success px-5 text-sm font-bold text-ds-surface">✓ You’re going</button>
          </span>
        ) : s === 'REQUESTED' ? (
          <span className="inline-flex min-h-12 items-center rounded-full bg-ds-primary-soft px-5 text-sm font-bold text-ds-primary-strong">Request sent</span>
        ) : s === 'WAITLIST' ? (
          <span className="inline-flex min-h-12 items-center rounded-full bg-ds-primary-soft px-5 text-sm font-bold text-ds-primary-strong">On waiting list</span>
        ) : (
          <button type="button" disabled={busy} onClick={() => void join()} className="inline-flex min-h-12 items-center rounded-full bg-ds-primary px-6 text-[0.95rem] font-bold text-ds-primary-ink shadow-[0_8px_18px_-8px_rgba(212,176,122,0.9)]">
            {busy ? 'Joining…' : full ? 'Join waiting list' : joinMode === 'APPROVAL' ? 'Request to join' : 'Join Activity'}
          </button>
        )}
      </div>
    </div>
  );
}
