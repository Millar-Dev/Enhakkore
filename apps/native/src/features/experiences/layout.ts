import type { PlaceSection } from '@enhakkore/api-client';
import type { CategoryKey } from '@enhakkore/design-tokens';
import { SECTIONS } from './data';

/** Each Experiences section's colour family in the design tokens (tiles, fallback icons). */
export const SECTION_TONE: Record<PlaceSection, CategoryKey> = {
  FOOD: 'food',
  STAYS: 'stays',
  VENUES: 'venues',
  ATTRACTIONS: 'attractions',
};

/**
 * The section of a showcase place. The API sends it with every showcase card
 * (`section`), though the typed contract does not list it yet; the places list
 * does not send it. Only used to pick the right fallback icon, never shown as text.
 */
export function sectionOf(place: unknown): PlaceSection | null {
  const value = place && typeof place === 'object' ? (place as { section?: unknown }).section : undefined;
  return typeof value === 'string' && (SECTIONS as readonly string[]).includes(value) ? (value as PlaceSection) : null;
}

/**
 * Where a place is, without the country when the screen already names it:
 * "Kariakoo, Dar es Salaam" under Tanzania, so it fits a grid tile without being
 * cut. With all countries (no name given) the country stays. Screen readers
 * still hear the whole location.
 */
export function localWhere(where: string, countryName?: string | null): string {
  if (!countryName || !where) return where;
  const suffix = `, ${countryName}`;
  return where.endsWith(suffix) && where.length > suffix.length ? where.slice(0, -suffix.length) : where;
}

/** Columns of the photo grid for a content width: two on phones, three on tablets and wider. */
export function gridColumns(contentWidth: number): number {
  if (contentWidth >= 880) return 4;
  if (contentWidth >= 520) return 3;
  return 2;
}

/** The width of one grid tile, whole points so the photo is fetched at the size it shows. */
export function tileWidth(contentWidth: number, columns: number, gap: number): number {
  return Math.floor((contentWidth - gap * (columns - 1)) / columns);
}

/** The width of a featured card: the whole content width on phones, two side by side on wide screens. */
export function featuredWidth(contentWidth: number, gap: number): number {
  return contentWidth >= 520 ? Math.floor((contentWidth - gap) / 2) : contentWidth;
}

/** The header's fixed parts beside the title: the gap after the title, the gap before the account button, and the button. */
export const HEADER_CHROME = 12 + 8 + 40;

/**
 * Whether the country pill can show the country's name beside the page title
 * without squeezing the title (all three measured as drawn, at the member's
 * text size). When it cannot (a 360-point phone with "Experiences" and
 * "Tanzania"), the pill shows only the flag or globe and the chevron; the name
 * is still in the "All Places" line and read to screen readers.
 */
export function pillShowsName(sizes: { row: number; title: number; pill: number }): boolean {
  if (!(sizes.row > 0 && sizes.title > 0 && sizes.pill > 0)) return false;
  return sizes.title + HEADER_CHROME + sizes.pill <= sizes.row;
}
