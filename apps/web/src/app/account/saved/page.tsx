'use client';

import { askConfirm, askText } from '@/components/ui/AskSheet';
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
  wishlistId: string | null;
}
interface List { id: string; name: string; count: number; cover: string | null }

const LABEL: Record<string, string> = { TRIP: 'Trip', PLACE: 'Place', EXPERIENCE: 'Experience', EVENT: 'Event', ACTIVITY: 'Activity', COUNTRY: 'Destination', CITY: 'Destination' };
const GROUP: Record<string, string> = { TRIP: 'TRIP', PLACE: 'PLACE', EVENT: 'EVENT', ACTIVITY: 'ACTIVITY', EXPERIENCE: 'ACTIVITY', COUNTRY: 'TRIP', CITY: 'TRIP' };

/**
 * Wishlists: the member's named lists (cover, name, how many saved), then the
 * picture cards of what is in the chosen list. Each card opens the listing;
 * the heart unsaves it. Lists can be renamed or deleted.
 */
export default function WishlistPage() {
  const [items, setItems] = useState<Saved[] | null>(null);
  const [lists, setLists] = useState<List[]>([]);
  const [open, setOpen] = useState<string | null>(null); // a wishlist id, 'NONE' for unsorted, or null for all
  const [tab, setTab] = useState<'ALL' | 'TRIP' | 'PLACE' | 'EVENT' | 'ACTIVITY'>('ALL');
  const [note, setNote] = useState('');
  const load = () => {
    void api.get<Saved[]>('/community/saved').then(setItems).catch(() => setItems([]));
    void api.get<{ items: List[] }>('/community/wishlists').then((r) => setLists(r.items)).catch(() => setLists([]));
  };
  useEffect(() => {
    load();
  }, []);
  const inList = (items ?? []).filter((item) => (open === null ? true : open === 'NONE' ? !item.wishlistId : item.wishlistId === open));
  const unsorted = (items ?? []).filter((item) => !item.wishlistId).length;
  const current = lists.find((l) => l.id === open);
  const count = (key: string) => inList.filter((item) => GROUP[item.itemType] === key).length;
  const shown = inList.filter((item) => tab === 'ALL' || GROUP[item.itemType] === tab);
  const tabs = [{ key: 'ALL' as const, label: 'All', count: inList.length }, ...(['TRIP', 'PLACE', 'EVENT', 'ACTIVITY'] as const).map((key) => ({ key, label: { TRIP: 'Trips', PLACE: 'Places', EVENT: 'Events', ACTIVITY: 'Activities' }[key], count: count(key) })).filter((tabItem) => tabItem.count > 0)];
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="Wishlist">
      {lists.length > 0 && (
        <ul className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" aria-label="Your wishlists">
          {[{ id: '', name: 'Everything', count: items?.length ?? 0, cover: items?.find((i) => i.image)?.image ?? null }, ...lists, ...(unsorted ? [{ id: 'NONE', name: 'Not in a list', count: unsorted, cover: items?.find((i) => !i.wishlistId && i.image)?.image ?? null }] : [])].map((l) => {
            const on = (open ?? '') === l.id;
            return (
              <li key={l.id || 'all'}>
                <button type="button" aria-pressed={on} onClick={() => { setOpen(l.id || null); setTab('ALL'); }} className="block w-full text-left">
                  <span className={`relative block aspect-square overflow-hidden rounded-2xl bg-ds-ground ${on ? 'ring-2 ring-ds-primary' : 'ring-1 ring-line'}`}>
                    {l.cover && <SmartImage src={l.cover} alt="" fill sizes="(max-width: 640px) 50vw, 20vw" className="object-cover" />}
                  </span>
                  <span className="mt-2 block truncate text-sm font-bold">{l.name}</span>
                  <span className="block text-xs text-ink-muted">{l.count} saved</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {current && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-lg font-bold">{current.name}</h2>
          <button type="button" className="min-h-11 rounded-full px-4 text-sm font-semibold ring-1 ring-line" onClick={async () => {
            const name = (await askText('Rename this wishlist', current.name))?.trim();
            if (!name) return;
            await api.patch(`/community/wishlists/${current.id}`, { name }).then(load).catch((e: Error) => setNote(e.message));
          }}>Rename</button>
          <button type="button" className="min-h-11 rounded-full px-4 text-sm font-semibold text-ds-danger ring-1 ring-line" onClick={async () => {
            if (!(await askConfirm(`Delete “${current.name}” and the ${current.count} saved in it?`))) return;
            await api.delete(`/community/wishlists/${current.id}`).then(() => { setOpen(null); load(); }).catch((e: Error) => setNote(e.message));
          }}>Delete</button>
        </div>
      )}
      {note && <p className="mb-3 text-sm text-ds-danger">{note}</p>}
      {inList.length > 0 && <FilterTabs value={tab} onChange={setTab} tabs={tabs} />}
      {items === null ? <Loading /> : items.length === 0 ? (
        <EmptyNote text="Your saved places and experiences will appear here." links={[{ href: '/discovery', label: 'Discover' }, { href: '/experiences', label: 'Explore places' }]} />
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((item) => (
            <li key={`${item.itemType}-${item.itemId}`} className="relative overflow-hidden rounded-2xl bg-ds-ground ring-1 ring-line">
              <Link href={item.href} className="relative block aspect-[4/3]" aria-label={`${item.title} (${LABEL[item.itemType] ?? item.itemType})`}>
                {item.image && <SmartImage src={item.image} alt="" fill sizes="(max-width: 640px) 50vw, 25vw" className="object-cover" />}
                <span className="absolute inset-0 bg-gradient-to-t from-[#07090f]/85 to-transparent" aria-hidden />
                <span className="absolute inset-x-2.5 bottom-2 block">
                  <span className="line-clamp-2 text-sm font-bold leading-tight text-white sm:text-base">{item.title}</span>
                  <span className="mt-1 inline-block rounded-full bg-ds-primary px-2 py-0.5 text-[0.625rem] font-bold text-ds-primary-ink">{LABEL[item.itemType] ?? item.itemType}</span>
                </span>
              </Link>
              <button
                type="button"
                aria-label={`Remove ${item.title} from your wishlist`}
                onClick={async () => {
                  setItems((rows) => (rows ?? []).filter((row) => !(row.itemId === item.itemId && row.itemType === item.itemType)));
                  await api.post('/community/saved', { itemType: item.itemType, itemId: item.itemId }).catch(() => load());
                }}
                className="absolute right-2 top-2 inline-flex h-10 w-10 items-center justify-center rounded-full bg-ds-surface-raised/90 text-lg text-ds-danger shadow"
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
