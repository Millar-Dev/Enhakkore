'use client';

import { askConfirm } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { COUNTRIES } from '@enhakkore/shared';
import { AdminShell, Panel, btn } from '@/components/admin/AdminShell';
import { SearchSelect } from '@/components/ui/SearchSelect';
import { AddPlaceForm } from '@/components/admin/AddPlaceForm';
import { ApiError, api } from '@/lib/api';
import { Select } from '@/components/ui/Select';

interface Candidate { osmRef: string; name: string; latitude: number; longitude: number; category: string; address: string | null; area: string | null; phone: string | null; website: string | null; menuUrl: string | null; openingHours: { days: string; hours: string }[]; services: string[]; commonsFile: string | null; osmUrl: string; existing: string | null }
interface Photo { file: string; thumb: string; credit: string; license: string; descriptionUrl: string }
interface PlaceRow { id: string; values?: Record<string, unknown>; name?: string; slug?: string }

/**
 * Add real places to Explore from OpenStreetMap (open map data, free to reuse
 * with credit), with freely licensed Wikimedia Commons photos. Booking sites
 * and Google Maps content are never copied.
 */
export default function PlacesImportPage() {
  const [tab, setTab] = useState<'add' | 'import' | 'auto' | 'missing' | 'check' | 'photos'>('auto');
  return (
    <AdminShell title="Add places to Explore" permission="places.create" team>
      <div className="no-scrollbar mb-4 flex gap-2 overflow-x-auto">
        <button type="button" className={`chip shrink-0 ${tab === 'auto' ? 'chip-active' : ''}`} onClick={() => setTab('auto')}>All towns (automatic)</button>
        <button type="button" className={`chip shrink-0 ${tab === 'missing' ? 'chip-active' : ''}`} onClick={() => setTab('missing')}>Missing information</button>
        <button type="button" className={`chip shrink-0 ${tab === 'add' ? 'chip-active' : ''}`} onClick={() => setTab('add')}>Add a place</button>
        <button type="button" className={`chip shrink-0 ${tab === 'import' ? 'chip-active' : ''}`} onClick={() => setTab('import')}>Import a city</button>
        <button type="button" className={`chip ${tab === 'check' ? 'chip-active' : ''}`} onClick={() => setTab('check')}>Check & publish</button>
        <button type="button" className={`chip ${tab === 'photos' ? 'chip-active' : ''}`} onClick={() => setTab('photos')}>Photos & map pins</button>
      </div>
      {tab === 'auto' ? <AutoImport /> : tab === 'missing' ? <MissingInfo /> : tab === 'add' ? <AddPlaceForm /> : tab === 'import' ? <Importer /> : tab === 'check' ? <CheckAndPublish /> : <PhotosAndPins />}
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
    if (!(await askConfirm(`Import ${refs.length} places as drafts? Nothing is public until your team checks each one with the business.`))) return;
    setBusy(true);
    try {
      const result = await api.post<{ created: { name: string; photo: boolean }[]; skipped: { name: string }[] }>('/cc/places-import/import', { country: form.country, city: form.city, refs, withPhotos });
      setMessage(`${result.created.length} places added (${result.created.filter((c) => c.photo).length} with a free photo). ${result.skipped.length ? `${result.skipped.length} were already listed.` : ''} They are drafts: open “Check & publish” to confirm each with the business before it goes live.`);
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
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1 text-sm font-semibold">Country<SearchSelect ariaLabel="Country" placeholder="Type a country…" value={form.country} options={COUNTRIES.map((c) => ({ value: c.code, label: c.name }))} onChange={(country) => setForm({ ...form, country })} /></div>
          <label className="grid gap-1 text-sm font-semibold">City or town<input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className="field" placeholder="Dar es Salaam" /></label>
        </div>
        <p className="mt-4 text-sm font-semibold">What to find</p>
        <div role="radiogroup" aria-label="What to find" className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {kinds.map((k) => {
            const active = form.kind === k.key;
            const icon = { stays: '🛏️', restaurants: '🍽️', cafes: '☕', bars: '🍸', attractions: '🏛️' }[k.key] ?? '📍';
            return (
              <button key={k.key} type="button" role="radio" aria-checked={active} onClick={() => setForm({ ...form, kind: k.key })} className={`flex min-h-[5.5rem] flex-col items-start justify-between rounded-2xl border p-3 text-left text-sm transition ${active ? 'border-[#d4b07a] bg-[#07090f] text-white shadow-md' : 'border-line bg-white text-ink hover:border-[#d4b07a]'}`}>
                <span className="text-2xl" aria-hidden>{icon}</span>
                <span className="font-semibold leading-tight">{k.label}</span>
              </button>
            );
          })}
        </div>
        <button type="button" disabled={busy} onClick={search} className={`${btn.primary} mt-4 h-12 w-full sm:w-auto`}>{busy && !items ? 'Searching the map…' : 'Search'}</button>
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
            <label className="flex items-center gap-2"><input type="checkbox" checked={withPhotos} onChange={(e) => setWithPhotos(e.target.checked)} /> Attach the free photo the map links to (checked before publishing)</label>
            <button type="button" disabled={busy || chosen.size === 0} onClick={importChosen} className={btn.gold}>Import {chosen.size} selected</button>
          </div>
          <ul className="mt-3 divide-y divide-line text-sm">
            {shown.map((item) => (
              <li key={item.osmRef} className="flex gap-3 py-3">
                <input type="checkbox" aria-label={`Select ${item.name}`} disabled={!!item.existing} checked={chosen.has(item.osmRef)} onChange={(e) => setChosen((cur) => { const next = new Set(cur); if (e.target.checked) next.add(item.osmRef); else next.delete(item.osmRef); return next; })} className="mt-1 h-5 w-5" />
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">{item.name}</span> <span className="text-xs text-ink-muted">· {item.category}{item.area ? ` · ${item.area}` : ''}</span>
                  {item.existing && <Link href={`/experiences/places/${item.existing}`} target="_blank" className="ml-2 text-xs font-semibold text-acacia-700 underline">already listed</Link>}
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
          <p className="text-sm"><strong>{place.name}</strong> · <Link href={`/experiences/places/${place.slug}`} target="_blank" className="underline">view</Link> · <button type="button" className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-[#ddd] bg-white px-3 text-xs font-semibold text-[#0b0e16] hover:border-[#0b0e16]" onClick={() => { setPlace(null); setPhotos(null); }}>choose another</button></p>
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

interface Draft { id: string; slug: string; name: string; category: string | null; city: string | null; phone: string | null; website: string | null; coverImage: string | null; imageCredit: string | null; sourceUrl: string | null; latitude: number | null; longitude: number | null }

/** Imported places stay drafts until a person confirms them with the business (and checks any photo). */
function CheckAndPublish() {
  const [items, setItems] = useState<Draft[] | null>(null);
  const [checks, setChecks] = useState<Record<string, { details: boolean; photo: boolean; removePhoto: boolean }>>({});
  const [message, setMessage] = useState<string | null>(null);
  const load = () => api.get<{ items: Draft[] }>('/cc/places-import/drafts').then((d) => setItems(d.items)).catch(() => setItems([]));
  useEffect(() => {
    void load();
  }, []);
  const get = (id: string) => checks[id] ?? { details: false, photo: false, removePhoto: false };
  const set = (id: string, change: Partial<{ details: boolean; photo: boolean; removePhoto: boolean }>) => setChecks((c) => ({ ...c, [id]: { ...get(id), ...change } }));
  return (
    <Panel>
      <p className="text-sm text-ink-soft">Call or message the business to confirm the name, location and details. Then tick the boxes and publish. Until then nothing from the map is public.</p>
      {message && <p role="status" className="mt-3 rounded-xl bg-sand p-3 text-sm">{message}</p>}
      {items === null ? <p className="mt-3 text-sm text-ink-muted">Loading…</p> : items.length === 0 ? <p className="mt-3 text-sm text-ink-muted">Nothing waiting. Import a city first.</p> : (
        <ul className="mt-3 grid gap-3">
          {items.map((p) => {
            const c = get(p.id);
            return (
              <li key={p.id} className="rounded-2xl border border-line p-3 text-sm">
                <div className="flex gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {p.coverImage && !c.removePhoto ? <img src={p.coverImage} alt="" className="h-20 w-24 shrink-0 rounded-xl object-cover" /> : <span className="flex h-20 w-24 shrink-0 items-center justify-center rounded-xl bg-sand text-2xl" aria-hidden>📍</span>}
                  <span className="min-w-0">
                    <span className="block font-semibold">{p.name}</span>
                    <span className="block text-xs text-ink-muted">{[p.category, p.city, p.phone, p.website].filter(Boolean).join(' · ')}</span>
                    {p.imageCredit && <span className="block text-xs text-ink-muted">{p.imageCredit}</span>}
                    <span className="mt-1 flex flex-wrap gap-3 text-xs">
                      <Link href={`/admin/r/places/${p.id}`} className="underline">Edit details</Link>
                      {p.sourceUrl && <a href={p.sourceUrl} target="_blank" rel="noreferrer" className="underline">Map source</a>}
                      {p.latitude != null && <a href={`https://www.openstreetmap.org/?mlat=${p.latitude}&mlon=${p.longitude}#map=18/${p.latitude}/${p.longitude}`} target="_blank" rel="noreferrer" className="underline">Check the pin</a>}
                    </span>
                  </span>
                </div>
                <div className="mt-3 grid gap-2">
                  <label className="flex items-start gap-2"><input type="checkbox" checked={c.details} onChange={(e) => set(p.id, { details: e.target.checked })} className="mt-0.5 h-5 w-5" /> I confirmed the name, location and details with the business.</label>
                  {p.coverImage && (
                    <>
                      <label className="flex items-start gap-2"><input type="checkbox" checked={c.photo} disabled={c.removePhoto} onChange={(e) => set(p.id, { photo: e.target.checked })} className="mt-0.5 h-5 w-5" /> The photo shows this place, and its free licence and credit are shown.</label>
                      <label className="flex items-start gap-2"><input type="checkbox" checked={c.removePhoto} onChange={(e) => set(p.id, { removePhoto: e.target.checked, photo: false })} className="mt-0.5 h-5 w-5" /> Remove the photo instead.</label>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={!c.details || (!!p.coverImage && !c.photo && !c.removePhoto)}
                    className={`${btn.green} justify-self-start`}
                    onClick={async () => {
                      try {
                        await api.post(`/cc/places/${p.id}/verify-publish`, { detailsConfirmed: true, photoChecked: c.photo, removePhoto: c.removePhoto });
                        setMessage(`${p.name} is live in Explore, marked “Verified by Enhakkore”.`);
                        await load();
                      } catch (caught) {
                        setMessage(caught instanceof ApiError ? caught.message : 'Could not publish.');
                      }
                    }}
                  >
                    Verified — publish
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}


interface AutoData {
  settings: { enabled: boolean; countries: string[]; minPopulation: number; perKind: number; kinds: string[]; publish: boolean; enrichWebsites: boolean; googleDailyLimit: number; lastRunAt: string | null };
  kinds: { key: string; label: string }[];
  next: { country: string; name: string; population: number } | null;
  citiesDone: number;
  recent: { country: string; city: string; at: string; created: number; skipped: number; error?: string; retry?: boolean }[];
  totals: { imported: number; unverified: number; withPhotos: number; googlePhotos: number; noPhoto: number };
  google: { connected: boolean; usedToday: number };
}

/** Automatic import of every town in the chosen countries, one town every few minutes. */
function AutoImport() {
  const [data, setData] = useState<AutoData | null>(null);
  const [form, setForm] = useState<AutoData['settings'] | null>(null);
  const [countryText, setCountryText] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.get<AutoData>('/cc/places-import/auto').then((d) => { setData(d); setForm(d.settings); setCountryText(d.settings.countries.join(', ')); }).catch((e) => setMessage(e instanceof ApiError ? e.message : 'Could not load.'));
  useEffect(() => void load(), []);
  if (!data || !form) return <Panel title="Automatic import"><p className="text-sm text-ink-muted">{message ?? 'Loading…'}</p></Panel>;
  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await api.put('/cc/places-import/auto', { ...form, countries: countryText.split(/[\s,]+/).filter(Boolean) });
      setMessage('Saved.');
      await load();
    } catch (e) {
      setMessage(e instanceof ApiError ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };
  const runNow = async () => {
    setBusy(true);
    setMessage('Importing the next town — this can take a minute…');
    try {
      const r = await api.post<{ result: { city: string; created: number; skipped: number; error: string | null } | null }>('/cc/places-import/auto/run');
      setMessage(r.result ? (r.result.error ? `${r.result.city}: ${r.result.error}` : `${r.result.city}: ${r.result.created} new listings, ${r.result.skipped} already listed.`) : 'Nothing left to import for these settings.');
      await load();
    } catch (e) {
      setMessage(e instanceof ApiError ? e.message : 'The import failed.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-4">
      <Panel title="Restaurants, hotels, bars and lounges in every town">
        <p className="text-sm text-ink-soft">Every few minutes Enhakkore takes the next town in the countries below (largest first) and adds its named hotels and other stays, restaurants, cafés, and bars, pubs, lounges and nightclubs from <strong>OpenStreetMap</strong> (open map data, credited on each listing). Where a place has a website, its social links, phone, email and a short description are read from that website. Listings say <strong>“Not yet verified”</strong> until the team checks them. Google Maps and booking sites are never copied — their listings, photos and reviews belong to them.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} className="h-5 w-5" /> Import automatically</label>
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={form.publish} onChange={(e) => setForm({ ...form, publish: e.target.checked })} className="h-5 w-5" /> Publish at once (marked “Not yet verified”)</label>
          <label className="grid gap-1 text-sm font-semibold">Countries (codes, in order)<input value={countryText} onChange={(e) => setCountryText(e.target.value)} className="field" placeholder="TZ, KE, UG, RW" /><span className="text-xs font-normal text-ink-muted">Two-letter codes, e.g. TZ Tanzania, KE Kenya, UG Uganda, RW Rwanda, ZA South Africa, NG Nigeria, AE UAE.</span></label>
          <label className="grid gap-1 text-sm font-semibold">Skip towns smaller than<input type="number" min={1000} step={1000} value={form.minPopulation} onChange={(e) => setForm({ ...form, minPopulation: Number(e.target.value) })} className="field" /></label>
          <label className="grid gap-1 text-sm font-semibold">Most listings per kind per town<input type="number" min={5} max={200} value={form.perKind} onChange={(e) => setForm({ ...form, perKind: Number(e.target.value) })} className="field" /></label>
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={form.enrichWebsites} onChange={(e) => setForm({ ...form, enrichWebsites: e.target.checked })} className="h-5 w-5" /> Fill gaps from each place’s own website</label>
        </div>
        <fieldset className="mt-3"><legend className="text-sm font-semibold">What to import</legend><div className="mt-1 flex flex-wrap gap-2">{data.kinds.map((k) => <label key={k.key} className={`chip cursor-pointer !h-auto min-h-10 max-w-full !whitespace-normal py-2 text-left ${form.kinds.includes(k.key) ? 'chip-active' : ''}`}><input type="checkbox" className="sr-only" checked={form.kinds.includes(k.key)} onChange={(e) => setForm({ ...form, kinds: e.target.checked ? [...form.kinds, k.key] : form.kinds.filter((x) => x !== k.key) })} />{k.label}</label>)}</div></fieldset>
        <div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void save()} className={btn.primary}>Save</button><button type="button" disabled={busy} onClick={() => void runNow()} className={btn.secondary}>Import the next town now</button></div>
        {message && <p role="status" className="mt-2 text-sm text-ink-soft">{message}</p>}
      </Panel>
      <Panel title="Photos (Google Places)">
        <p className="text-sm text-ink-soft">Explore shows <strong>only listings with photos</strong>. Listings without their own photo are matched to Google Maps; Google’s photos are then shown live with the photographers’ credits (Google allows that; their photos are never copied into Enhakkore). Each lookup is billed by Google, so there is a daily limit.</p>
        <p className="mt-2 text-sm"><strong>{data.totals.withPhotos}</strong> with their own photos · <strong>{data.totals.googlePhotos}</strong> with Google photos · <strong>{data.totals.noPhoto}</strong> without photos (hidden until they have one)</p>
        {data.google.connected ? (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm font-semibold">Most Google lookups per day<input type="number" min={0} max={5000} value={form.googleDailyLimit} onChange={(e) => setForm({ ...form, googleDailyLimit: Number(e.target.value) })} className="field w-40" /></label>
            <span className="pb-3 text-sm text-ink-muted">{data.google.usedToday} used today</span>
            <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { const r = await api.post<{ result: { checked: number; matched: number } | null }>('/cc/places-import/google/run'); setMessage(r.result ? `Checked ${r.result.checked} listings; found photos for ${r.result.matched}.` : 'Nothing to check.'); await load(); } catch (e) { setMessage(e instanceof ApiError ? e.message : 'Failed.'); } finally { setBusy(false); } }} className={btn.secondary}>Find photos now</button>
          </div>
        ) : (
          <p className="mt-3 rounded-xl bg-[color:var(--color-cream)] p-3 text-sm">Not connected. Add <code>GOOGLE_MAPS_API_KEY</code> to the API service on Render (Settings → Environment), then redeploy. Until then only listings with their own photos appear.</p>
        )}
      </Panel>
      <Panel title="Free photos and Tanzania landmarks">
        <p className="text-sm text-ink-soft">Every few minutes the server also looks for <strong>free photos</strong> for listings without one: the photo the map links to, the place’s Wikidata image, or a Wikimedia Commons photo taken within 300 m whose title names the place. It also lists well-known <strong>Tanzanian landmarks</strong> (national parks, beaches, heritage sites) — only when Wikidata places them in Tanzania and has a free photo — and labelled <strong>demo</strong> stays, food spots and venues that cannot be booked.</p>
        <TanzaniaSeed onMessage={setMessage} />
      </Panel>
      <Panel title="Progress">
        <p className="text-sm text-ink-soft">{data.totals.imported} imported listings live ({data.totals.unverified} not yet verified) · {data.citiesDone} towns done · next: {data.next ? `${data.next.name} (${data.next.country}, about ${data.next.population.toLocaleString()} people)` : 'nothing left for these settings'}{data.settings.lastRunAt ? ` · last run ${new Date(data.settings.lastRunAt).toLocaleString()}` : ''}</p>
        <p className="mt-1 text-xs text-ink-muted">The import runs while the API is awake. On the free hosting plan it sleeps when nobody visits, so progress pauses then.</p>
        <ul className="mt-3 divide-y divide-line text-sm">{data.recent.map((r) => <li key={`${r.country}|${r.city}`} className="flex flex-wrap justify-between gap-2 py-2"><span className="font-semibold">{r.city} <span className="font-normal text-ink-muted">({r.country})</span></span><span className={r.error ? 'text-danger' : 'text-ink-muted'}>{r.error ? r.error : `${r.created} new · ${r.skipped} already listed`} · {new Date(r.at).toLocaleDateString()}</span></li>)}</ul>
      </Panel>
    </div>
  );
}

const FIELDS = ['Phone', 'Website', 'Email', 'Address', 'Opening hours', 'Photo', 'Description'];

/** Imported listings that still miss details: open one to add what the map did not have. */
function MissingInfo() {
  const [field, setField] = useState('');
  const [city, setCity] = useState('');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<{ id: string; slug: string; name: string; status: string; city: string | null; category: string | null; website: string | null; missing: string[] }[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      const params = new URLSearchParams({ ...(field ? { field } : {}), ...(city ? { city } : {}), ...(q ? { q } : {}) });
      api.get<{ items: NonNullable<typeof items> }>(`/cc/places-import/missing?${params}`).then((d) => setItems(d.items)).catch(() => setItems([]));
    }, 300);
    return () => clearTimeout(t);
  }, [field, city, q]);
  return (
    <Panel title="Missing information">
      <p className="text-sm text-ink-soft">Imported listings that are not yet verified and still miss details. Open one, add what you found (call the place, visit, or ask the owner), and set its information source to Verified when it is checked.</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <input value={q} onChange={(e) => setQ(e.target.value)} className="field" placeholder="Search by name" aria-label="Search by name" />
        <input value={city} onChange={(e) => setCity(e.target.value)} className="field" placeholder="City" aria-label="City" />
        <Select value={field} onChange={(e) => setField(e.target.value)} className="field" aria-label="Missing"><option value="">Anything missing</option>{FIELDS.map((f) => <option key={f}>{f}</option>)}</Select>
      </div>
      {note && <p role="status" className="mt-2 text-sm text-ink-soft">{note}</p>}
      {items === null ? <p className="mt-3 text-sm text-ink-muted">Loading…</p> : items.length === 0 ? <p className="mt-3 text-sm text-ink-muted">Nothing missing here.</p> : (
        <ul className="mt-3 divide-y divide-line">
          {items.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <span className="min-w-0"><span className="block font-semibold">{p.name} {p.status === 'DRAFT' && <span className="text-xs text-ink-muted">(draft)</span>}</span><span className="block text-xs text-ink-muted">{[p.category, p.city].filter(Boolean).join(' · ')} — missing: {p.missing.join(', ')}</span></span>
              <span className="flex gap-2">
                {p.website && <button type="button" className="chip" onClick={async () => { const r = await api.post<{ changed: boolean }>(`/cc/places/${p.id}/enrich`).catch(() => ({ changed: false })); setNote(r.changed ? `Found more for ${p.name} on its website.` : `Nothing new on ${p.name}’s website.`); }}>Read website</button>}
                <Link href={`/admin/r/places/${p.id}`} className={btn.primary}>Edit</Link>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Progress of the landmarks and demo listings, with buttons to run a step now. */
function TanzaniaSeed({ onMessage }: { onMessage: (text: string) => void }) {
  const [state, setState] = useState<{ landmarks: Record<string, string>; demos: Record<string, string>; totals: { landmarks: number; demos: number }; lastError?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.get<NonNullable<typeof state>>('/cc/places-import/tanzania').then(setState).catch(() => undefined);
  useEffect(() => { void load(); }, []);
  const count = (rec: Record<string, string>, v: string) => Object.values(rec).filter((x) => x === v).length;
  const run = async (path: string, done: (r: Record<string, number | string | null>) => string) => {
    setBusy(true);
    try { const r = await api.post<{ result: Record<string, number | string | null> }>(path); onMessage(done(r.result)); await load(); } catch (e) { onMessage(e instanceof ApiError ? e.message : 'Failed.'); } finally { setBusy(false); }
  };
  return (
    <div className="mt-3">
      {state && (
        <p className="text-sm">
          Landmarks: <strong>{count(state.landmarks, 'listed')}</strong> listed, {count(state.landmarks, 'skipped')} skipped (no free photo), {state.totals.landmarks - Object.keys(state.landmarks).length} to check ·
          Demos: <strong>{count(state.demos, 'listed')}</strong> of {state.totals.demos}
          {state.lastError ? <span className="text-danger"> · last problem: {state.lastError}</span> : null}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={busy} className={btn.secondary} onClick={() => void run('/cc/places-import/photos/run', (r) => `Checked ${r.checked} listings; found free photos for ${r.found}.`)}>Find free photos now</button>
        <button type="button" disabled={busy} className={btn.secondary} onClick={() => void run('/cc/places-import/tanzania/run', (r) => (r.error ? `Stopped: ${r.error}` : `Listed ${r.listed}, skipped ${r.skipped}; ${r.remaining} to go.`))}>Add the next landmarks and demos</button>
      </div>
    </div>
  );
}
