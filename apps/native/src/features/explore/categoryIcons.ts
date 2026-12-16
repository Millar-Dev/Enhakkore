import type { ExploreTab } from '@enhakkore/api-client';
import type { IconName } from '@/ui';

/** The fixed Activities and Communities chips (apps/api/src/routes/explore.ts, EXPLORE_CHIPS). */
const ACTIVITY_ICONS: Record<string, IconName> = {
  sports: 'dumbbell',
  meetups: 'users',
  nightlife: 'sparkles',
  outdoor: 'mountain',
  creative: 'camera',
  learning: 'pencil',
  other: 'compass',
};
const COMMUNITY_ICONS: Record<string, IconName> = {
  sports: 'dumbbell',
  entertainment: 'play',
  arts: 'image',
  tech: 'smartphone',
  lifestyle: 'sparkles',
  other: 'compass',
};

/** Event chips are the categories' slugs, which the team can add to; matched by the words in them. */
const EVENT_ICONS: [RegExp, IconName][] = [
  [/charity|fundrais/, 'hand-heart'],
  [/award|recognition|ceremon/, 'star'],
  [/motorsport|rall|sport|competition/, 'trophy'],
  [/music|festival|concert|live-show/, 'mic'],
  [/tech|innovation/, 'smartphone'],
  [/game|gaming|esport/, 'gamepad-2'],
  [/food|drink/, 'utensils'],
  [/government|official/, 'landmark'],
  [/tourism|travel/, 'plane'],
  [/corporate|business|network/, 'building-2'],
  [/education|campus|learning/, 'pencil'],
  [/culture|cultural|arts?\b|heritage/, 'landmark'],
  [/film|movie|cinema|entertainment/, 'play'],
  [/part(y|ies)|halloween|costume|social|private|gathering/, 'sparkles'],
];

/** The icon for a category chip: "All" is a grid; an unknown category gets its tab's general icon. */
export function categoryIcon(tab: ExploreTab, key: string): IconName {
  if (!key) return 'layout-grid';
  if (tab === 'activities') return ACTIVITY_ICONS[key] ?? 'compass';
  if (tab === 'communities') return COMMUNITY_ICONS[key] ?? 'users';
  const slug = key.toLowerCase();
  return EVENT_ICONS.find(([pattern]) => pattern.test(slug))?.[1] ?? 'ticket';
}

/** The icon for a tab's empty state. */
export const TAB_ICON: Record<ExploreTab, IconName> = {
  activities: 'compass',
  communities: 'users',
  events: 'ticket',
};
