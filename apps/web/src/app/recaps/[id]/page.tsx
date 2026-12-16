'use client';

import { use, useEffect, useState } from 'react';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { RecapCard, type Recap } from '@/components/recaps/Recaps';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';

/** One recap, for shared links. Visibility is decided by the server. */
export default function RecapPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { status } = useSession();
  const [recap, setRecap] = useState<Recap | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (status === 'loading') return;
    api.get<Recap>(`/recaps/${id}`).then(setRecap).catch((e) => setError(e instanceof ApiError && e.status === 404 ? (status === 'authenticated' ? 'This recap is not available.' : 'This recap is not available. Sign in to see recaps shared with members.') : 'Could not load this recap.'));
  }, [id, status]);
  return (
    <PublicShell app footer={false}>
      <AppBar back="/?view=recaps" title="Recap" />
      <div className="mx-auto max-w-xl px-4 py-4">
        {recap ? <RecapCard recap={recap} onRemoved={() => setError('Removed.')} /> : error ? <p className="rounded-2xl bg-ds-surface-raised p-6 text-center text-sm text-ds-ink-muted">{error}</p> : <div className="h-96 animate-pulse rounded-2xl bg-ds-surface-sunken" />}
      </div>
    </PublicShell>
  );
}
