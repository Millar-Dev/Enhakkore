import type { Showcase, ShowcasePlace } from '@enhakkore/api-client';
import { fireEvent, render, screen } from '@testing-library/react-native';
import i18n from 'i18next';
import { StyleSheet } from 'react-native';
import { initI18n } from '@/core/i18n';
import { buildTheme } from '@/ui';
import { CategoryTiles } from '@/features/experiences/CategoryTiles';
import { pageAt } from '@/features/experiences/FeaturedCarousel';
import { HEADER_CHROME, featuredWidth, gridColumns, localWhere, pillShowsName, sectionOf, tileWidth } from '@/features/experiences/layout';
import { placeLabel, tileHeart } from '@/features/experiences/PlaceTile';
import { reelItems } from '@/features/experiences/VisitsReel';

/*
 * The Experiences layout rules: how many grid columns, how wide each photo is,
 * when the country pill has room for the name beside the title at 360 points,
 * where the heart's touch area ends, and the category tiles' colours.
 */

const t = buildTheme();

beforeAll(() => initI18n('en'));

function place(id: string, extra: Partial<ShowcasePlace> = {}): ShowcasePlace {
  return { id, slug: `s-${id}`, name: `Place ${id}`, summary: null, image: null, href: `/experiences/places/s-${id}`, category: 'Hotels', where: 'Arusha, Tanzania', sponsored: false, submittedByBusiness: false, visitedAt: null, ...extra };
}

describe('grid and carousel sizes', () => {
  test('two columns on phones, three on tablets, four on wide screens', () => {
    expect(gridColumns(320)).toBe(2); // 360-point phone
    expect(gridColumns(372)).toBe(2); // 412-point phone
    expect(gridColumns(720)).toBe(3); // tablet, content capped at 720
    expect(gridColumns(900)).toBe(4);
  });

  test('tiles are whole points and fill the row exactly or just under', () => {
    const gap = t.layout.cardGap;
    expect(tileWidth(320, 2, gap)).toBe(154);
    expect(tileWidth(372, 2, gap)).toBe(180);
    const w = tileWidth(720, 3, gap);
    expect(Number.isInteger(w)).toBe(true);
    expect(w * 3 + gap * 2).toBeLessThanOrEqual(720);
  });

  test('a featured card is the full content width on phones and half on wide screens', () => {
    expect(featuredWidth(320, 12)).toBe(320);
    expect(featuredWidth(720, 12)).toBe(354);
  });

  test('the page dots follow the nearest card and reach the last one at the end', () => {
    expect(pageAt(0, 332, 1000, 4)).toBe(0);
    expect(pageAt(170, 332, 1000, 4)).toBe(1);
    expect(pageAt(664, 332, 1000, 4)).toBe(2);
    expect(pageAt(999.5, 332, 1000, 4)).toBe(3);
    expect(pageAt(50, 332, 0, 1)).toBe(0);
  });
});

describe('the header at 360 points', () => {
  // Measured in the real fonts (DM Serif Display 30, Inter SemiBold 14) in the web build.
  const title = 147; // "Experiences"
  const pillTanzania = 125; // flag, "Tanzania", chevron, padding and border

  test('the country name is left out of the pill when it would squeeze the title', () => {
    expect(pillShowsName({ row: 360 - 40, title, pill: pillTanzania })).toBe(false);
    expect(pillShowsName({ row: 412 - 40, title, pill: pillTanzania })).toBe(true);
    expect(title + HEADER_CHROME + pillTanzania).toBeGreaterThan(320);
  });

  test('nothing is shown in full before it has been measured', () => {
    expect(pillShowsName({ row: 0, title, pill: pillTanzania })).toBe(false);
    expect(pillShowsName({ row: 372, title: 0, pill: pillTanzania })).toBe(false);
  });
});

