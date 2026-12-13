'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ATTRACTION_FEATURES, CUISINES, EXPLORE_SECTIONS, FOOD_FEATURES, LANGUAGES, LISTING_KIND_LABEL, MEALS, NIGHTLIFE_FEATURES, PLACE_PAYMENT_METHODS, ROOM_AMENITIES, ROOM_KINDS,
  STAY_FACILITIES, VENUE_EVENTS, VENUE_FEATURES, listingKindOf, reserveMessage, roomsOf, whatsappLink, type ListingKind, type ResourceDef, type Room,
} from '@enhakkore/shared';
import { ApiError, api } from '@/lib/api';
import { can } from '@/lib/admin';
import { uploadFile } from '@/lib/upload';
import { useSession } from '@/lib/session';
import { Panel, StatusPill, btn } from './AdminShell';
import { Field, LookupProvider, useLookups } from './Fields';
import { Picker } from './Picker';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The one form for every Explore listing. Choose what the place is, and the
 * form shows what matters for it: rooms and house rules for hotels and lodges,
 * cuisine and menu for restaurants, capacity for venues… Nothing is
 * compulsory: save whenever you like and fill the rest later.
 */
export function PlaceEditor({ resource, id }: { resource: ResourceDef; id?: string }) {
  return (
    <LookupProvider>
      <Editor resource={resource} id={id} />
    </LookupProvider>
  );
}

const CURRENCIES = ['TZS', 'USD', 'KES', 'UGX', 'RWF', 'NGN', 'ZAR', 'EUR', 'GBP', 'AED', 'INR', 'CNY', 'JPY', 'CAD', 'AUD', 'EGP', 'MAD', 'GHS', 'ETB', 'ZMW', 'MWK', 'MZN', 'BWP', 'NAD', 'XOF', 'XAF', 'SAR', 'QAR', 'TRY', 'BRL', 'MXN', 'CHF'];
/** Booking and rental sites: their pages are never read or copied, the link is only kept as where guests book. */
const BOOKING_SITES = /(^|\.)(booking\.com|airbnb\.[a-z.]+|expedia\.[a-z.]+|hotels\.com|agoda\.com|vrbo\.com|tripadvisor\.[a-z.]+)$/i;
interface LinkInfo { kind: string; name: string | null; description: string | null; phone: string | null; email: string | null; website: string | null; address: string | null; latitude: number | null; longitude: number | null; openingHours: { days: string; hours: string }[]; menuUrl: string | null; socials: { label: string; url: string }[]; notes: string[]; city: string | null; area: string | null; countryCode: string | null }
const label = 'grid gap-1.5 text-[0.8125rem] font-semibold text-ink-soft';
const input = 'field';

