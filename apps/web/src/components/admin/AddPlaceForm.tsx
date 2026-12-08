'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { COUNTRIES } from '@enhakkore/shared';
import { Panel, btn } from '@/components/admin/AdminShell';
import { SearchSelect } from '@/components/ui/SearchSelect';
import { CropUpload } from '@/components/uploads/CropUpload';
import { ApiError, api } from '@/lib/api';

const PinPicker = dynamic(() => import('@/components/maps/PinPicker').then((m) => m.PinPicker), { ssr: false, loading: () => <div className="h-[260px] animate-pulse rounded-xl bg-sand" /> });

interface Suggestion {
  kind: string; name: string | null; description: string | null; phone: string | null; email: string | null; website: string | null; address: string | null;
  latitude: number | null; longitude: number | null; openingHours: { days: string; hours: string }[]; menuUrl: string | null;
  socials: { label: string; url: string }[]; images: string[]; notes: string[]; city: string | null; area: string | null; countryCode: string | null;
}
const SOCIALS = ['Instagram', 'TikTok', 'Facebook', 'X', 'YouTube', 'WhatsApp'] as const;

const blank = {
  name: '', categoryId: '', country: 'TZ', city: 'Dar es Salaam', area: '', address: '', latitude: null as number | null, longitude: null as number | null,
  summary: '', description: '', phone: '', whatsapp: '', email: '', website: '', menuUrl: '', menu: '', priceRange: '', facilities: '', hours: '',
  socials: {} as Record<string, string>, coverImage: null as string | null, websiteImages: [] as string[], chosenImages: [] as string[], imageCredit: '',
  photoPermission: false, detailsConfirmed: false,
};

/**
 * Add a place to Explore: paste a link (Google Maps, the business's website or
 * social page) to fill in what can be read, check and complete everything,
 * set the exact pin on the map, then save as a draft or publish.
 */
