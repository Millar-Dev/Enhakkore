import { EXPERIENCE_CATEGORIES } from '@enhakkore/shared';

/** Sections a member can ask a new community for: every experience category, plus Gaming. */
export const SUGGEST_SECTIONS: readonly { key: string; label: string }[] = [...EXPERIENCE_CATEGORIES.map((c) => ({ key: c.key as string, label: c.label as string })), { key: 'GAMING', label: 'Gaming' }];

export interface SuggestForm {
  section: string;
  interest: string;
  name: string;
  countryCode: string;
  reason: string;
  details: string;
}

/** Starting values, as the website's form sets them: gaming and "world" requests start worldwide. */
export function initialSuggest(section?: string, scope?: string, interest?: string): SuggestForm {
  const known = !!section && SUGGEST_SECTIONS.some((s) => s.key === section);
  const sec = known ? section! : 'SPORTS';
  return { section: sec, interest: interest ?? '', name: '', countryCode: scope === 'world' || sec === 'GAMING' ? 'WORLD' : 'TZ', reason: '', details: '' };
}

/** Which fields still fall short of the server's limits (same as the website form). */
export function suggestProblems(f: SuggestForm): (keyof SuggestForm)[] {
  const out: (keyof SuggestForm)[] = [];
  if (f.interest.trim().length < 2) out.push('interest');
  if (f.name.trim().length < 3) out.push('name');
  if (f.reason.trim().length < 10) out.push('reason');
  return out;
}

/** The request body sent to POST /community/xp/suggestions. */
export function suggestBody(f: SuggestForm) {
  return { section: f.section, interest: f.interest.trim(), name: f.name.trim(), countryCode: f.countryCode, reason: f.reason.trim(), details: f.details.trim() || undefined };
}
