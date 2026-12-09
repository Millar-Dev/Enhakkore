import { LEGAL_PAGES } from '@enhakkore/shared';

/** A readable name for a signed-in device from its user agent, as the website shows it. */
export function deviceKind(agent: string | null): 'app' | 'iphone' | 'android' | 'windows' | 'mac' | 'browser' | 'unknown' {
  if (!agent) return 'unknown';
  if (/enhakkore-app/i.test(agent)) return 'app';
  if (/iphone|ipad/i.test(agent)) return 'iphone';
  if (/android/i.test(agent)) return 'android';
  if (/windows/i.test(agent)) return 'windows';
  if (/mac/i.test(agent)) return 'mac';
  return 'browser';
}

/** The Policy Centre, grouped as on the website (Platform, Experiences, Travel…). */
export function legalGroups(): { group: string; pages: { key: string; title: string }[] }[] {
  const out: { group: string; pages: { key: string; title: string }[] }[] = [];
  for (const page of LEGAL_PAGES) {
    const g = out.find((x) => x.group === page.group) ?? out[out.push({ group: page.group, pages: [] }) - 1]!;
    g.pages.push({ key: page.key, title: page.title });
  }
  return out;
}

export const legalPage = (key: string) => LEGAL_PAGES.find((p) => p.key === key) ?? null;
