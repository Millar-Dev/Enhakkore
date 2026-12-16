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

/** "Enhakkore 0.1.0 · build 58 (dd0a9bb)": the version, and the preview build when there is one, so a tester can say which build they have. */
export function versionLabel(tr: (key: string, values: Record<string, string>) => string, version: string, build: string | null): string {
  return build ? tr('settings.versionBuild', { version, build }) : tr('settings.version', { version });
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

/** The website's password rules, checked first so the screen can say what to fix: at least 8 characters, typed twice. */
export function passwordProblem(current: string, next: string, again: string): 'current' | 'short' | 'same' | 'mismatch' | null {
  if (!current) return 'current';
  if (next.length < 8) return 'short';
  if (next === current) return 'same';
  if (next !== again) return 'mismatch';
  return null;
}

/** A gentle strength hint (0–3): length, mixed case, digits and symbols. Never blocks; the server's rule is 8+. */
export function passwordStrength(value: string): 0 | 1 | 2 | 3 {
  if (value.length < 8) return 0;
  let score = 1;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1;
  if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score += 1;
  else if (value.length >= 12) score += 1;
  return Math.min(3, score) as 0 | 1 | 2 | 3;
}
