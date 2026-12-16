'use client';

import { useEffect, useMemo, useState } from 'react';
import { COUNTRIES } from '@enhakkore/shared';
import { Field } from '@/components/ui/form';
import { SearchSelect, searchWorldCities, type SearchOption } from '@/components/ui/SearchSelect';
import { api } from '@/lib/api';

/** What a country calls its first-level divisions. */
const DIVISION: Record<string, string> = {
  NG: 'State', US: 'State', IN: 'State', AU: 'State', BR: 'State', MX: 'State', MY: 'State', DE: 'State', AT: 'State', SS: 'State', SD: 'State', VE: 'State',
  CA: 'Province', ZA: 'Province', ZM: 'Province', KE: 'County', RW: 'Province', BI: 'Province', CD: 'Province', AO: 'Province', MZ: 'Province', PK: 'Province', CN: 'Province', PH: 'Province', AR: 'Province', ES: 'Province', IT: 'Region', NL: 'Province', BE: 'Province', TR: 'Province', IR: 'Province', SA: 'Region', ZW: 'Province', CM: 'Region', GH: 'Region', TZ: 'Region', UG: 'District', MW: 'District',
  GB: 'Area', IE: 'County', AE: 'Emirate', JP: 'Prefecture', FR: 'Region', EG: 'Governorate', ET: 'Region', SO: 'Region',
};
type RegionData = { code: string; regions: string[] }[];
let regionData: Promise<RegionData> | null = null;
/**
 * States / provinces / regions of every country (country-region-data, MIT).
 * Bundled with the site, so the list appears even while the API is waking up.
 * Its entries are [country name, code, [[region, region code], …]].
 */
function loadRegions() {
  // The package's own type file is not a module; the shape is described above.
  // @ts-expect-error -- untyped ES build
  regionData ??= import('country-region-data/dist/data.js').then((m: { allCountries: unknown }) =>
    (m.allCountries as unknown as [string, string, [string, string][]][]).map(([, code, regions]) => ({ code, regions: regions.map((r) => r[0]) })),
  );
  return regionData;
}

/** One country's states/regions and biggest cities, ready as picker options. */
export function usePlaceOptions(code: string) {
  const [options, setOptions] = useState<SearchOption[]>([]);
  useEffect(() => {
    if (!code) return setOptions([]);
    let live = true;
    const division = DIVISION[code] ?? 'Region';
    void loadRegions()
      .then((all) => {
        const regions = all.find((c) => c.code === code)?.regions ?? [];
        if (live) setOptions((current) => [...current.filter((o) => !o.value.startsWith('region:')), ...regions.map((r) => ({ value: `region:${r}`, label: r, hint: division }))]);
      })
      .catch(() => undefined);
    // The biggest towns, so the list is useful before typing anything.
    void api
      .get<{ items: { geonameId: number; name: string; population: number }[] }>(`/public/geo/cities?country=${code}&q=`)
      .then((d) => {
        if (!live) return;
        const cities = d.items.map((c) => ({ value: `geo:${c.geonameId}`, label: c.name, hint: c.population >= 1000 ? `${Math.round(c.population / 1000).toLocaleString()}k people` : 'City' }));
        setOptions((current) => [...cities, ...current.filter((o) => o.value.startsWith('region:') && !cities.some((c) => c.label === o.label))]);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [code]);
  return options;
}

/**
 * Country first, then a city, state or region in that country — for sign-up,
 * the profile and gaming forms. Every country is listed with its own states or
 * regions and its biggest cities; any town can be searched, and if it is not
 * listed what was typed is accepted. Values are names ("Nigeria", "Lagos").
 */
export function CountryCity({
  country,
  city,
  onChange,
  errors = {},
  required = false,
  tone = 'light',
}: {
  country: string;
  city: string;
  onChange: (next: { country: string; city: string }) => void;
  errors?: { country?: string; city?: string };
  required?: boolean;
  tone?: 'light' | 'dark';
}) {
  const countries = useMemo(() => COUNTRIES.map((item) => ({ value: item.name, label: item.name })), []);
  const code = COUNTRIES.find((item) => item.name === country)?.code ?? '';
  const places = usePlaceOptions(code);
  const division = (DIVISION[code] ?? 'region').toLowerCase();
  const options = city && !places.some((o) => o.label === city) ? [{ value: `name:${city}`, label: city }, ...places] : places;
  const current = options.find((o) => o.label === city)?.value ?? '';
  return (
    <div className={`grid gap-4 sm:grid-cols-2 ${tone === 'dark' ? 'cc-dark' : ''}`}>
      <Field label="Country" required={required} error={errors.country}>
        {() => <SearchSelect ariaLabel="Country" placeholder="Type a country…" value={country} options={countries} limit={250} onChange={(next) => onChange({ country: next, city: '' })} />}
      </Field>
      <Field label={`City or ${division}`} required={required} error={errors.city} hint={code ? 'Pick from the list, search any town, or type your own.' : 'Choose the country first.'}>
        {() => code ? (
          <SearchSelect
            key={code}
            ariaLabel="City"
            placeholder={`Your city or ${division}…`}
            value={current}
            options={options}
            limit={120}
            allowCustom
            remote={(q) => searchWorldCities((path) => api.get(path), code, q)}
            onChange={(_value, option) => onChange({ country, city: option?.label ?? '' })}
          />
        ) : (
          <input disabled className="h-12 w-full rounded-xl border border-line bg-ds-surface-sunken px-3 text-sm text-ink-faint" placeholder="Choose the country first" aria-label="City" />
        )}
      </Field>
    </div>
  );
}
