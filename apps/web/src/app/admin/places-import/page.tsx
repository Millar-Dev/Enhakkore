'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { COUNTRIES } from '@enhakkore/shared';
import { AdminShell, Panel, btn } from '@/components/admin/AdminShell';
import { ApiError, api } from '@/lib/api';

interface Candidate { osmRef: string; name: string; latitude: number; longitude: number; category: string; address: string | null; area: string | null; phone: string | null; website: string | null; menuUrl: string | null; openingHours: { days: string; hours: string }[]; services: string[]; commonsFile: string | null; osmUrl: string; existing: string | null }
interface Photo { file: string; thumb: string; credit: string; license: string; descriptionUrl: string }
interface PlaceRow { id: string; values?: Record<string, unknown>; name?: string; slug?: string }

/**
 * Add real places to Explore from OpenStreetMap (open map data, free to reuse
 * with credit), with freely licensed Wikimedia Commons photos. Booking sites
 * and Google Maps content are never copied.
 */
export default function PlacesImportPage() {
  const [tab, setTab] = useState<'import' | 'photos'>('import');
  return (
    <AdminShell title="Add places from the map" permission="places.create">
      <div className="mb-4 flex gap-2">
        <button type="button" className={`chip ${tab === 'import' ? 'chip-active' : ''}`} onClick={() => setTab('import')}>Import a city</button>
        <button type="button" className={`chip ${tab === 'photos' ? 'chip-active' : ''}`} onClick={() => setTab('photos')}>Photos & map pins</button>
      </div>
      {tab === 'import' ? <Importer /> : <PhotosAndPins />}
    </AdminShell>
  );
}

