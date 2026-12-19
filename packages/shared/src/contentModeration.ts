/**
 * Content Moderation Control Centre — the fixed vocabulary shared by the API
 * and the admin dashboard.
 *
 * The categories are fixed in code so filters, reports and history stay
 * consistent; administrators switch each one on or off in the dashboard and
 * manage the words inside them, but do not invent new categories. The words
 * themselves are never listed here: they live in the database and are managed
 * from the dashboard.
 */

export const MODERATION_CATEGORIES = [
  { key: 'PROFANITY', label: 'Profanity and vulgar language' },
  { key: 'INSULTS', label: 'Insults and personal attacks' },
  { key: 'HATE', label: 'Hate speech and discriminatory language' },
  { key: 'THREATS', label: 'Threats and intimidation' },
  { key: 'SEXUAL_HARASSMENT', label: 'Sexual harassment' },
  { key: 'OTHER', label: 'Other abusive or offensive language' },
] as const;
export type ModerationCategory = (typeof MODERATION_CATEGORIES)[number]['key'];

export const MODERATION_LANGUAGES = [
  { key: 'EN', label: 'English' },
  { key: 'SW', label: 'Swahili' },
  { key: 'BOTH', label: 'Both' },
] as const;
export type ModerationLanguage = (typeof MODERATION_LANGUAGES)[number]['key'];

export const MODERATION_MATCH_TYPES = [
  {
    key: 'WORD',
    label: 'Whole word',
    description: 'Matches the word on its own. "idiot" matches "you idiot" but not "idiotically". The safest choice.',
  },
  {
    key: 'PHRASE',
    label: 'Phrase',
    description: 'Matches several words in a row, each as a whole word.',
  },
  {
    key: 'CONTAINS',
    label: 'Contains',
    description: 'Matches inside longer words too. Use rarely: it can flag innocent words that happen to contain the letters.',
  },
] as const;
export type ModerationMatchType = (typeof MODERATION_MATCH_TYPES)[number]['key'];

export const DEFAULT_MODERATION_MATCH_TYPE: ModerationMatchType = 'WORD';

export function isModerationCategory(value: unknown): value is ModerationCategory {
  return MODERATION_CATEGORIES.some((category) => category.key === value);
}
