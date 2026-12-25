'use client';

import { useEffect, useState } from 'react';
import { RecapCard, type Recap } from '@/components/recaps/Recaps';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';

/** One recap, for shared links. Visibility is decided by the server. */
export function RecapView({ id, activity }: { id: string; activity?: string }) {
  // A private activity's recap opens with that activity's address in the link.
  const via = activity ? `?activity=${encodeURIComponent(activity)}` : '';
  const { status } = useSession();
  const [recap, setRecap] = useState<Recap | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (status === 'loading') return;
    api.get<Recap>(`/recaps/${id}${via}`).then(setRecap).catch((e) => setError(e instanceof ApiError && e.status === 404 ? (status === 'authenticated' ? 'This recap is not available.' : 'This recap is not available. Sign in to see recaps shared with members.') : 'Could not load this recap.'));
  }, [id, via, status]);
  return (
    <div className="mx-auto max-w-xl px-4 py-4" data-testid="recap-page">
      {recap ? <RecapCard recap={recap} onRemoved={() => setError('Removed.')} /> : error ? <p className="rounded-2xl bg-white p-6 text-center text-sm text-[#5d6474]">{error}</p> : <div className="h-96 animate-pulse rounded-2xl bg-[#f7f4ee]" />}
    </div>
  );
}
