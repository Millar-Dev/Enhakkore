'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';

interface Viewer {
  requestStatus: string | null;
  isOrganiser: boolean;
  onlineDetails: string | null;
}

interface ActivityInfo { id: string; joinMode?: string; chatEnabled?: boolean }

const STATUS_TEXT: Record<string, string> = {
  REQUESTED: 'Request sent — waiting for the organiser to approve it.',
  APPROVED: 'You are in. See you there!',
  WAITLIST: 'You are on the waitlist. We will let you know if a space opens.',
  DECLINED: 'Your request was not accepted this time.',
  CANCELLED: 'You withdrew your request.',
};

/**
 * Join an activity. When the organiser accepts everyone automatically (the
 * default), Join lets the member in at once and opens the activity's group
 * chat. When the organiser approves each person, it sends a request instead.
 */
export function JoinPanel({ slug, open, whatsappHref, joinMode = 'INSTANT' }: { slug: string; open: boolean; whatsappHref: string; joinMode?: string }) {
  const { status } = useSession();
  const router = useRouter();
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [activity, setActivity] = useState<ActivityInfo | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    api
      .get<{ viewer: Viewer | null; activity: ActivityInfo }>(`/public/activities/${slug}`)
      .then((result) => { setViewer(result.viewer); setActivity(result.activity); })
      .catch(() => undefined);

  useEffect(() => {
    if (status === 'authenticated') void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, slug]);

  if (!open) {
    return <p className="text-sm text-ink-muted">This activity is not taking requests.</p>;
  }
  if (status !== 'authenticated') {
    return (
      <div className="grid gap-3">
        <Link href={`/signin?next=/activities/${slug}`} className="inline-flex h-12 items-center justify-center rounded-full bg-ds-primary font-bold text-ds-primary-ink">
          {instantFor(joinMode) ? 'Sign in to join' : 'Sign in to request to join'}
        </Link>
        <a href={whatsappHref} target="_blank" rel="noreferrer noopener" className="inline-flex h-12 items-center justify-center rounded-full border border-line-strong bg-ds-surface-raised text-sm font-semibold">
          Ask about it on WhatsApp
        </a>
      </div>
    );
  }
  if (viewer?.isOrganiser) {
    return (
      <Link href="/account/hosting" className="inline-flex h-12 items-center justify-center rounded-full bg-ds-primary font-bold text-ds-primary-ink">
        Manage participants
      </Link>
    );
  }

  const current = viewer?.requestStatus;
  const live = current && ['REQUESTED', 'APPROVED', 'WAITLIST'].includes(current);
  const instant = instantFor(activity?.joinMode ?? joinMode);
  const chatHref = activity?.chatEnabled && activity.id ? `/account/chats/open?type=ACTIVITY&id=${activity.id}` : null;

  return (
    <div className="grid gap-3">
      {current && <p className="rounded-xl bg-[color:var(--color-cream)] p-3 text-sm font-medium text-acacia-700">{STATUS_TEXT[current]}</p>}
      {viewer?.onlineDetails && (
        <div className="rounded-xl border border-safari-100 bg-ds-success-soft p-3 text-sm">
          <p className="font-bold text-acacia-700">How to join online</p>
          <p className="mt-1 whitespace-pre-line text-ink-soft">{viewer.onlineDetails}</p>
        </div>
      )}
      {!live && (
        <>
          {!instant && <textarea value={message} onChange={(event) => setMessage(event.target.value)} maxLength={500} placeholder="A short note to the organiser (optional)" className="field" />}
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const result = await api.post<{ status: string; joined?: boolean; chatId?: string | null }>(`/community/activities/${slug}/join`, instant ? {} : { message: message || undefined });
                // In at once: straight to the activity's group chat.
                if (result.joined && result.chatId) return router.push(`/account/chats/${result.chatId}`);
                await load();
              } catch (caught) {
                setError(caught instanceof ApiError ? caught.message : 'Could not send your request.');
              } finally {
                setBusy(false);
              }
            }}
            className="h-12 rounded-full bg-ds-primary font-bold text-ds-primary-ink hover:bg-ds-primary-hover hover:text-ds-primary-ink disabled:opacity-50"
          >
            {busy ? (instant ? 'Joining…' : 'Sending…') : instant ? 'Join' : 'Request to join'}
          </button>
          <p className="text-center text-xs text-ink-muted">{instant ? 'You are in at once — no waiting for approval.' : 'The organiser approves each person before they join.'}</p>
        </>
      )}
      {current === 'APPROVED' && chatHref && (
        <Link href={chatHref} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-ds-primary text-sm font-bold text-ds-primary-ink">💬 Open the group chat</Link>
      )}
      {live && (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api.post(`/community/activities/${slug}/leave`);
              await load();
            } finally {
              setBusy(false);
            }
          }}
          className="h-11 rounded-full border border-line-strong text-sm font-semibold text-ink-muted"
        >
          {current === 'APPROVED' ? 'Leave this activity' : 'Withdraw my request'}
        </button>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

const instantFor = (mode: string | undefined) => mode !== 'APPROVAL';
