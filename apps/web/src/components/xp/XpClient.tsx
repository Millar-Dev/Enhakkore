'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { PRIMARY, ROW_ITEM, XpCard, XpEmpty, XpRow, type XpCardData } from './XpUI';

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

/**
 * "Around you": what is coming up in the member's own country, their city
 * first, from the location they gave at sign-up (or later in their profile).
 * Hidden for visitors; members with no location get a short prompt instead.
 */
export function AroundYouRow() {
  const { status } = useSession();
  const [data, setData] = useState<{ place: { city: string | null; country: string; code: string | null } | null; items: XpCardData[]; inCity: number } | null>(null);
  useEffect(() => {
    if (status !== 'authenticated') return;
    void api.get<NonNullable<typeof data>>('/public/xp/around-me').then(setData).catch(() => setData(null));
  }, [status]);
  if (status !== 'authenticated' || !data) return null;
  if (!data.place) {
    return (
      <p className="mt-6 rounded-2xl bg-ds-surface-sunken px-4 py-3 text-sm text-ds-ink">
        📍 <Link href="/account/profile" className="font-bold text-ds-primary-strong underline">Add your country and city</Link> to see activities around you.
      </p>
    );
  }
  const where = data.inCity > 0 && data.place.city ? data.place.city : data.place.country;
  const href = `/experiences/discover${data.place.code ? `?country=${data.place.code}` : ''}`;
  return (
    <XpRow title={`Around you in ${where}`} icon="📍" href={href}>
      {data.items.length ? data.items.map((c) => <li key={`${c.type}-${c.id}`} className={ROW_ITEM}><XpCard card={c} /></li>) : (
        <li className="w-full">
          <XpEmpty title={`Nothing planned around ${data.place.city ?? data.place.country} yet`} body="Be the first: start an activity, a meetup or a party and people nearby will see it here.">
            <Link href="/experiences/create" className={PRIMARY}>Start something</Link>
          </XpEmpty>
        </li>
      )}
    </XpRow>
  );
}
