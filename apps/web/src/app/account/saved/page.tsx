'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { EmptyNote, FilterTabs, Loading } from '@/components/account/RecordCards';
import { SmartImage } from '@/components/public/SmartImage';
import { api } from '@/lib/api';

interface Saved {
  itemType: string;
  itemId: string;
  title: string;
  href: string;
  image: string | null;
}

const LABEL: Record<string, string> = { TRIP: 'Trip', PLACE: 'Place', EXPERIENCE: 'Experience', EVENT: 'Event', ACTIVITY: 'Activity', COUNTRY: 'Destination', CITY: 'Destination' };
const GROUP: Record<string, string> = { TRIP: 'TRIP', PLACE: 'PLACE', EVENT: 'EVENT', ACTIVITY: 'ACTIVITY', EXPERIENCE: 'ACTIVITY', COUNTRY: 'TRIP', CITY: 'TRIP' };

/** Wishlist: picture cards of saved listings. Each card opens the original listing; the heart unsaves it. */
export default function WishlistPage() {
  const [items, setItems] = useState<Saved[] | null>(null);
  const [tab, setTab] = useState<'ALL' | 'TRIP' | 'PLACE' | 'EVENT' | 'ACTIVITY'>('ALL');
  const load = () => api.get<Saved[]>('/community/saved').then(setItems).catch(() => setItems([]));
  useEffect(() => {
    void load();
  }, []);
  const count = (key: string) => (items ?? []).filter((item) => GROUP[item.itemType] === key).length;
  const shown = (items ?? []).filter((item) => tab === 'ALL' || GROUP[item.itemType] === tab);
  const tabs = [{ key: 'ALL' as const, label: 'All', count: items?.length }, ...(['TRIP', 'PLACE', 'EVENT', 'ACTIVITY'] as const).map((key) => ({ key, label: { TRIP: 'Trips', PLACE: 'Places', EVENT: 'Events', ACTIVITY: 'Activities' }[key], count: count(key) })).filter((tabItem) => tabItem.count > 0)];
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="Wishlist">
      {items && items.length > 0 && <FilterTabs value={tab} onChange={setTab} tabs={tabs} />}
      {items === null ? <Loading /> : items.length === 0 ? (
        <EmptyNote text="Your saved places and experiences will appear here." links={[{ href: '/discovery', label: 'Discover' }, { href: '/explore', label: 'Explore places' }]} />
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((item) => (
            <li key={`${item.itemType}-${item.itemId}`} className="relative overflow-hidden rounded-2xl bg-[#0b2342] ring-1 ring-line">
              <Link href={item.href} className="relative block aspect-[4/3]" aria-label={`${item.title} (${LABEL[item.itemType] ?? item.itemType})`}>
                {item.image && <SmartImage src={item.image} alt="" fill sizes="(max-width: 640px) 50vw, 25vw" className="object-cover" />}
                <span className="absolute inset-0 bg-gradient-to-t from-[#06152a]/85 to-transparent" aria-hidden />
                <span className="absolute inset-x-2.5 bottom-2 block">
                  <span className="line-clamp-2 text-sm font-bold leading-tight text-white sm:text-base">{item.title}</span>
                  <span className="mt-1 inline-block rounded-full bg-clay-400 px-2 py-0.5 text-[0.625rem] font-bold text-acacia-700">{LABEL[item.itemType] ?? item.itemType}</span>
                </span>
              </Link>
              <button
                type="button"
                aria-label={`Remove ${item.title} from your wishlist`}
                onClick={async () => {
                  setItems((rows) => (rows ?? []).filter((row) => !(row.itemId === item.itemId && row.itemType === item.itemType)));
                  await api.post('/community/saved', { itemType: item.itemType, itemId: item.itemId }).catch(() => load());
                }}
                className="absolute right-2 top-2 inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-lg text-[#c0392b] shadow"
              >
                ♥
              </button>
            </li>
          ))}
        </ul>
      )}
    </DashboardShell>
  );
}