function Editor({ resource, id }: { resource: ResourceDef; id?: string }) {
  const router = useRouter();
  const { user } = useSession();
  const { categories } = useLookups();
  const [v, setV] = useState<Record<string, any> | null>(id ? null : { bookingMode: 'WHATSAPP', facilities: [], amenities: [], roomTypes: [], gallery: [], socials: [], openingHours: [], details: {}, status: 'DRAFT', infoSource: 'BUSINESS_SUBMITTED' });
  // “Add a place → Hotels” on the Explore desk opens the form with that type chosen.
  useEffect(() => {
    if (id) return;
    const start = new URLSearchParams(window.location.search).get('category');
    if (start) setV((cur) => (cur && !cur.categoryId ? { ...cur, categoryId: start } : cur));
  }, [id]);
  const { countries } = useLookups();
  const [where, setWhere] = useState<'link' | 'coords' | 'manual'>('link');
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkMsg, setLinkMsgRaw] = useState<{ ok: boolean; text: string; notes?: string[]; at: 'top' | 'loc' } | null>(null);
  const msgAt = useRef<'top' | 'loc'>('top');
  const setLinkMsg = (m: { ok: boolean; text: string; notes?: string[] } | null) => setLinkMsgRaw(m ? { ...m, at: msgAt.current } : null);
  const [row, setRow] = useState<Record<string, any> | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    const r = await api.get<{ values: Record<string, any>; row: Record<string, any> }>(`/cc/r/places/${id}`);
    setV({ ...r.values, details: r.values.details ?? {}, roomTypes: roomsOf(r.values.roomTypes) });
    setRow(r.row);
    setDirty(false);
  }, [id]);
  useEffect(() => { load().catch((e) => setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Could not load.' })); }, [load]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const set = (patch: Record<string, any>) => { setV((cur) => ({ ...cur!, ...patch })); setDirty(true); };
  const setD = (patch: Record<string, any>) => setV((cur) => { setDirty(true); return { ...cur!, details: { ...(cur!.details ?? {}), ...patch } }; });

  /** Reads a pasted link (or a pin) and fills only the empty parts of the form. Nothing is saved until you save. */
  const fillFrom = async (raw: string, opts: { pinOnly?: boolean } = {}) => {
    const text = raw.trim();
    if (!text) return;
    msgAt.current = opts.pinOnly ? 'loc' : 'top';
    setLinkMsg(null);
    const pin = /^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(text);
    let url: URL | null = null;
    try { url = new URL(pin ? `https://www.google.com/maps?q=${pin[1]},${pin[2]}` : /^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { setLinkMsg({ ok: false, text: 'That is not a link or a “latitude, longitude” pin.' }); return; }
    if (BOOKING_SITES.test(url.hostname)) {
      set({ bookingUrl: url.href.split('?')[0], bookingMode: 'EXTERNAL' });
      setLinkMsg({ ok: true, text: 'Saved as the place’s booking link: guests who tap Reserve go there.', notes: ['Booking and rental sites are not read or copied — their listings, prices and photos belong to them. Type the rooms and prices the place gives you, and add your own photos.'] });
      return;
    }
    setLinkBusy(true);
    try {
      const r = await api.post<LinkInfo>('/cc/places-import/read-link', { url: url.href });
      const cur = v ?? {};
      const patch: Record<string, any> = {};
      const fill = (key: string, val: unknown) => { if (val != null && val !== '' && (cur[key] == null || cur[key] === '' || (Array.isArray(cur[key]) && cur[key].length === 0))) patch[key] = val; };
      if (r.latitude != null && r.longitude != null) { patch.latitude = r.latitude; patch.longitude = r.longitude; }
      fill('address', r.address); fill('area', r.area);
      if (!opts.pinOnly) {
        fill('name', r.name); fill('summary', r.description?.slice(0, 200)); fill('description', r.description);
        fill('phone', r.phone); fill('email', r.email); fill('website', r.website); fill('menuUrl', r.menuUrl);
        fill('openingHours', r.openingHours.length ? r.openingHours : null);
        if (r.socials.length) patch.socials = [...(cur.socials ?? []), ...r.socials.filter((s) => !(cur.socials ?? []).some((x: { url: string }) => x.url === s.url))];
      }
      const filled: string[] = [];
      if (r.countryCode) {
        const country = countries.find((c) => c.code?.toUpperCase() === r.countryCode!.toUpperCase());
        if (country && !cur.countryId) { patch.countryId = country.id; filled.push(country.name); }
        const cid = patch.countryId ?? cur.countryId;
        if (cid && r.city && !cur.cityId) {
          const cities = await api.get<{ id: string; name: string }[]>(`/cc/lookup/cities?countryId=${cid}`).catch(() => []);
          const hit = cities.find((c) => c.name.toLowerCase() === r.city!.toLowerCase());
          if (hit) { patch.cityId = hit.id; filled.push(hit.name); } else filled.push(`${r.city} (choose it in City below)`);
        }
      }
      set(patch);
      const what = Object.keys(patch).filter((k) => !['latitude', 'longitude', 'countryId', 'cityId'].includes(k));
      setLinkMsg({ ok: true, text: [patch.latitude != null ? `Pin set at ${Number(patch.latitude).toFixed(5)}, ${Number(patch.longitude).toFixed(5)}` : null, filled.length ? filled.join(', ') : null, what.length ? `Filled: ${what.join(', ')}` : null].filter(Boolean).join(' · ') || 'Nothing new to fill — the form already has these details.', notes: r.notes });
    } catch (e) {
      setLinkMsg({ ok: false, text: e instanceof ApiError ? e.message : 'That link could not be read.' });
    } finally { setLinkBusy(false); }
  };
  const placeCats = useMemo(() => categories.filter((c) => c.kind === 'PLACE' && c.status !== 'ARCHIVED'), [categories]);
  const cat = placeCats.find((c) => c.id === v?.categoryId);
  const [pickType, setPickType] = useState(false);
  const catGroups = useMemo(() => {
    const out = new Map<string, typeof placeCats>();
    for (const c of placeCats) {
      const label = EXPLORE_SECTIONS.find((x) => x.key === (c.section ?? c.group))?.label ?? c.group ?? 'Other';
      out.set(label, [...(out.get(label) ?? []), c]);
    }
    return [...out.entries()];
  }, [placeCats]);
  const kind: ListingKind = cat ? listingKindOf({ name: cat.name, section: cat.section ?? cat.group }) : 'OTHER';
  const fieldDef = (name: string) => resource.fields.find((f) => f.name === name)!;
  const F = (name: string) => <Field key={name} field={{ ...fieldDef(name), required: false }} value={v?.[name]} onChange={(next) => set({ [name]: next })} siblings={v ?? {}} errors={errors} path={name} />;

  const save = async (override?: Record<string, any>) => {
    if (!v) return;
    setBusy(true); setErrors({}); setMsg(null);
    const photos: string[] = v.photos ?? [v.coverImage, ...(v.gallery ?? [])].filter(Boolean);
    const values = { ...v, ...override, coverImage: photos[0] ?? null, gallery: photos.slice(1), enquiryKind: kind === 'STAY' ? 'ROOM' : kind === 'FOOD' || kind === 'NIGHTLIFE' ? 'TABLE' : kind === 'VENUE' ? 'VENUE' : 'PLACE' };
    delete (values as any).photos;
    try {
      if (id) {
        await api.patch(`/cc/r/places/${id}`, { values });
        await load();
        setMsg({ ok: true, text: 'Saved.' });
      } else {
        const created = await api.post<{ id: string }>('/cc/r/places', { values });
        setDirty(false);
        router.replace(`/admin/r/places/${created.id}?saved=1`);
      }
    } catch (e) {
      if (e instanceof ApiError) { setErrors(e.fields); setMsg({ ok: false, text: Object.keys(e.fields).length ? `${e.message} — ${Object.values(e.fields)[0]}` : e.message }); }
      else setMsg({ ok: false, text: 'Could not save. Check your connection and try again.' });
    } finally { setBusy(false); }
  };
  const setStatus = async (status: string) => {
    if (!id) return save({ status });
    if (dirty) await save();
    setBusy(true);
    try { await api.post(`/cc/r/places/${id}/status`, { status }); await load(); setMsg({ ok: true, text: status === 'PUBLISHED' ? 'Published.' : 'Updated.' }); }
    catch (e) { setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Could not change the status.' }); }
    finally { setBusy(false); }
  };

  if (!v) return <p className="text-ink-muted">{msg?.text ?? 'Loading…'}</p>;
  const photos: string[] = v.photos ?? [v.coverImage, ...(v.gallery ?? [])].filter(Boolean);
  const d = v.details ?? {};
  const status = row?.status ?? v.status;
  const canPublish = can(user, 'places.publish');
  const wa = String(v.whatsapp ?? '').replace(/\D/g, '');

  return (
    <div className="mx-auto max-w-3xl space-y-5 pb-32">
      <Panel title="What are you listing?">
        {cat && !pickType ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-acacia-600 px-4 text-sm font-semibold text-white">{cat.icon ? <span aria-hidden>{cat.icon}</span> : null}{cat.name}</span>
            <button type="button" className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-[#ddd] bg-white px-3 text-xs font-semibold text-[#0b0e16] hover:border-[#0b0e16]" onClick={() => setPickType(true)}>Change</button>
          </div>
        ) : (
          <div className="space-y-4">
            {catGroups.map(([section, list]) => (
              <div key={section}>
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-muted">{section}</p>
                <div className="flex flex-wrap gap-2">
                  {list.map((c) => (
                    <button key={c.id} type="button" onClick={() => { set({ categoryId: c.id }); setPickType(false); }} aria-pressed={v.categoryId === c.id} className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold ${v.categoryId === c.id ? 'border-acacia-600 bg-acacia-600 text-white' : 'border-line bg-white text-ink hover:border-acacia-600'}`}>
                      {c.icon ? <span aria-hidden>{c.icon}</span> : null}{c.name}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {cat && <p className="mt-3 text-sm text-ink-muted">The form below shows what matters for a <strong>{LISTING_KIND_LABEL[kind].toLowerCase()}</strong>.</p>}
      </Panel>

      <Panel title="Fill from a link (optional)">
        <LinkBox busy={linkBusy} onRead={(t) => fillFrom(t)} placeholder="Google Maps, the place’s website, Instagram, Booking.com or Airbnb link" />
        <p className="mt-2 text-xs text-ink-muted">Google Maps gives the pin, name and address. The place’s own website can give phone, email, hours and description. Booking.com and Airbnb links are kept as the booking link only. Only empty boxes are filled; check everything before saving.</p>
        {linkMsg?.at === 'top' && <LinkResult msg={linkMsg} />}
      </Panel>

      <Panel title="Basics">
        <div className="grid gap-4">
          <label className={label}>Name<input className={input} value={v.name ?? ''} onChange={(e) => set({ name: e.target.value })} placeholder={kind === 'STAY' ? 'e.g. Kilimanjaro View Lodge' : kind === 'FOOD' ? 'e.g. Mama Zuri Kitchen' : 'Name of the place'} /></label>
          <label className={label}>Short description<input className={input} value={v.summary ?? ''} onChange={(e) => set({ summary: e.target.value })} placeholder="One line shown on cards" /></label>
          <label className={label}>About<textarea className={input} rows={5} value={v.description ?? ''} onChange={(e) => set({ description: e.target.value })} placeholder="What makes it special, what guests can expect…" /></label>
        </div>
      </Panel>

      <Panel title="Photos">
        <PhotoUploader photos={photos} onChange={(next) => set({ photos: next, coverImage: next[0] ?? null, gallery: next.slice(1) })} />
      </Panel>

      <Panel title="Location">
        <div role="tablist" aria-label="How to give the location" className="mb-4 grid grid-cols-3 gap-1 rounded-2xl bg-[#f7f4ee] p-1 text-sm font-semibold">
          {([['link', '🔗 Map link'], ['coords', '📍 Coordinates'], ['manual', '✍️ Type it']] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={where === k} onClick={() => setWhere(k)} className={`min-h-10 rounded-xl px-2 ${where === k ? 'bg-white text-acacia-700 shadow-sm' : 'text-ink-muted'}`}>{l}</button>
          ))}
        </div>
        {where === 'link' && (
          <div className="mb-4">
            <LinkBox busy={linkBusy} onRead={(t) => fillFrom(t, { pinOnly: true })} placeholder="Paste a Google Maps link (short links from the phone work too)" />
            <p className="mt-2 text-xs text-ink-muted">In Google Maps tap the place → Share → Copy link, then paste it here. The pin, address, city and country are filled for you.</p>
          </div>
        )}
        {where === 'coords' && (
          <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className={label}>Latitude<input className={input} inputMode="decimal" value={v.latitude ?? ''} placeholder="-3.3869" onChange={(e) => set({ latitude: e.target.value === '' ? null : Number(e.target.value.replace(',', '.')) })} /></label>
            <label className={label}>Longitude<input className={input} inputMode="decimal" value={v.longitude ?? ''} placeholder="36.6830" onChange={(e) => set({ longitude: e.target.value === '' ? null : Number(e.target.value.replace(',', '.')) })} /></label>
            <div className="flex gap-2">
              <button type="button" className={btn.secondary} disabled={linkBusy} onClick={() => navigator.geolocation?.getCurrentPosition((p) => { set({ latitude: Number(p.coords.latitude.toFixed(6)), longitude: Number(p.coords.longitude.toFixed(6)) }); void fillFrom(`${p.coords.latitude},${p.coords.longitude}`, { pinOnly: true }); }, () => { msgAt.current = 'loc'; setLinkMsg({ ok: false, text: 'Your location could not be read. Allow location for this site, or type the numbers.' }); }, { enableHighAccuracy: true, timeout: 15000 })}>Use where I am</button>
              <button type="button" className={btn.secondary} disabled={linkBusy || v.latitude == null || v.longitude == null} onClick={() => fillFrom(`${v.latitude},${v.longitude}`, { pinOnly: true })}>{linkBusy ? 'Finding…' : 'Find address'}</button>
            </div>
            <p className="text-xs text-ink-muted sm:col-span-3">You can also paste both at once, like “-3.3869, 36.6830”, into the Map link tab.</p>
          </div>
        )}
        {where !== 'manual' && linkMsg?.at === 'loc' && <div className="mb-4"><LinkResult msg={linkMsg} /></div>}
        <div className="grid gap-4 sm:grid-cols-2">
          {F("countryId")}
          {F("cityId")}
          <label className={label}>Area / neighbourhood<input className={input} value={v.area ?? ''} onChange={(e) => set({ area: e.target.value })} placeholder="e.g. Njiro" /></label>
          <label className={label}>Street address<input className={input} value={v.address ?? ''} onChange={(e) => set({ address: e.target.value })} placeholder="Street, building, landmark" /></label>
          {where === 'manual' && <label className={`${label} sm:col-span-2`}>Directions or landmark<input className={input} value={d.directions ?? ''} onChange={(e) => setD({ directions: e.target.value })} placeholder="e.g. Opposite the Clock Tower, 2nd floor" /></label>}
        </div>
        {v.latitude != null && v.longitude != null && !Number.isNaN(v.latitude) && (
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-semibold text-safari-700">📍 Pin: {Number(v.latitude).toFixed(5)}, {Number(v.longitude).toFixed(5)}</span>
            <a className="font-semibold text-acacia-700 underline" href={`https://www.openstreetmap.org/?mlat=${v.latitude}&mlon=${v.longitude}#map=17/${v.latitude}/${v.longitude}`} target="_blank" rel="noreferrer">Check on the map ↗</a>
            <button type="button" className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-[#ddd] bg-white px-3 text-xs font-semibold text-[#0b0e16] hover:border-[#0b0e16]" onClick={() => set({ latitude: null, longitude: null })}>Remove pin</button>
          </p>
        )}
      </Panel>

      {kind === 'STAY' && (
        <>
          <Panel title="Property">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={label}>Star rating<Picker ariaLabel="Star rating" value={d.stars ? String(d.stars) : ''} emptyLabel="Not rated" placeholder="Not rated" options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${'★'.repeat(n)}  ${n} star${n > 1 ? 's' : ''}` }))} onChange={(stars) => setD({ stars })} /></label>
              <label className={label}>Price range<input className={input} value={v.priceRange ?? ''} onChange={(e) => set({ priceRange: e.target.value })} placeholder="e.g. From TZS 80,000 per night" /></label>
              <label className={label}>Total number of rooms<input className={input} inputMode="numeric" value={d.totalRooms ?? ''} onChange={(e) => setD({ totalRooms: e.target.value.replace(/\D/g, '') })} placeholder="e.g. 24" /></label>
              <label className={label}>Floors / buildings<input className={input} value={d.floors ?? ''} onChange={(e) => setD({ floors: e.target.value })} placeholder="e.g. 3 floors, 6 cottages" /></label>
            </div>
            <p className="mt-4 text-sm font-semibold text-ink-soft">Facilities</p>
            <Chips options={STAY_FACILITIES} value={v.facilities ?? []} onChange={(facilities) => set({ facilities })} />
          </Panel>
          <Panel title="Rooms">
            <RoomsEditor rooms={v.roomTypes ?? []} onChange={(roomTypes) => set({ roomTypes })} />
          </Panel>
          <Panel title="House rules">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={label}>Check-in from<input type="time" className={input} value={d.checkInFrom ?? ''} onChange={(e) => setD({ checkInFrom: e.target.value })} /></label>
              <label className={label}>Check-in until<input type="time" className={input} value={d.checkInUntil ?? ''} onChange={(e) => setD({ checkInUntil: e.target.value })} /></label>
              <label className={label}>Check-out from<input type="time" className={input} value={d.checkOutFrom ?? ''} onChange={(e) => setD({ checkOutFrom: e.target.value })} /></label>
              <label className={label}>Check-out until<input type="time" className={input} value={d.checkOutUntil ?? ''} onChange={(e) => setD({ checkOutUntil: e.target.value })} /></label>
              <Choice label="Children" value={d.children} options={['Welcome', 'Over 12 only', 'Adults only']} onChange={(children) => setD({ children })} />
              <Choice label="Pets" value={d.pets} options={['Allowed', 'On request', 'Not allowed']} onChange={(pets) => setD({ pets })} />
              <Choice label="Smoking" value={d.smoking} options={['Allowed', 'Outside only', 'Not allowed']} onChange={(smoking) => setD({ smoking })} />
              <Choice label="Parties / events" value={d.parties} options={['Allowed', 'On request', 'Not allowed']} onChange={(parties) => setD({ parties })} />
              <label className={`${label} sm:col-span-2`}>Cancellation policy<textarea className={input} rows={2} value={d.cancellation ?? ''} onChange={(e) => setD({ cancellation: e.target.value })} placeholder="e.g. Free cancellation up to 3 days before arrival" /></label>
            </div>
            <p className="mt-4 text-sm font-semibold text-ink-soft">Payment accepted</p>
            <Chips options={PLACE_PAYMENT_METHODS} value={d.payments ?? []} onChange={(payments) => setD({ payments })} />
            <p className="mt-4 text-sm font-semibold text-ink-soft">Languages spoken</p>
            <Chips options={LANGUAGES} value={d.languages ?? []} onChange={(languages) => setD({ languages })} />
          </Panel>
        </>
      )}

      {(kind === 'FOOD' || kind === 'NIGHTLIFE') && (
        <Panel title={kind === 'FOOD' ? 'Food & dining' : 'Bar & nightlife'}>
          {kind === 'FOOD' && <><p className="text-sm font-semibold text-ink-soft">Cuisine</p><Chips options={CUISINES} value={d.cuisines ?? []} onChange={(cuisines) => setD({ cuisines })} /><p className="mt-4 text-sm font-semibold text-ink-soft">Meals</p><Chips options={MEALS} value={d.meals ?? []} onChange={(meals) => setD({ meals })} /></>}
          <p className="mt-4 text-sm font-semibold text-ink-soft">Features</p>
          <Chips options={kind === 'FOOD' ? FOOD_FEATURES : NIGHTLIFE_FEATURES} value={v.facilities ?? []} onChange={(facilities) => set({ facilities })} />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className={label}>Price range<input className={input} value={v.priceRange ?? ''} onChange={(e) => set({ priceRange: e.target.value })} placeholder="e.g. TZS 15,000–40,000 per person" /></label>
            <label className={label}>Seats / capacity<input className={input} inputMode="numeric" value={d.capacity ?? ''} onChange={(e) => setD({ capacity: e.target.value })} /></label>
            {kind === 'NIGHTLIFE' && <label className={label}>Entry fee<input className={input} value={d.entryFee ?? ''} onChange={(e) => setD({ entryFee: e.target.value })} placeholder="Free, or TZS 10,000" /></label>}
            {kind === 'NIGHTLIFE' && <label className={label}>Age limit<input className={input} value={d.ageLimit ?? ''} onChange={(e) => setD({ ageLimit: e.target.value })} placeholder="18+" /></label>}
            {kind === 'NIGHTLIFE' && <label className={label}>Music<input className={input} value={d.music ?? ''} onChange={(e) => setD({ music: e.target.value })} placeholder="Afrobeats, Bongo Flava, Amapiano…" /></label>}
            <label className={label}>Dress code<input className={input} value={d.dressCode ?? ''} onChange={(e) => setD({ dressCode: e.target.value })} placeholder="Smart casual" /></label>
            <label className={`${label} sm:col-span-2`}>Menu<textarea className={input} rows={4} value={v.menu ?? ''} onChange={(e) => set({ menu: e.target.value })} placeholder="Dishes and prices, one per line" /></label>
            <label className={`${label} sm:col-span-2`}>Menu link or PDF<input className={input} value={v.menuUrl ?? ''} onChange={(e) => set({ menuUrl: e.target.value })} /></label>
          </div>
          <Hours value={v.openingHours ?? []} onChange={(openingHours) => set({ openingHours })} />
        </Panel>
      )}

      {kind === 'VENUE' && (
        <Panel title="Venue">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={label}>Seated capacity<input className={input} inputMode="numeric" value={d.capacitySeated ?? ''} onChange={(e) => setD({ capacitySeated: e.target.value })} /></label>
            <label className={label}>Standing capacity<input className={input} inputMode="numeric" value={d.capacityStanding ?? ''} onChange={(e) => setD({ capacityStanding: e.target.value })} /></label>
            <label className={`${label} sm:col-span-2`}>Pricing<input className={input} value={v.priceRange ?? ''} onChange={(e) => set({ priceRange: e.target.value })} placeholder="e.g. From TZS 1,500,000 per day" /></label>
          </div>
          <p className="mt-4 text-sm font-semibold text-ink-soft">Events hosted</p>
          <Chips options={VENUE_EVENTS} value={d.eventTypes ?? []} onChange={(eventTypes) => setD({ eventTypes })} />
          <p className="mt-4 text-sm font-semibold text-ink-soft">Facilities</p>
          <Chips options={VENUE_FEATURES} value={v.facilities ?? []} onChange={(facilities) => set({ facilities })} />
          <Hours value={v.openingHours ?? []} onChange={(openingHours) => set({ openingHours })} />
        </Panel>
      )}

      {(kind === 'ATTRACTION' || kind === 'OTHER') && (
        <Panel title="Visiting">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={label}>Entry fee<input className={input} value={d.entryFee ?? ''} onChange={(e) => setD({ entryFee: e.target.value })} placeholder="Free, or TZS 5,000 (residents)" /></label>
            <label className={label}>Typical visit<input className={input} value={d.duration ?? ''} onChange={(e) => setD({ duration: e.target.value })} placeholder="2–3 hours" /></label>
            <label className={label}>Best time to visit<input className={input} value={d.bestTime ?? ''} onChange={(e) => setD({ bestTime: e.target.value })} placeholder="Early morning, June–October" /></label>
            <label className={label}>What to bring<input className={input} value={d.whatToBring ?? ''} onChange={(e) => setD({ whatToBring: e.target.value })} placeholder="Water, sunscreen" /></label>
          </div>
          <p className="mt-4 text-sm font-semibold text-ink-soft">Features</p>
          <Chips options={ATTRACTION_FEATURES} value={v.facilities ?? []} onChange={(facilities) => set({ facilities })} />
          <Hours value={v.openingHours ?? []} onChange={(openingHours) => set({ openingHours })} />
        </Panel>
      )}

      <Panel title="Reservations & contact">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={`${label} sm:col-span-2`}>The place’s WhatsApp number (reservations go here)<input className={input} inputMode="tel" value={v.whatsapp ?? ''} onChange={(e) => set({ whatsapp: e.target.value })} placeholder="+255 7xx xxx xxx" /></label>
          <label className={`${label} sm:col-span-2`}>When a guest taps Reserve
            <Picker ariaLabel="When a guest taps Reserve" value={v.bookingMode ?? 'WHATSAPP'} onChange={(bookingMode) => set({ bookingMode })} options={[
              { value: 'WHATSAPP', label: 'Open the place’s own WhatsApp', icon: '💬' },
              { value: 'EXTERNAL', label: 'Open their booking website (Booking.com, Airbnb, own site)', icon: '🔗' },
              { value: 'ENQUIRY', label: 'Send a request through Enhakkore', icon: '📨' },
              { value: 'NONE', label: 'No reservations', icon: '⛔' },
            ]} />
          </label>
          {v.bookingMode === 'EXTERNAL' && <label className={`${label} sm:col-span-2`}>Their booking link<input className={input} value={v.bookingUrl ?? ''} onChange={(e) => set({ bookingUrl: e.target.value })} placeholder="https://www.booking.com/hotel/… or https://www.airbnb.com/rooms/…" /></label>}
          <label className={label}>Phone<input className={input} inputMode="tel" value={v.phone ?? ''} onChange={(e) => set({ phone: e.target.value })} /></label>
          <label className={label}>Email<input className={input} type="email" value={v.email ?? ''} onChange={(e) => set({ email: e.target.value })} /></label>
          <label className={`${label} sm:col-span-2`}>Website<input className={input} value={v.website ?? ''} onChange={(e) => set({ website: e.target.value })} placeholder="example.com" /></label>
        </div>
        {(v.bookingMode ?? 'WHATSAPP') === 'WHATSAPP' && (
          <div className="mt-4 rounded-xl bg-[#eaf5ef] p-3 text-sm">
            <p className="font-semibold text-[#1a6340]">Guests send this message to the place:</p>
            <p className="mt-1 text-[#1a6340]">“{reserveMessage(v.name || 'the place', kind)}”</p>
            {wa ? <a href={whatsappLink(wa, reserveMessage(v.name || 'the place', kind))} target="_blank" rel="noreferrer" className="mt-2 inline-block font-semibold text-[#1a6340] underline">Try it ↗</a> : <p className="mt-1 text-xs text-ink-muted">Add the place’s WhatsApp number above. Without it, guests are offered Enhakkore’s request form instead.</p>}
          </div>
        )}
      </Panel>

      <Panel title="Trust & visibility">
        <div className="grid gap-4 sm:grid-cols-2">
          {F("infoSource")}
          {F("lastVerifiedAt")}
          {F("imageCredit")}
          {F("sourceUrl")}
          {F("hiddenGem")}
          {F("sponsored")}
          {F("featured")}
          {F("offers")}
        </div>
      </Panel>

      <div className="kb-hide fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 px-3 py-3 backdrop-blur lg:left-64">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 text-sm">
            {msg ? <span className={msg.ok ? 'font-semibold text-safari-700' : 'font-semibold text-danger'}>{msg.text}</span> : dirty ? <span className="text-warning">Unsaved changes</span> : <span className="inline-flex items-center gap-2"><StatusPill status={String(status ?? 'DRAFT')} /><Link href="/admin/r/places" className="text-ink-muted">All places</Link></span>}
          </div>
          <div className="flex flex-wrap gap-2">
            {id && row?.slug && status === 'PUBLISHED' && <a href={`/experiences/places/${row.slug}`} target="_blank" rel="noreferrer" className={btn.secondary}>View ↗</a>}
            <button type="button" className={btn.secondary} disabled={busy} onClick={() => save()}>{busy ? 'Saving…' : id ? 'Save' : 'Save draft'}</button>
            {canPublish && status !== 'PUBLISHED' && <button type="button" className={btn.gold} disabled={busy} onClick={() => (id ? (dirty ? save({ status: 'PUBLISHED' }) : setStatus('PUBLISHED')) : save({ status: 'PUBLISHED' }))}>Save & publish</button>}
            {canPublish && status === 'PUBLISHED' && id && <button type="button" className={btn.secondary} disabled={busy} onClick={() => setStatus('DRAFT')}>Unpublish</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

function LinkBox({ busy, onRead, placeholder }: { busy: boolean; onRead: (text: string) => void; placeholder: string }) {
  const [text, setText] = useState('');
  return (
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); onRead(text); }}>
      <input className={`${input} min-w-0 flex-1`} value={text} onChange={(e) => setText(e.target.value)} onPaste={(e) => { const t = e.clipboardData.getData('text'); if (t) { e.preventDefault(); setText(t); onRead(t); } }} placeholder={placeholder} inputMode="url" aria-label={placeholder} />
      <button type="submit" className={btn.primary} disabled={busy || !text.trim()}>{busy ? 'Reading…' : 'Fill'}</button>
    </form>
  );
}

function LinkResult({ msg }: { msg: { ok: boolean; text: string; notes?: string[] } }) {
  return (
    <div className={`mt-3 rounded-xl p-3 text-sm ${msg.ok ? 'bg-[#eaf5ef] text-[#1a6340]' : 'bg-[#fdf0ee] text-danger'}`} role="status">
      <p className="font-semibold">{msg.ok ? '✓ ' : ''}{msg.text}</p>
      {msg.notes?.map((n) => <p key={n} className="mt-1 text-xs opacity-80">{n}</p>)}
    </div>
  );
}

function Chips({ options, value, onChange }: { options: string[]; value: string[]; onChange: (next: string[]) => void }) {
  const [other, setOther] = useState('');
  const all = [...options, ...value.filter((x) => !options.includes(x))];
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {all.map((o) => {
        const on = value.includes(o);
        return <button key={o} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])} className={`inline-flex min-h-9 items-center rounded-full border px-3 text-[0.8125rem] font-semibold ${on ? 'border-acacia-600 bg-acacia-50 text-acacia-700' : 'border-line text-ink-soft'}`}>{on ? '✓ ' : ''}{o}</button>;
      })}
      <input value={other} onChange={(e) => setOther(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && other.trim()) { e.preventDefault(); onChange([...value, other.trim()]); setOther(''); } }} placeholder="+ Add other" aria-label="Add another" className="min-h-9 w-32 rounded-full border border-dashed border-line px-3 text-[0.8125rem]" />
    </div>
  );
}

function Choice({ label: l, value, options, onChange }: { label: string; value?: string; options: string[]; onChange: (v: string) => void }) {
  return <label className={label}>{l}<Picker ariaLabel={l} value={value ?? ''} emptyLabel="Not set" placeholder="Not set" options={options.map((o) => ({ value: o, label: o }))} onChange={onChange} /></label>;
}

function Hours({ value, onChange }: { value: { days: string; hours: string }[]; onChange: (v: { days: string; hours: string }[]) => void }) {
  return (
    <div className="mt-4">
      <p className="text-sm font-semibold text-ink-soft">Opening hours</p>
      <div className="mt-2 grid gap-2">
        {value.map((h, i) => (
          <div key={i} className="flex gap-2">
            <input className={`${input} flex-1`} value={h.days} placeholder="Mon–Fri" onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, days: e.target.value } : x)))} />
            <input className={`${input} flex-1`} value={h.hours} placeholder="08:00–22:00" onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, hours: e.target.value } : x)))} />
            <button type="button" aria-label="Remove" className={btn.secondary} onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button>
          </div>
        ))}
        <button type="button" className={`${btn.secondary} w-fit`} onClick={() => onChange([...value, { days: '', hours: '' }])}>+ Add hours</button>
      </div>
    </div>
  );
}

function RoomsEditor({ rooms, onChange }: { rooms: Room[]; onChange: (r: Room[]) => void }) {
  const upd = (i: number, patch: Partial<Room>) => onChange(rooms.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(/[^\d.]/g, '')) || null);
  return (
    <div className="space-y-4">
      {rooms.length === 0 && <p className="text-sm text-ink-muted">Add each kind of room the property has — single, double, twin, family, suites…</p>}
      {rooms.map((r, i) => (
        <div key={i} className="rounded-2xl border border-line p-4">
          <div className="flex items-start justify-between gap-2">
            <p className="font-bold text-acacia-700">{r.name || ROOM_KINDS.find((k) => k.value === r.kind)?.label || `Room ${i + 1}`}</p>
            <button type="button" className="text-sm font-semibold text-danger" onClick={() => onChange(rooms.filter((_, j) => j !== i))}>Remove</button>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className={label}>Room type<Picker ariaLabel="Room type" value={r.kind ?? ''} placeholder="Choose" options={ROOM_KINDS.map((k) => ({ value: k.value, label: k.label }))} onChange={(kind) => upd(i, { kind, name: r.name || ROOM_KINDS.find((k) => k.value === kind)?.label })} /></label>
            <label className={label}>Room name<input className={input} value={r.name ?? ''} onChange={(e) => upd(i, { name: e.target.value })} placeholder="Deluxe Double with Garden View" /></label>
            <label className={label}>Beds<input className={input} value={r.beds ?? ''} onChange={(e) => upd(i, { beds: e.target.value })} placeholder="1 large double bed" /></label>
            <label className={label}>Guests<input className={input} inputMode="numeric" value={r.guests ?? ''} onChange={(e) => upd(i, { guests: num(e.target.value) })} /></label>
            <label className={label}>Price<input className={input} inputMode="decimal" value={r.price ?? ''} onChange={(e) => upd(i, { price: num(e.target.value) })} /></label>
            <label className={label}>Currency<Picker ariaLabel="Currency" value={r.currency ?? 'TZS'} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(currency) => upd(i, { currency })} /></label>
            <label className={label}>Price is<input className={input} value={r.priceNote ?? ''} onChange={(e) => upd(i, { priceNote: e.target.value })} placeholder="per night, breakfast included" /></label>
            <label className={label}>Size (m²)<input className={input} inputMode="numeric" value={r.sizeM2 ?? ''} onChange={(e) => upd(i, { sizeM2: num(e.target.value) })} /></label>
            <label className={label}>Number of these rooms<input className={input} inputMode="numeric" value={r.count ?? ''} onChange={(e) => upd(i, { count: num(e.target.value) })} /></label>
          </div>
          <p className="mt-3 text-sm font-semibold text-ink-soft">In the room</p>
          <Chips options={ROOM_AMENITIES} value={r.amenities ?? []} onChange={(amenities) => upd(i, { amenities })} />
          <p className="mt-3 text-sm font-semibold text-ink-soft">Room photos</p>
          <PhotoUploader photos={r.photos ?? []} onChange={(photos) => upd(i, { photos })} compact />
        </div>
      ))}
      <button type="button" className={btn.primary} onClick={() => onChange([...rooms, { currency: 'TZS', amenities: [], photos: [] }])}>+ Add a room type</button>
    </div>
  );
}

interface Pending { key: string; name: string; progress: number; error?: string; preview: string }

/** Only the photos of this listing: drop or pick files (any image format, HEIC included); they are sized automatically. */
export function PhotoUploader({ photos, onChange, compact = false }: { photos: string[]; onChange: (p: string[]) => void; compact?: boolean }) {
  const [pending, setPending] = useState<Pending[]>([]);
  const [over, setOver] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const latest = useRef(photos);
  latest.current = photos;
  const add = async (files: FileList | File[]) => {
    for (const file of Array.from(files)) {
      const key = `${file.name}-${Math.random()}`;
      const preview = /heic|heif/i.test(file.type || file.name) ? '' : URL.createObjectURL(file);
      setPending((p) => [...p, { key, name: file.name, progress: 0, preview }]);
      try {
        const up = await uploadFile('MEDIA_IMAGE', file, (f) => setPending((p) => p.map((x) => (x.key === key ? { ...x, progress: f } : x))));
        if (up.url) onChange([...latest.current, up.url]);
        setPending((p) => p.filter((x) => x.key !== key));
      } catch (e) {
        setPending((p) => p.map((x) => (x.key === key ? { ...x, error: e instanceof ApiError ? e.message : 'Upload failed' } : x)));
      }
    }
  };
  const move = (i: number, to: number) => { const next = [...photos]; const [x] = next.splice(i, 1); next.splice(to, 0, x!); onChange(next); };
  return (
    <div>
      <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void add(e.dataTransfer.files); }} className={`grid gap-2 ${compact ? 'grid-cols-3 sm:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3'}`}>
        {photos.map((url, i) => (
          <figure key={url} className="group relative aspect-[4/3] overflow-hidden rounded-xl bg-[#f4efe6]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
            {i === 0 && !compact && <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[0.7rem] font-bold">Cover</span>}
            <div className="absolute inset-x-1 bottom-1 flex justify-between gap-1">
              <span className="flex gap-1">
                {i > 0 && <button type="button" aria-label="Move earlier" onClick={() => move(i, i - 1)} className="h-8 w-8 rounded-full bg-white/90 text-sm font-bold">‹</button>}
                {i < photos.length - 1 && <button type="button" aria-label="Move later" onClick={() => move(i, i + 1)} className="h-8 w-8 rounded-full bg-white/90 text-sm font-bold">›</button>}
                {i > 0 && !compact && <button type="button" onClick={() => move(i, 0)} className="h-8 rounded-full bg-white/90 px-2 text-[0.7rem] font-bold">Cover</button>}
              </span>
              <button type="button" aria-label="Remove photo" onClick={() => onChange(photos.filter((p) => p !== url))} className="h-8 w-8 rounded-full bg-white/90 text-sm font-bold text-danger">✕</button>
            </div>
          </figure>
        ))}
        {pending.map((p) => (
          <div key={p.key} className="relative aspect-[4/3] overflow-hidden rounded-xl bg-[#f4efe6]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {p.preview && <img src={p.preview} alt="" className="h-full w-full object-cover opacity-60" />}
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-2 text-center text-xs font-semibold">
              {p.error ? <><span className="text-danger">{p.error}</span><button type="button" className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-[#ddd] bg-white px-3 text-xs font-semibold text-[#0b0e16] hover:border-[#0b0e16]" onClick={() => setPending((x) => x.filter((y) => y.key !== p.key))}>Dismiss</button></> : <><span>Uploading…</span><span className="h-1.5 w-3/4 overflow-hidden rounded-full bg-white"><span className="block h-full bg-acacia-600 transition-all" style={{ width: `${Math.round(p.progress * 100)}%` }} /></span></>}
            </div>
          </div>
        ))}
        <button type="button" onClick={() => ref.current?.click()} className={`flex aspect-[4/3] flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed text-sm font-semibold ${over ? 'border-acacia-600 bg-acacia-50' : 'border-line text-ink-soft'}`}>
          <span className="text-2xl" aria-hidden>＋</span>{photos.length ? 'Add photos' : 'Add photos or drop them here'}
        </button>
      </div>
      <input ref={ref} type="file" accept="image/*,.heic,.heif,.bmp,.ico,.tif,.tiff,.svg,.avif,.jxl" multiple hidden onChange={(e) => { if (e.target.files) void add(e.target.files); e.target.value = ''; }} />
      {!compact && <p className="mt-2 text-xs text-ink-muted">Any photo format works — JPG, PNG, WebP, iPhone HEIC, AVIF, GIF, TIFF, BMP, ICO and SVG. Photos are resized and sharpened automatically. The first photo is the cover.</p>}
    </div>
  );
}