function Importer() {
  const [kinds, setKinds] = useState<{ key: string; label: string }[]>([]);
  const [form, setForm] = useState({ country: 'TZ', city: 'Dar es Salaam', kind: 'stays' });
  const [items, setItems] = useState<Candidate[] | null>(null);
  const [area, setArea] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [status, setStatus] = useState<'DRAFT' | 'PUBLISHED'>('DRAFT');
  const [withPhotos, setWithPhotos] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get<{ kinds: { key: string; label: string }[] }>('/cc/places-import/kinds').then((d) => setKinds(d.kinds)).catch(() => undefined);
  }, []);
  const shown = useMemo(() => (items ?? []).filter((i) => !filter || `${i.name} ${i.area ?? ''} ${i.category}`.toLowerCase().includes(filter.toLowerCase())), [items, filter]);

  const search = async () => {
    setBusy(true);
    setMessage(null);
    setItems(null);
    try {
      const data = await api.post<{ area: { displayName: string }; items: Candidate[] }>('/cc/places-import/search', form);
      setItems(data.items);
      setArea(data.area.displayName);
      setChosen(new Set(data.items.filter((i) => !i.existing).map((i) => i.osmRef)));
    } catch (caught) {
      setMessage(caught instanceof ApiError ? caught.message : 'The map search failed.');
    } finally {
      setBusy(false);
    }
  };
  const importChosen = async () => {
    const refs = [...chosen].slice(0, 200);
    if (!refs.length) return;
    if (!window.confirm(`Import ${refs.length} places as ${status === 'PUBLISHED' ? 'published (visible in Explore now)' : 'drafts (you publish them after checking)'}?`)) return;
    setBusy(true);
    try {
      const result = await api.post<{ created: { name: string; photo: boolean }[]; skipped: { name: string }[] }>('/cc/places-import/import', { country: form.country, city: form.city, refs, status, withPhotos });
      setMessage(`${result.created.length} places added (${result.created.filter((c) => c.photo).length} with a free photo). ${result.skipped.length ? `${result.skipped.length} were already listed.` : ''} They are labelled “Not yet verified” until your team confirms them.`);
      await search();
    } catch (caught) {
      setMessage(caught instanceof ApiError ? caught.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Panel>
        <p className="text-sm text-ink-soft">Search a city on <strong>OpenStreetMap</strong> — open map data anyone may reuse with credit. Every place found is real; you choose which to add. They are listed as <em>Not yet verified</em> with a link to the map source until your team confirms them with the business. Booking.com, Airbnb and Google Maps listings and photos are not copied: they belong to those companies and the owners.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          <label className="grid gap-1 text-sm font-semibold">Country<select value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className="field">{COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
          <label className="grid gap-1 text-sm font-semibold">City or town<input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className="field" /></label>
          <label className="grid gap-1 text-sm font-semibold sm:col-span-2">What to find<select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} className="field">{kinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</select></label>
        </div>
        <button type="button" disabled={busy} onClick={search} className={`${btn.primary} mt-3`}>{busy && !items ? 'Searching the map…' : 'Search'}</button>
        {message && <p role="status" className="mt-3 rounded-xl bg-sand p-3 text-sm">{message}</p>}
      </Panel>

      {items && (
        <Panel className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm"><strong>{items.length}</strong> named places in {area}. {items.filter((i) => i.existing).length} already on Enhakkore.</p>
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by name or area" className="field max-w-xs" />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
            <button type="button" className={btn.secondary} onClick={() => setChosen(new Set(shown.filter((i) => !i.existing).map((i) => i.osmRef)))}>Select all shown</button>
            <button type="button" className={btn.secondary} onClick={() => setChosen(new Set())}>Clear</button>
            <label className="flex items-center gap-2"><input type="radio" checked={status === 'DRAFT'} onChange={() => setStatus('DRAFT')} /> Import as drafts</label>
            <label className="flex items-center gap-2"><input type="radio" checked={status === 'PUBLISHED'} onChange={() => setStatus('PUBLISHED')} /> Publish now</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={withPhotos} onChange={(e) => setWithPhotos(e.target.checked)} /> Add the free photo the map links to (if any)</label>
            <button type="button" disabled={busy || chosen.size === 0} onClick={importChosen} className={btn.gold}>Import {chosen.size} selected</button>
          </div>
          <ul className="mt-3 divide-y divide-line text-sm">
            {shown.map((item) => (
              <li key={item.osmRef} className="flex gap-3 py-3">
                <input type="checkbox" aria-label={`Select ${item.name}`} disabled={!!item.existing} checked={chosen.has(item.osmRef)} onChange={(e) => setChosen((cur) => { const next = new Set(cur); if (e.target.checked) next.add(item.osmRef); else next.delete(item.osmRef); return next; })} className="mt-1 h-5 w-5" />
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">{item.name}</span> <span className="text-xs text-ink-muted">· {item.category}{item.area ? ` · ${item.area}` : ''}</span>
                  {item.existing && <Link href={`/explore/${item.existing}`} target="_blank" className="ml-2 text-xs font-semibold text-acacia-700 underline">already listed</Link>}
                  <span className="block text-xs text-ink-muted">{[item.address, item.phone, item.website ? 'website' : null, item.menuUrl ? 'menu link' : null, item.openingHours.length ? 'opening hours' : null, item.commonsFile ? 'free photo' : null].filter(Boolean).join(' · ') || 'Name and location only'}</span>
                  {item.services.length > 0 && <span className="block text-xs text-ink-soft">{item.services.join(' · ')}</span>}
                  <span className="block text-xs"><a href={item.osmUrl} target="_blank" rel="noreferrer" className="underline">Map source</a> · pin {item.latitude.toFixed(5)}, {item.longitude.toFixed(5)}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-ink-muted">Map data © OpenStreetMap contributors (ODbL). Imported listings show this credit.</p>
        </Panel>
      )}
    </>
  );
}

function PhotosAndPins() {
  const [q, setQ] = useState('');
  const [places, setPlaces] = useState<{ id: string; name: string; slug: string }[]>([]);
  const [place, setPlace] = useState<{ id: string; name: string; slug: string } | null>(null);
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [photoQuery, setPhotoQuery] = useState('');
  const [link, setLink] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (q.trim().length < 2) return setPlaces([]);
    const timer = window.setTimeout(() => {
      api.get<{ items: PlaceRow[] }>(`/cc/r/places?q=${encodeURIComponent(q)}&pageSize=10`).then((d) => setPlaces(d.items.map((row) => ({ id: row.id, name: String(row.values?.name ?? row.name ?? ''), slug: String(row.values?.slug ?? row.slug ?? '') })))).catch(() => setPlaces([]));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [q]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setMessage(ok);
    } catch (caught) {
      setMessage(caught instanceof ApiError ? caught.message : 'That did not work.');
    }
  };

  return (
    <Panel>
      <p className="text-sm text-ink-soft">Choose a listed place, then add a freely licensed photo from Wikimedia Commons (the credit is saved and shown), or set its exact map pin from a Google Maps link. To upload your own photos, open the place in <Link href="/admin/r/places" className="underline">Explore — places</Link> and use Cover image and Gallery.</p>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a place by name" className="field mt-3" />
      {places.length > 0 && !place && (
        <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
          {places.map((p) => <li key={p.id}><button type="button" className="min-h-11 w-full px-3 text-left text-sm hover:bg-sand" onClick={() => { setPlace(p); setPhotoQuery(p.name); setPhotos(null); }}>{p.name}</button></li>)}
        </ul>
      )}
      {place && (
        <div className="mt-4 grid gap-4">
          <p className="text-sm"><strong>{place.name}</strong> · <Link href={`/explore/${place.slug}`} target="_blank" className="underline">view</Link> · <button type="button" className="underline" onClick={() => { setPlace(null); setPhotos(null); }}>choose another</button></p>
          <div>
            <p className="text-sm font-semibold">Photos from Wikimedia Commons</p>
            <div className="mt-1 flex gap-2"><input value={photoQuery} onChange={(e) => setPhotoQuery(e.target.value)} className="field" /><button type="button" className={btn.secondary} onClick={() => run(async () => setPhotos((await api.post<{ items: Photo[] }>(`/cc/places/${place.id}/photo-search`, { q: photoQuery })).items), 'Choose a photo that really shows this place.')}>Search</button></div>
            {photos && photos.length === 0 && <p className="mt-2 text-sm text-ink-muted">No freely licensed photos found. Ask the business for photos, or take your own.</p>}
            {photos && photos.length > 0 && (
              <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {photos.map((photo) => (
                  <li key={photo.file} className="overflow-hidden rounded-xl border border-line">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photo.thumb} alt="" className="aspect-[4/3] w-full object-cover" loading="lazy" />
                    <p className="p-2 text-[0.6875rem] text-ink-muted">{photo.credit} · <a href={photo.descriptionUrl} target="_blank" rel="noreferrer" className="underline">source</a></p>
                    <div className="flex gap-1 p-2 pt-0">
                      <button type="button" className="min-h-9 flex-1 rounded-full bg-acacia-600 text-xs font-bold text-white" onClick={() => run(() => api.post(`/cc/places/${place.id}/photo`, { file: photo.file, as: 'cover' }), 'Cover photo set, with its credit.')}>Use as cover</button>
                      <button type="button" className="min-h-9 flex-1 rounded-full border border-line text-xs font-semibold" onClick={() => run(() => api.post(`/cc/places/${place.id}/photo`, { file: photo.file, as: 'gallery' }), 'Added to the gallery, with its credit.')}>Add to gallery</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="text-sm font-semibold">Exact map pin from Google Maps</p>
            <p className="text-xs text-ink-muted">Open the place in Google Maps, copy the full address from the browser’s address bar and paste it here. Only the coordinates are read.</p>
            <div className="mt-1 flex gap-2"><input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.google.com/maps/place/…" className="field" /><button type="button" className={btn.secondary} onClick={() => run(async () => { const c = await api.post<{ latitude: number; longitude: number }>(`/cc/places/${place.id}/pin`, { link }); setLink(''); setMessage(`Pin set to ${c.latitude}, ${c.longitude}.`); }, 'Pin set.')}>Set pin</button></div>
          </div>
        </div>
      )}
      {message && <p role="status" className="mt-3 rounded-xl bg-sand p-3 text-sm">{message}</p>}
    </Panel>
  );
}