export function AddPlaceForm() {
  const [link, setLink] = useState('');
  const [reading, setReading] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [f, setF] = useState(blank);
  const [categories, setCategories] = useState<{ id: string; name: string; section?: string | null }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ slug: string; status: string } | null>(null);
  const set = <K extends keyof typeof blank>(key: K, value: (typeof blank)[K]) => setF((cur) => ({ ...cur, [key]: value }));

  useEffect(() => {
    api.get<{ categories: { id: string; name: string; kind: string; section?: string | null }[] }>('/public/catalogue').then((d) => setCategories(d.categories.filter((c) => c.kind === 'PLACE'))).catch(() => undefined);
  }, []);

  async function read() {
    setReading(true);
    setMessage(null);
    try {
      const s = await api.post<Suggestion>('/cc/places-import/read-link', { url: link });
      setNotes(s.notes);
      setF((cur) => {
        const socials = { ...cur.socials };
        for (const item of s.socials) socials[item.label] = item.url;
        return {
          ...cur,
          name: s.name ?? cur.name,
          description: s.description ?? cur.description,
          phone: s.phone ?? cur.phone,
          email: s.email ?? cur.email,
          website: s.website ?? cur.website,
          address: s.address ?? cur.address,
          area: s.area ?? cur.area,
          city: s.city ?? cur.city,
          country: s.countryCode ?? cur.country,
          latitude: s.latitude ?? cur.latitude,
          longitude: s.longitude ?? cur.longitude,
          menuUrl: s.menuUrl ?? cur.menuUrl,
          hours: s.openingHours.length ? s.openingHours.map((h) => `${h.days}: ${h.hours}`).join('\n') : cur.hours,
          socials,
          websiteImages: [...new Set([...cur.websiteImages, ...s.images])],
        };
      });
      setLink('');
    } catch (caught) {
      setMessage(caught instanceof ApiError ? caught.message : 'That link could not be read.');
    } finally {
      setReading(false);
    }
  }

  async function save(publish: boolean) {
    setErrors({});
    setMessage(null);
    const fromWebsite = f.chosenImages.length > 0;
    try {
      const result = await api.post<{ slug: string; status: string }>('/cc/places-import/manual', {
        name: f.name, categoryId: f.categoryId, country: f.country, city: f.city, area: f.area, address: f.address, latitude: f.latitude, longitude: f.longitude,
        summary: f.summary, description: f.description, phone: f.phone, whatsapp: f.whatsapp, email: f.email, website: f.website, menuUrl: f.menuUrl, menu: f.menu, priceRange: f.priceRange,
        facilities: f.facilities.split(',').map((x) => x.trim()).filter(Boolean),
        openingHours: f.hours.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => { const [days, ...rest] = line.split(':'); return rest.length ? { days: days!.trim(), hours: rest.join(':').trim() } : { days: 'Hours', hours: line }; }),
        socials: Object.entries(f.socials).filter(([, url]) => /^https?:\/\//.test(url.trim())).map(([label, url]) => ({ label, url: url.trim() })),
        coverImage: f.coverImage ?? f.chosenImages[0] ?? '',
        gallery: f.coverImage ? f.chosenImages : f.chosenImages.slice(1),
        imageCredit: f.imageCredit, photoFromWebsite: fromWebsite, photoPermission: f.photoPermission, detailsConfirmed: f.detailsConfirmed, publish,
      });
      setSaved(result);
      setF(blank);
      setNotes([]);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setErrors(caught.fields ?? {});
        setMessage(Object.values(caught.fields ?? {})[0] ?? caught.message);
      } else setMessage('Could not save.');
    }
  }

  const field = (label: string, key: keyof typeof blank, props: Record<string, unknown> = {}) => (
    <label className="grid gap-1 text-sm font-semibold">
      {label}
      <input value={String(f[key] ?? '')} onChange={(e) => set(key, e.target.value as never)} className="field" {...props} />
      {errors[key as string] && <span className="text-xs text-danger">{errors[key as string]}</span>}
    </label>
  );

  return (
    <div className="grid gap-4">
      {saved && <p role="status" className="rounded-xl bg-[#e7f6ec] p-3 text-sm">Saved as {saved.status === 'PUBLISHED' ? 'published' : 'a draft'}. <Link href={`/experiences/places/${saved.slug}`} target="_blank" className="font-semibold underline">Open it</Link> · <button type="button" className="underline" onClick={() => setSaved(null)}>Add another</button></p>}
      <Panel>
        <p className="font-bold">1. Paste a link (optional)</p>
        <p className="mt-1 text-xs text-ink-muted">A Google Maps link gives the exact pin. The business’s own website gives its details, social links and suggested photos. Instagram and TikTok links are saved for visitors. Booking.com, Airbnb and review sites are not read.</p>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.google.com/maps/place/…  or  https://their-website.com" className="field" inputMode="url" />
          <button type="button" disabled={reading || link.trim().length < 8} onClick={read} className={`${btn.primary} h-12 shrink-0`}>{reading ? 'Reading…' : 'Read link'}</button>
        </div>
        {notes.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-ink-muted">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      </Panel>

      <Panel>
        <p className="font-bold">2. Check the details</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {field('Name *', 'name', { maxLength: 160 })}
          <div className="grid gap-1 text-sm font-semibold">
            Category *
            <div className="flex flex-wrap gap-2">
              {categories.map((c) => <button key={c.id} type="button" onClick={() => set('categoryId', c.id)} className={`min-h-10 rounded-full px-3 text-sm ${f.categoryId === c.id ? 'bg-[#06152a] text-white' : 'border border-line bg-white'}`}>{c.name}</button>)}
            </div>
            {errors.categoryId && <span className="text-xs text-danger">{errors.categoryId}</span>}
          </div>
          <div className="grid gap-1 text-sm font-semibold">Country *<SearchSelect ariaLabel="Country" placeholder="Type a country…" value={f.country} options={COUNTRIES.map((c) => ({ value: c.code, label: c.name }))} onChange={(v) => set('country', v)} /></div>
          {field('City or town *', 'city')}
          {field('Area / neighbourhood', 'area')}
          {field('Street address', 'address')}
          {field('One-line summary', 'summary', { maxLength: 300 })}
          {field('Price range', 'priceRange', { placeholder: 'e.g. $$ or TZS 20,000–40,000' })}
        </div>
        <label className="mt-3 grid gap-1 text-sm font-semibold">Description<textarea value={f.description} onChange={(e) => set('description', e.target.value)} rows={3} className="field" /></label>
        <label className="mt-3 grid gap-1 text-sm font-semibold">Services and facilities (comma separated)<input value={f.facilities} onChange={(e) => set('facilities', e.target.value)} className="field" placeholder="Wi-Fi, Pool, Live music, Parking, Outdoor seating" /></label>
        <label className="mt-3 grid gap-1 text-sm font-semibold">Opening hours (one line each)<textarea value={f.hours} onChange={(e) => set('hours', e.target.value)} rows={2} className="field" placeholder={'Mon–Fri: 08:00–22:00\nSat–Sun: 09:00–23:00'} /></label>
      </Panel>

      <Panel>
        <p className="font-bold">3. Exact location</p>
        <p className="mt-1 text-xs text-ink-muted">Tap the map or drag the gold pin. Visitors see it on the Enhakkore globe and can get directions there.</p>
        <div className="mt-2"><PinPicker latitude={f.latitude} longitude={f.longitude} onChange={(lat, lng) => setF((cur) => ({ ...cur, latitude: lat, longitude: lng }))} /></div>
        <p className="mt-1 text-xs text-ink-muted">{f.latitude != null ? `Pin: ${f.latitude}, ${f.longitude}` : 'No pin yet.'}</p>
      </Panel>

      <Panel>
        <p className="font-bold">4. Contact, menu and social links</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {field('Phone', 'phone', { type: 'tel' })}
          {field('WhatsApp', 'whatsapp', { type: 'tel' })}
          {field('Email', 'email', { type: 'email' })}
          {field('Website', 'website', { inputMode: 'url' })}
          {field('Menu link', 'menuUrl', { inputMode: 'url' })}
          {SOCIALS.map((label) => (
            <label key={label} className="grid gap-1 text-sm font-semibold">{label}<input value={f.socials[label] ?? ''} onChange={(e) => setF((cur) => ({ ...cur, socials: { ...cur.socials, [label]: e.target.value } }))} className="field" inputMode="url" placeholder={`https://…`} /></label>
          ))}
        </div>
        <label className="mt-3 grid gap-1 text-sm font-semibold">Menu (only one the business gave you)<textarea value={f.menu} onChange={(e) => set('menu', e.target.value)} rows={3} className="field" /></label>
      </Panel>

      <Panel>
        <p className="font-bold">5. Photos</p>
        <div className="mt-2"><CropUpload label="Upload your own cover photo" kind="AVATAR" aspect={16 / 9} outputWidth={1600} value={f.coverImage} onChange={(url) => set('coverImage', url)} /></div>
        {f.websiteImages.length > 0 && (
          <>
            <p className="mt-3 text-sm font-semibold">Photos from the business’s website (tap to use)</p>
            <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
              {f.websiteImages.map((src) => {
                const chosen = f.chosenImages.includes(src);
                return (
                  <button key={src} type="button" onClick={() => set('chosenImages', chosen ? f.chosenImages.filter((x) => x !== src) : [...f.chosenImages, src])} className={`relative overflow-hidden rounded-xl ring-2 ${chosen ? 'ring-[#d4a64a]' : 'ring-transparent'}`} aria-pressed={chosen}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt="" className="aspect-square w-full object-cover" loading="lazy" />
                    {chosen && <span className="absolute right-1 top-1 rounded-full bg-[#d4a64a] px-1.5 text-xs font-bold text-[#06152a]">✓</span>}
                  </button>
                );
              })}
            </div>
            {f.chosenImages.length > 0 && (
              <label className="mt-2 flex items-start gap-2 text-sm"><input type="checkbox" checked={f.photoPermission} onChange={(e) => set('photoPermission', e.target.checked)} className="mt-0.5 h-5 w-5" /> The business allowed Enhakkore to use these photos.{errors.photoPermission && <span className="text-xs text-danger"> {errors.photoPermission}</span>}</label>
            )}
          </>
        )}
        {field('Photo credit (if needed)', 'imageCredit', { placeholder: 'Photo: Slipway Hotel' })}
      </Panel>

      <Panel>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={f.detailsConfirmed} onChange={(e) => set('detailsConfirmed', e.target.checked)} className="mt-0.5 h-5 w-5" /> I confirmed these details with the business (it will show as “Verified by Enhakkore”).</label>
        {errors.detailsConfirmed && <p className="mt-1 text-xs text-danger">{errors.detailsConfirmed}</p>}
        {message && <p role="alert" className="mt-3 rounded-xl bg-danger-soft p-3 text-sm text-danger">{message}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => save(false)} className={`${btn.secondary} h-12`}>Save as draft</button>
          <button type="button" onClick={() => save(true)} disabled={!f.detailsConfirmed} className={`${btn.gold} h-12`}>Publish to Explore</button>
        </div>
      </Panel>
    </div>
  );
}
