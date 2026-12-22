'use client';

import { use, useEffect, useState } from 'react';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { RecapCard, type Recap } from '@/components/recaps/Recaps';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';

/** One recap, for shared links. Visibility is decided by the server. */
export default function RecapPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ activity?: string | string[] }> }) {
  const { id } = use(params);
  // A private activity's recap opens with that activity's address in the link.
  const { activity } = use(searchParams);
  const via = typeof activity === 'string' ? `?activity=${encodeURIComponent(activity)}` : '';
  const { status } = useSession();
  const [recap, setRecap] = useState<Recap | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (status === 'loading') return;
    api.get<Recap>(`/recaps/${id}${via}`).then(setRecap).catch((e) => setError(e instanceof ApiError && e.status === 404 ? (status === 'authenticated' ? 'This recap is not available.' : 'This recap is not available. Sign in to see recaps shared with members.') : 'Could not load this recap.'));
  }, [id, via, status]);
  return (
    <PublicShell app footer={false}>
      <AppBar back="/?view=recaps" title="Recap" />
      <div className="mx-auto max-w-xl px-4 py-4">
        {recap ? <RecapCard recap={recap} onRemoved={() => setError('Removed.')} /> : error ? <p className="rounded-2xl bg-white p-6 text-center text-sm text-[#5d6474]">{error}</p> : <div className="h-96 animate-pulse rounded-2xl bg-[#f7f4ee]" />}
      </div>
    </PublicShell>
  );
}
