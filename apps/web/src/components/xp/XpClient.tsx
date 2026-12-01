'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { ROW_ITEM, XpCard, XpRow, type XpCardData } from './XpUI';

/**
 * "Recommended for You": needs to know who is looking, so it is loaded in the
 * browser. Built from the member's interests and city; hidden when there is
 * nothing genuinely matching (or nobody signed in).
 */
export function RecommendedRow({ path, title = 'Recommended for You' }: { path: string; title?: string }) {
  const { status } = useSession();
  const [items, setItems] = useState<XpCardData[]>([]);
  useEffect(() => {
    if (status !== 'authenticated') return;
    void api.get<{ recommended: XpCardData[] }>(path).then((r) => setItems(r.recommended ?? [])).catch(() => setItems([]));
  }, [status, path]);
  if (!items.length) return null;
  return (
    <XpRow title={title} icon="✨">
      {items.map((c) => <li key={`${c.type}-${c.id}`} className={ROW_ITEM}><XpCard card={c} dark /></li>)}
    </XpRow>
  );
}
