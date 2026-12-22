/**
 * Content Moderation — matched-word highlights for the EXISTING human review
 * queues: community stories and place reviews.
 *
 * These items already wait for a person to approve them, so the word filter
 * does not hold, hide or reject them. It only marks the listed words it finds,
 * with their category, so the moderator can see them at a glance. Nothing is
 * saved, changed or logged here, and no status moves.
 *
 * It follows the same settings as everything else:
 *  - Abusive-Word Moderation OFF → nothing is marked (`on: false`).
 *  - Only enabled words in switched-on categories are marked.
 *
 * Chats, personal messages and every other surface are never checked here.
 */
import type { WordCheck, WordHighlight } from '@enhakkore/shared';
import { wordFilterIsOn } from './contentModerationSettings';
import { categoryLabel, getActiveWordFilter } from './moderationTerms';

type Fields = Record<string, string | null | undefined>;

const OFF: WordCheck = Object.freeze({ on: false, matches: [], categories: [] }) as WordCheck;

/**
 * Builds a checker once per request (settings and compiled words are read
 * once) and applies it to many items.
 */
export async function wordChecker(): Promise<(fields: Fields) => WordCheck> {
  if (!(await wordFilterIsOn())) return () => ({ ...OFF, matches: [], categories: [] });
  const { filter } = await getActiveWordFilter();
  return (fields: Fields) => {
    if (!filter.size) return { on: true, matches: [], categories: [] };
    const matches: WordHighlight[] = [];
    for (const [field, text] of Object.entries(fields)) {
      if (!text) continue;
      for (const m of filter.scan(text).matches) {
        matches.push({ field, term: m.term, category: m.category, categoryLabel: categoryLabel(m.category), start: m.start, end: m.end, found: m.found });
      }
    }
    const seen = new Set<string>();
    const categories: WordCheck['categories'] = [];
    for (const m of matches) {
      if (seen.has(m.category)) continue;
      seen.add(m.category);
      categories.push({ key: m.category, label: m.categoryLabel });
    }
    return { on: true, matches, categories };
  };
}

/** Stories written by members are checked; stories the team writes are not (as with staff announcements). */
export const storyIsChecked = (row: { source?: string | null }) => row.source === 'COMMUNITY';

export const storyFields = (row: { title?: string | null; excerpt?: string | null; body?: string | null }): Fields => ({ title: row.title, excerpt: row.excerpt, body: row.body });