describe('places as shown', () => {
  test('the chosen country is left out of a location, never anything else', () => {
    expect(localWhere('Kariakoo, Dar es Salaam, Tanzania', 'Tanzania')).toBe('Kariakoo, Dar es Salaam');
    expect(localWhere('Kariakoo, Dar es Salaam, Tanzania', null)).toBe('Kariakoo, Dar es Salaam, Tanzania');
    expect(localWhere('Tanzania', 'Tanzania')).toBe('Tanzania');
    expect(localWhere('Nairobi, Kenya', 'Tanzania')).toBe('Nairobi, Kenya');
    expect(localWhere('', 'Tanzania')).toBe('');
  });

  test('a screen reader hears name, category, the whole location and the labels', () => {
    const tr = i18n.t.bind(i18n);
    expect(placeLabel(place('a', { visitedAt: '2026-01-01', sponsored: true }), tr)).toBe('Place a. Hotels. Arusha, Tanzania. Visited by Enhakkore. Paid promotion');
    expect(placeLabel(place('b', { category: null }), tr)).toBe('Place b. Arusha, Tanzania');
  });

  test('the section comes from the showcase card when it is there', () => {
    expect(sectionOf({ section: 'STAYS' })).toBe('STAYS');
    expect(sectionOf({ section: 'SPORTS' })).toBeNull();
    expect(sectionOf(place('a'))).toBeNull();
  });

  test('the visits row: videos first, no featured place twice, nothing without a page, at most twelve', () => {
    const featured = [place('f1')];
    const show: Pick<Showcase, 'videos' | 'visits'> = {
      videos: [
        { url: 'https://youtu.be/abcdefghijk', title: 'Vlog', poster: null, addedAt: '', place: { slug: 'v', name: 'Vlog place', href: '/experiences/places/vlog-place', where: 'Moshi, Tanzania', sponsored: true } },
        { url: 'https://example.com/x.mp4', title: 'Lost', poster: null, addedAt: '', place: { slug: '', name: 'Lost', href: '', where: '', sponsored: false } },
      ],
      visits: [place('f1'), ...Array.from({ length: 14 }, (_, i) => place(`v${i}`))],
    };
    const items = reelItems(show, featured, 'Tanzania');
    expect(items).toHaveLength(12);
    expect(items[0]).toEqual(expect.objectContaining({ video: true, slug: 'vlog-place', title: 'Vlog', caption: 'Vlog place', sponsored: true }));
    expect(items[0].image).toContain('abcdefghijk');
    expect(items.some((r) => r.key === 'f1')).toBe(false);
    expect(items.every((r) => !!r.slug)).toBe(true);
    expect(items[1].caption).toBe('Arusha');
    expect(reelItems(undefined, featured)).toEqual([]);
  });
});

describe('the heart on a grid tile', () => {
  test('its whole 48-point touch area is inside the tile and over the photo, clear of the name', () => {
    for (const width of [154, 180, 229]) {
      const heart = tileHeart(t, width);
      expect(heart.touch).toBe(t.touchTarget);
      expect(heart.insideTile).toBe(true);
      expect(heart.overPhotoOnly).toBe(true);
    }
  });
});

describe('the category tiles', () => {
  test('four tabs, tinted from the category tokens, the chosen one filled and gold-ringed', async () => {
    const onSelect = jest.fn();
    await render(<CategoryTiles selected="STAYS" onSelect={onSelect} />);
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    const food = StyleSheet.flatten(screen.getByTestId('xp-chip-FOOD-square').props.style);
    const stays = StyleSheet.flatten(screen.getByTestId('xp-chip-STAYS-square').props.style);
    expect(food.backgroundColor).toBe(t.category.food.soft);
    expect(stays.backgroundColor).toBe(t.category.stays.color);
    expect(screen.getByRole('tab', { name: 'Hotels' }).props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    expect(screen.getByRole('tab', { name: 'Restaurants' }).props.accessibilityState).toEqual(expect.objectContaining({ selected: false }));
    await fireEvent.press(screen.getByTestId('xp-chip-ATTRACTIONS'));
    expect(onSelect).toHaveBeenCalledWith('ATTRACTIONS');
  });

  test('every tile is at least 48 points to the finger and its name at least 12 points', async () => {
    await render(<CategoryTiles selected="" onSelect={() => undefined} />);
    for (const name of ['Restaurants', 'Hotels', 'Venues', 'Attractions']) {
      const size = StyleSheet.flatten(screen.getByText(name).props.style).fontSize;
      expect(size).toBeGreaterThanOrEqual(12);
    }
    const square = StyleSheet.flatten(screen.getByTestId('xp-chip-VENUES-square').props.style);
    expect(square.width).toBeGreaterThanOrEqual(48);
    expect(square.height).toBeGreaterThanOrEqual(48);
  });
});
