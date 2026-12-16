/* The content components: avatars, badges, status pills, photos that never leave a blank hole, the heart and the media card. */
import { category as categoryTokens, layout, motion as motionTokens, soft, themes, type } from '@enhakkore/design-tokens';
import { act, fireEvent, isHiddenFromAccessibility, render, screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { getAnimatedStyle } from 'react-native-reanimated';
import { sized } from '@/core/images';
import { Avatar, initialsOf } from '../src/ui/Avatar';
import { AvatarStack, stackCounts } from '../src/ui/AvatarStack';
import { Badge, badgeColors, type BadgeTone, type BadgeVariant } from '../src/ui/Badge';
import { FavouriteButton } from '../src/ui/FavouriteButton';
import { REGISTRY } from '../src/ui/icons/registry';
import { ImageScrim, scrimStops, splitAlpha } from '../src/ui/ImageScrim';
import { ImageWithFallback } from '../src/ui/ImageWithFallback';
import { CATEGORY_ICON, MediaCard, MediaMeta } from '../src/ui/MediaCard';
import * as motionModule from '../src/ui/motion';
import { STATUS_TONE, StatusPill, type PillStatus } from '../src/ui/StatusPill';
import { buildTheme } from '../src/ui/theme';

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

const c = themes.dark;
const theme = buildTheme();
const hidden = { includeHiddenElements: true } as const;

beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/** Reanimated's matcher and style reader (added by setUpTests in test/setup.ts; missing from its typings). */
const expectAnimated = (element: unknown) =>
  expect(element) as unknown as { toHaveAnimatedStyle(style: Record<string, unknown>, config?: { shouldMatchAllProps?: boolean }): void };
const animated = (element: unknown) => (getAnimatedStyle as unknown as (el: unknown) => { opacity?: number; transform?: Array<{ scale?: number }> })(element);
const scaleOf = (element: unknown) => animated(element).transform?.[0]?.scale ?? 1;
const later = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });

/** What each named drawing was asked to draw: the Icon hands its props to the registry. */
type Drawn = { name: string; color?: string; fill?: string; size?: number };
function recordDrawings(names: string[]): { seen: Drawn[]; restore: () => void } {
  const drawings = REGISTRY as unknown as Record<string, unknown>;
  const real = new Map(names.map((n) => [n, drawings[n]]));
  const seen: Drawn[] = [];
  for (const name of names) {
    drawings[name] = (props: Omit<Drawn, 'name'>) => {
      seen.push({ name, ...props });
      return null;
    };
  }
  return { seen, restore: () => real.forEach((drawing, name) => (drawings[name] = drawing)) };
}

describe('Avatar', () => {
  test('initials in ivory on slate when there is no photo', async () => {
    await render(<Avatar name="Amina Juma" testID="av" />);
    const initials = screen.getByTestId('av-initials', hidden);
    expect(initials).toHaveTextContent('AJ');
    expect(initials).toHaveStyle({ color: c.text });
    expect(initials.parent).toHaveStyle({ backgroundColor: c.surfaceRaised, width: 40, height: 40, borderRadius: 20 });
    expect(screen.queryByTestId('av-photo', hidden)).toBeNull();
  });

  test('initials: two letters, one at 24 points, symbols skipped, nothing made up', async () => {
    expect(initialsOf('Amina Juma')).toBe('AJ');
    expect(initialsOf('Samwel  Kade Mollel')).toBe('SM');
    expect(initialsOf('@kade')).toBe('KA');
    expect(initialsOf('(Admin) team')).toBe('AT');
    expect(initialsOf('émile zola')).toBe('ÉZ');
    expect(initialsOf('Amina Juma', 1)).toBe('A');
    expect(initialsOf('   ')).toBe('');
    expect(initialsOf('')).toBe('');

    await render(<Avatar name="Amina Juma" size={24} testID="small" />);
    expect(screen.getByTestId('small-initials', hidden)).toHaveTextContent('A');
    // Never below 12 points.
    expect(screen.getByTestId('small-initials', hidden)).toHaveStyle({ fontSize: 12 });
  });

  test('a name with no letters shows a person icon, not invented initials', async () => {
    const { seen, restore } = recordDrawings(['user']);
    try {
      await render(<Avatar name="" testID="nobody" />);
    } finally {
      restore();
    }
    expect(screen.queryByTestId('nobody-initials', hidden)).toBeNull();
    expect(seen.map((d) => d.name)).toEqual(['user']);
  });

  test('loads the photo at its size, cached and keyed for recycled rows; initials if it fails', async () => {
    const uri = 'https://enhakkore.onrender.com/uploads/people/amina.webp';
    await render(<Avatar uri={uri} name="Amina Juma" size={48} testID="av" />);
    const photo = screen.getByTestId('av-photo', hidden);
    const src = sized(uri, 48);
    expect(src).toMatch(/\?w=\d+$/);
    expect(photo.props.source).toEqual({ uri: src });
    expect(photo.props.recyclingKey).toBe(src);
    expect(photo.props.cachePolicy).toBe('memory-disk');
    expect(screen.queryByTestId('av-initials', hidden)).toBeNull();

    await act(async () => photo.props.onError({ error: 'HTTP 404' }));
    expect(screen.queryByTestId('av-photo', hidden)).toBeNull();
    expect(screen.getByTestId('av-initials', hidden)).toHaveTextContent('AJ');
  });

  test('gold ring, online dot (cut out of the card it sits on), decorative unless labelled', async () => {
    await render(<Avatar name="Amina Juma" ring="gold" status="online" backdrop={c.surface} testID="av" />);
    expect(screen.getByTestId('av-ring', hidden)).toHaveStyle({ borderColor: c.gold, borderWidth: 2 });
    expect(screen.getByTestId('av-online', hidden)).toHaveStyle({ backgroundColor: c.success, borderColor: c.surface });
    expect(isHiddenFromAccessibility(screen.getByTestId('av', hidden))).toBe(true);

    await render(<Avatar name="Amina Juma" status="online" accessibilityLabel="Amina Juma, online" testID="named" />);
    expect(screen.getByRole('image', { name: 'Amina Juma, online' })).toBe(screen.getByTestId('named'));
    expect(screen.getByTestId('named-online')).toHaveStyle({ borderColor: c.background });
  });
});

describe('AvatarStack', () => {
  const people = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Person ${i}` }));

  test('the +N rule: N comes only from the list or the given total, and shows only when people are left over', () => {
    expect(stackCounts(2, 3)).toEqual({ shown: 2, more: 0 });
    expect(stackCounts(3, 3)).toEqual({ shown: 3, more: 0 });
    expect(stackCounts(5, 3)).toEqual({ shown: 3, more: 2 });
    expect(stackCounts(2, 3, 12)).toEqual({ shown: 2, more: 10 });
    // A total older than the list never hides people or goes negative.
    expect(stackCounts(5, 3, 4)).toEqual({ shown: 3, more: 2 });
    expect(stackCounts(2, 3, 2)).toEqual({ shown: 2, more: 0 });
    expect(stackCounts(0, 3)).toEqual({ shown: 0, more: 0 });
    expect(stackCounts(0, 3, 7)).toEqual({ shown: 0, more: 7 });
    expect(stackCounts(2, 3, Number.NaN)).toEqual({ shown: 2, more: 0 });
    expect(stackCounts(4, Number.POSITIVE_INFINITY)).toEqual({ shown: 4, more: 0 });
    expect(stackCounts(4, 0)).toEqual({ shown: 0, more: 4 });
  });

  test('draws at most max avatars and a +N bubble only when there are more', async () => {
    await render(<AvatarStack people={people(3)} testID="few" />);
    expect(screen.getAllByTestId('few-avatar', hidden)).toHaveLength(3);
    expect(screen.queryByTestId('few-more', hidden)).toBeNull();

    await render(<AvatarStack people={people(5)} testID="many" />);
    expect(screen.getAllByTestId('many-avatar', hidden)).toHaveLength(3);
    expect(screen.getByTestId('many-more', hidden)).toHaveTextContent('+2');

    await render(<AvatarStack people={people(2)} total={12} testID="counted" />);
    expect(screen.getAllByTestId('counted-avatar', hidden)).toHaveLength(2);
    expect(screen.getByTestId('counted-more', hidden)).toHaveTextContent('+10');
  });

  test('nothing at all for nobody; obsidian rings by default, the card colour on a card', async () => {
    await render(<AvatarStack people={[]} testID="none" />);
    expect(screen.queryByTestId('none', hidden)).toBeNull();

    await render(<AvatarStack people={people(2)} testID="page" />);
    expect(screen.getAllByTestId('page-avatar', hidden)[0]!.parent).toHaveStyle({ backgroundColor: c.background, padding: 2 });
    await render(<AvatarStack people={people(2)} backdrop={c.surface} accessibilityLabel="Person 0 and Person 1 are going" testID="card" />);
    expect(screen.getAllByTestId('card-avatar', hidden)[1]!.parent).toHaveStyle({ backgroundColor: c.surface, marginStart: -8 });
    expect(screen.getByRole('image', { name: 'Person 0 and Person 1 are going' })).toBeOnTheScreen();
  });
});

describe('Badge', () => {
  const tones: BadgeTone[] = ['neutral', 'gold', 'success', 'warning', 'danger', 'info', 'food', 'stays', 'venues', 'attractions'];
  const variants: BadgeVariant[] = ['soft', 'solid', 'outline'];

  test('each tone and variant uses a colour pair the token contrast tests check', () => {
    expect(badgeColors(theme, 'gold', 'soft')).toEqual({ background: c.goldSoft, text: c.gold });
    expect(badgeColors(theme, 'gold', 'solid')).toEqual({ background: c.gold, text: c.onGold });
    expect(badgeColors(theme, 'success', 'soft')).toEqual({ background: soft.success, text: c.success });
    expect(badgeColors(theme, 'danger', 'soft')).toEqual({ background: c.dangerSurface, text: c.danger });
    expect(badgeColors(theme, 'info', 'solid')).toEqual({ background: c.info, text: c.onStatus });
    expect(badgeColors(theme, 'neutral', 'outline')).toEqual({ text: c.text, border: c.borderControl });
    for (const key of ['food', 'stays', 'venues', 'attractions'] as const) {
      // Ivory on the soft tint, never the category colour as text on its own tint.
      expect(badgeColors(theme, key, 'soft')).toEqual({ background: categoryTokens[key].soft, text: c.text });
      expect(badgeColors(theme, key, 'solid')).toEqual({ background: categoryTokens[key].color, text: categoryTokens[key].on });
    }
    for (const tone of tones) for (const variant of variants) expect(badgeColors(theme, tone, variant).text).toMatch(/^#[0-9A-F]{6}$/i);
  });

  test('text never below 12 points, and every variant is the same height', async () => {
    await render(
      <>
        <Badge label="Small" size="sm" testID="sm" />
        <Badge label="Medium" testID="md" />
        <Badge label="Ring" variant="outline" tone="gold" testID="ring" />
        <Badge label="Solid" variant="solid" tone="success" testID="solid" />
      </>,
    );
    expect(screen.getByText('Small')).toHaveStyle({ fontSize: type.micro.size });
    expect(screen.getByText('Medium')).toHaveStyle({ fontSize: type.caption.size });
    expect(Math.min(type.micro.size, type.caption.size)).toBeGreaterThanOrEqual(12);
    expect(screen.getByTestId('ring')).toHaveStyle({ borderWidth: 1, borderColor: c.gold });
    expect(screen.getByTestId('md')).toHaveStyle({ borderWidth: 1, borderColor: c.surfaceRaised, backgroundColor: c.surfaceRaised });
    expect(screen.getByTestId('solid')).toHaveStyle({ borderWidth: 1, backgroundColor: c.success });
    expect(screen.getByText('Solid')).toHaveStyle({ color: c.onStatus });
  });

  test('an icon and a still dot can lead the label', async () => {
    const { seen, restore } = recordDrawings(['star']);
    try {
      await render(<Badge label="Featured" tone="gold" variant="solid" icon="star" dot testID="featured" />);
    } finally {
      restore();
    }
    expect(seen).toEqual([expect.objectContaining({ name: 'star', color: c.onGold })]);
    expect(screen.getByTestId('featured-dot')).toHaveStyle({ backgroundColor: c.onGold });
    expect(screen.getByText('Featured')).toBeOnTheScreen();
  });
});

describe('StatusPill', () => {
  const expected: Record<PillStatus, BadgeTone> = {
    open: 'success',
    confirmed: 'success',
    won: 'success',
    completed: 'success',
    full: 'warning',
    pending: 'warning',
    cancelled: 'danger',
    lost: 'danger',
    live: 'danger',
    upcoming: 'info',
    closed: 'neutral',
    draft: 'neutral',
  };

  test('each status has one soft tone; the words are always the caller’s', async () => {
    expect(STATUS_TONE).toEqual(expected);
    const statuses = Object.keys(expected) as PillStatus[];
    await render(
      <>
        {statuses.map((s) => (
          <StatusPill key={s} status={s} label={`label-${s}`} testID={`pill-${s}`} />
        ))}
      </>,
    );
    for (const s of statuses) {
      const colors = badgeColors(theme, expected[s], 'soft');
      expect(screen.getByTestId(`pill-${s}`)).toHaveStyle({ backgroundColor: colors.background });
      expect(screen.getByText(`label-${s}`)).toHaveStyle({ color: colors.text });
    }
    expect(screen.getByTestId('pill-open')).toHaveStyle({ backgroundColor: c.successSurface });
    expect(screen.getByTestId('pill-full')).toHaveStyle({ backgroundColor: c.warningSurface });
    expect(screen.getByTestId('pill-cancelled')).toHaveStyle({ backgroundColor: c.dangerSurface });
    expect(screen.getByTestId('pill-upcoming')).toHaveStyle({ backgroundColor: c.infoSurface });
    // Only "live" carries the still dot.
    expect(screen.getByTestId('pill-live-dot')).toBeOnTheScreen();
    expect(screen.queryByTestId('pill-open-dot')).toBeNull();
  });

  test('a solid pill for a strong mark (LIVE on a score card)', async () => {
    await render(<StatusPill status="live" label="LIVE" variant="solid" testID="live" />);
    expect(screen.getByTestId('live')).toHaveStyle({ backgroundColor: c.danger });
    expect(screen.getByText('LIVE')).toHaveStyle({ color: c.onStatus });
  });
});

describe('ImageWithFallback', () => {
  test('no photo: a slate panel with an icon in the shape asked for, never a blank box', async () => {
    const { seen, restore } = recordDrawings(['image', 'bed-double']);
    try {
      await render(
        <>
          <ImageWithFallback uri={null} width={200} ratio="card" testID="none" />
          <ImageWithFallback uri="" width={120} ratio="square" fallbackIcon="bed-double" testID="empty" />
        </>,
      );
    } finally {
      restore();
    }
    expect(screen.getByTestId('none-fallback', hidden)).toBeOnTheScreen();
    expect(screen.getByTestId('empty-fallback', hidden)).toBeOnTheScreen();
    expect(screen.queryByTestId('none-photo', hidden)).toBeNull();
    expect(screen.getByTestId('none')).toHaveStyle({ width: 200, aspectRatio: layout.ratio.card, borderRadius: 16, backgroundColor: c.skeleton });
    expect(seen.map((d) => d.name).sort()).toEqual(['bed-double', 'image']);
    expect(seen.every((d) => d.color === c.textFaint)).toBe(true);
  });

  test('a photo that cannot be loaded is replaced by the fallback, and the caller is told once', async () => {
    const onError = jest.fn();
    await render(<ImageWithFallback uri="https://example.test/missing.jpg" width={300} ratio="hero" onError={onError} testID="hero" />);
    const photo = screen.getByTestId('hero-photo', hidden);
    expect(screen.queryByTestId('hero-fallback', hidden)).toBeNull();
    await act(async () => photo.props.onError({ error: 'HTTP 404' }));
    expect(screen.queryByTestId('hero-photo', hidden)).toBeNull();
    expect(screen.getByTestId('hero-fallback', hidden)).toBeOnTheScreen();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith('HTTP 404');
  });

  test('a website path loads as a full https://www.theenhakkore.com address', async () => {
    await render(<ImageWithFallback uri="/packages/arusha/napuru-waterfalls.webp" width={360} ratio="hero" testID="trip" />);
    expect(screen.getByTestId('trip-photo', hidden).props.source).toEqual({ uri: 'https://www.theenhakkore.com/packages/arusha/napuru-waterfalls.webp' });
  });

  test('our photos come at the size shown, cached in memory and on disk, fading in over 200 ms', async () => {
    const uri = 'https://enhakkore.onrender.com/uploads/enhakkore/trips/a1.webp';
    await render(<ImageWithFallback uri={uri} width={300} ratio="card" priority="high" testID="card" />);
    const photo = screen.getByTestId('card-photo', hidden);
    expect(photo.props.source).toEqual({ uri: sized(uri, 300) });
    expect(photo.props.source.uri).toMatch(/\?w=\d+$/);
    expect(photo.props.cachePolicy).toBe('memory-disk');
    expect(photo.props.priority).toBe('high');
    expect(photo.props.recyclingKey).toBe(sized(uri, 300));
    expect(photo.props.transition).toEqual(expect.objectContaining({ duration: motionTokens.duration.card, effect: 'cross-dissolve' }));
    expect(motionTokens.duration.card).toBe(200);
  });

  test('with reduced motion the photo appears without a fade', async () => {
    jest.spyOn(motionModule, 'useReducedMotion').mockReturnValue(true);
    await render(<ImageWithFallback uri="https://example.test/a.jpg" width={300} testID="still" />);
    expect(screen.getByTestId('still-photo', hidden).props.transition).toBeNull();
  });

  test('decorative unless labelled; initials from the name; a scrim and overlay content on top', async () => {
    await render(<ImageWithFallback uri="https://example.test/a.jpg" width={300} testID="decor" />);
    expect(isHiddenFromAccessibility(screen.getByTestId('decor-photo', hidden))).toBe(true);

    await render(<ImageWithFallback uri="https://example.test/b.jpg" width={300} label="Mount Meru at sunrise" testID="named" />);
    expect(screen.getByRole('image', { name: 'Mount Meru at sunrise' })).toBeOnTheScreen();

    await render(
      <ImageWithFallback uri={null} width={160} fallback="initials" name="Jogging Community" scrim="bottom" testID="club">
        <Badge label="Official" />
      </ImageWithFallback>,
    );
    expect(screen.getByTestId('club-fallback', hidden)).toHaveTextContent('JC');
    expect(screen.getByTestId('club-scrim', hidden)).toBeOnTheScreen();
    expect(screen.getByText('Official')).toBeOnTheScreen();
  });
});

describe('ImageScrim', () => {
  test('bottom: clear at the top, the full scrim over the lower half; full: the whole photo dimmed', () => {
    const bottom = scrimStops(c);
    expect(bottom[0]).toEqual({ offset: 0, color: c.scrim, opacity: 0 });
    expect(bottom.slice(-2)).toEqual([
      { offset: 0.5, color: c.scrim },
      { offset: 1, color: c.scrim },
    ]);
    const full = scrimStops(c, 'full');
    expect(full[0]).toEqual({ offset: 0, color: c.scrimSoft });
    expect(full[full.length - 1]).toEqual({ offset: 1, color: c.scrim });
    // The solid part can grow to the whole height; nonsense falls back to half.
    expect(scrimStops(c, 'bottom', 1).slice(-2)[0]!.offset).toBe(0);
    expect(scrimStops(c, 'bottom', Number.NaN).slice(-2)[0]!.offset).toBe(0.5);
  });

  test('stop colours keep their alpha as stop opacity, so phones and browsers draw the same veil', () => {
    expect(splitAlpha(c.scrim)).toEqual({ color: 'rgb(8,10,16)', alpha: 0.72 });
    expect(splitAlpha(c.scrimSoft)).toEqual({ color: 'rgb(8,10,16)', alpha: 0.45 });
    expect(splitAlpha('#11223380')).toEqual({ color: '#112233', alpha: 128 / 255 });
    expect(splitAlpha(c.surface)).toEqual({ color: c.surface, alpha: 1 });
  });

  test('decorative and lets touches through', async () => {
    await render(<ImageScrim variant="full" testID="veil" />);
    const veil = screen.getByTestId('veil', hidden);
    expect(isHiddenFromAccessibility(veil)).toBe(true);
    expect(veil).toHaveStyle({ pointerEvents: 'none', position: 'absolute' });
  });
});

describe('FavouriteButton', () => {
  const heart = (props: Partial<React.ComponentProps<typeof FavouriteButton>> = {}) => (
    <FavouriteButton saved={false} onToggle={jest.fn()} label="Save Arusha Escape" testID="fav" {...props} />
  );

  test('a button with the caller’s label and state; each press toggles once with a selection tap', async () => {
    const onToggle = jest.fn();
    const view = await render(heart({ onToggle }));
    const button = screen.getByRole('button', { name: 'Save Arusha Escape' });
    expect(button).toBe(screen.getByTestId('fav'));
    expect(button).not.toBeSelected();
    await fireEvent.press(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);

    await view.rerender(heart({ onToggle, saved: true, label: 'Remove Arusha Escape from saved' }));
    expect(screen.getByRole('button', { name: 'Remove Arusha Escape from saved' })).toBeSelected();
    await fireEvent.press(screen.getByTestId('fav'));
    expect(onToggle).toHaveBeenCalledTimes(2);
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(2);
  });

  test('disabled: announced as disabled and does nothing', async () => {
    const onToggle = jest.fn();
    await render(heart({ onToggle, disabled: true }));
    expect(screen.getByTestId('fav')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('fav'));
    expect(onToggle).not.toHaveBeenCalled();
    expect(Haptics.selectionAsync).not.toHaveBeenCalled();
  });

  test('an outline heart and a filled gold one; 48 points to the finger at both sizes', async () => {
    const { seen, restore } = recordDrawings(['heart']);
    try {
      await render(
        <>
          {heart()}
          <FavouriteButton saved onToggle={jest.fn()} label="Remove" size="sm" variant="overlay" testID="small" />
        </>,
      );
    } finally {
      restore();
    }
    expect(seen).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ color: c.text, fill: 'none', size: layout.icon.md }),
        expect.objectContaining({ color: c.gold, fill: c.gold, size: layout.icon.md }),
        expect.objectContaining({ color: c.onImage, fill: 'none', size: layout.icon.sm }),
        expect.objectContaining({ color: c.gold, fill: c.gold, size: layout.icon.sm }),
      ]),
    );
    expect(screen.getByTestId('fav')).toHaveProp('hitSlop', 4);
    expect(screen.getByTestId('small')).toHaveProp('hitSlop', 8);
    // The overlay sits on a dark circle so it reads over any photo.
    expect(screen.getByTestId('small-heart', hidden).parent).toHaveStyle({ width: 32, height: 32, backgroundColor: c.scrim });
    expect(screen.getByTestId('fav-heart', hidden).parent).toHaveStyle({ width: 40, height: 40 });
  });

  test('saving after a tap: the gold heart fades in over about 150 ms and pops 1 → 1.25 → 1', async () => {
    jest.useFakeTimers();
    const onToggle = jest.fn();
    const view = await render(heart({ onToggle }));
    const filled = () => screen.getByTestId('fav-filled', hidden);
    const outline = () => screen.getByTestId('fav-outline', hidden);
    const pop = () => screen.getByTestId('fav-heart', hidden);
    expectAnimated(filled()).toHaveAnimatedStyle({ opacity: 0 });
    expectAnimated(outline()).toHaveAnimatedStyle({ opacity: 1 });

    await fireEvent.press(screen.getByTestId('fav'));
    await view.rerender(heart({ onToggle, saved: true, label: 'Remove Arusha Escape from saved' }));

    // Rising to the pop size...
    const peaks: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      await later(16);
      peaks.push(scaleOf(pop()));
    }
    expect(Math.max(...peaks)).toBeGreaterThan(1.15);
    expect(Math.max(...peaks)).toBeLessThanOrEqual(motionTokens.scale.heartPop + 0.001);

    // ...the colour change is done within the micro range...
    await later(motionTokens.duration.micro);
    expectAnimated(filled()).toHaveAnimatedStyle({ opacity: 1 });
    expectAnimated(outline()).toHaveAnimatedStyle({ opacity: 0 });

    // ...and the heart settles back to its size; nothing keeps moving.
    await later(1000);
    expect(scaleOf(pop())).toBeCloseTo(1, 3);
  });

  test('a change that did not come from a tap (a refresh) fades but never pops; unsaving fades back', async () => {
    jest.useFakeTimers();
    const view = await render(heart());
    await view.rerender(heart({ saved: true }));
    const scales: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      await later(16);
      scales.push(scaleOf(screen.getByTestId('fav-heart', hidden)));
    }
    expect(Math.max(...scales)).toBe(1);
    expectAnimated(screen.getByTestId('fav-filled', hidden)).toHaveAnimatedStyle({ opacity: 1 });

    await fireEvent.press(screen.getByTestId('fav'));
    await view.rerender(heart({ saved: false }));
    await later(400);
    expectAnimated(screen.getByTestId('fav-filled', hidden)).toHaveAnimatedStyle({ opacity: 0 });
    expect(scaleOf(screen.getByTestId('fav-heart', hidden))).toBe(1);
  });

  test('with reduced motion only the colour changes: at once, with no pop', async () => {
    jest.useFakeTimers();
    jest.spyOn(motionModule, 'useReducedMotion').mockReturnValue(true);
    const onToggle = jest.fn();
    const view = await render(heart({ onToggle }));
    await fireEvent.press(screen.getByTestId('fav'));
    await view.rerender(heart({ onToggle, saved: true }));
    // Reanimated draws a new value on the next frame: one frame later the heart is
    // fully gold (a 150 ms fade would be barely started).
    await later(16);
    expectAnimated(screen.getByTestId('fav-filled', hidden)).toHaveAnimatedStyle({ opacity: 1 });
    expectAnimated(screen.getByTestId('fav-outline', hidden)).toHaveAnimatedStyle({ opacity: 0 });
    for (let i = 0; i < 10; i += 1) {
      expect(scaleOf(screen.getByTestId('fav-heart', hidden))).toBe(1);
      await later(16);
    }
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});

describe('MediaCard', () => {
  test('a press opens it; the heart saves without opening the card', async () => {
    const onPress = jest.fn();
    const onToggle = jest.fn();
    await render(
      <MediaCard
        image="https://example.test/forest-inn.jpg"
        layout="overlay"
        title="Forest Inn Motel"
        subtitle="Hotels · Nzega, Tanzania"
        category="stays"
        favourite={{ saved: false, onToggle, label: 'Save Forest Inn Motel', testID: 'place-save' }}
        onPress={onPress}
        testID="xp-card"
      />,
    );
    const card = screen.getByRole('link', { name: /Forest Inn Motel/ });
    expect(card).toBe(screen.getByTestId('xp-card'));
    await fireEvent.press(card);
    expect(onPress).toHaveBeenCalledTimes(1);

    const save = screen.getByRole('button', { name: 'Save Forest Inn Motel' });
    expect(save).toBe(screen.getByTestId('place-save'));
    await fireEvent.press(save);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('renders only what it is given: a title alone is a title, a panel and nothing else', async () => {
    const { seen, restore } = recordDrawings(['image', 'utensils']);
    try {
      await render(
        <>
          <MediaCard title="Basketball Don Bosco" onPress={jest.fn()} testID="bare" />
          <MediaCard title="Mama Ntilie" category="food" layout="row" onPress={jest.fn()} testID="food" />
        </>,
      );
    } finally {
      restore();
    }
    expect(screen.queryAllByText(/./).map((n) => n.props.children)).toEqual(['Basketball Don Bosco', 'Mama Ntilie']);
    expect(screen.queryByRole('button')).toBeNull();
    // No photo: the slate panel with the category's icon (or the plain image icon), never a stock picture.
    expect(seen.map((d) => d.name).sort()).toEqual(['image', CATEGORY_ICON.food].sort());
    expect(CATEGORY_ICON).toEqual({ food: 'utensils', stays: 'bed-double', venues: 'building-2', attractions: 'mountain' });
  });

  test('stacked: badges top-left and bottomBadges along the photo’s bottom; a fallback icon of the caller’s choosing', async () => {
    const { seen, restore } = recordDrawings(['trophy', 'image']);
    try {
      await render(
        <MediaCard
          title="Dar Music Awards"
          ratio={2}
          fallbackIcon="trophy"
          badges={<Badge label="Awards" tone="gold" size="sm" testID="cat" />}
          bottomBadges={<StatusPill status="open" label="Voting open" size="sm" testID="phase" />}
          favourite={{ saved: false, onToggle: jest.fn(), label: 'Save Dar Music Awards', testID: 'save' }}
          onPress={jest.fn()}
          testID="vote"
        />,
      );
    } finally {
      restore();
    }
    // No photo: the caller's icon on the slate panel, not the plain image icon.
    expect(seen.map((d) => d.name)).toEqual(['trophy']);
    const photo = screen.getByTestId('vote-media');
    const inPhoto = (id: string) => {
      for (let n = screen.getByTestId(id).parent; n; n = n.parent) if (n === photo) return true;
      return false;
    };
    expect(inPhoto('cat')).toBe(true);
    expect(inPhoto('phase')).toBe(true);
    expect(inPhoto('vote-title')).toBe(false);
    expect(screen.getByTestId('vote-title')).toHaveTextContent('Dar Music Awards');
    // Bottom badges: a row along the photo's bottom, inset like the top ones.
    expect(screen.getByTestId('phase').parent).toHaveStyle({ position: 'absolute', left: 12, right: 12, bottom: 12, flexDirection: 'row' });
    // Top badges leave the heart's corner free.
    expect(screen.getByTestId('cat').parent).toHaveStyle({ position: 'absolute', top: 12, left: 12, right: 8 + 40 + 8 });
  });

  test('bottomBadges are for stacked cards only', async () => {
    await render(<MediaCard title="Morning run" layout="row" bottomBadges={<Badge label="Open" testID="b" />} onPress={jest.fn()} />);
    expect(screen.queryByTestId('b')).toBeNull();
  });

  test('everything it is given, where it belongs', async () => {
    await render(
      <MediaCard
        image="/packages/arusha/mount-meru.webp"
        ratio="hero"
        title="Arusha Escape"
        eyebrow="Group trip"
        subtitle="18 – 20 December 2026"
        meta={<MediaMeta icon="map-pin">Arusha, Tanzania</MediaMeta>}
        badges={<StatusPill status="upcoming" label="Upcoming" />}
        footer={<Badge label="View package" tone="gold" variant="solid" />}
        width={320}
        onPress={jest.fn()}
        accessibilityLabel="Arusha Escape. 18 – 20 December 2026. Arusha, Tanzania"
        testID="trip-card"
      />,
    );
    expect(screen.getByLabelText('Arusha Escape. 18 – 20 December 2026. Arusha, Tanzania')).toBe(screen.getByTestId('trip-card'));
    for (const text of ['Group trip', 'Arusha Escape', '18 – 20 December 2026', 'Arusha, Tanzania', 'Upcoming', 'View package']) expect(screen.getByText(text)).toBeOnTheScreen();
    expect(screen.getByText('Group trip')).toHaveStyle({ color: c.gold, textTransform: 'uppercase' });
    expect(screen.getByText('Arusha Escape')).toHaveStyle({ fontSize: type.heading.size, color: c.text });
    expect(screen.getByText('Arusha, Tanzania')).toHaveStyle({ color: c.textMuted });
    // The photo comes from the website, at the card's width.
    const photos = screen.container.queryAll((n) => n.props.source?.uri !== undefined);
    expect(photos.map((p) => p.props.source.uri)).toEqual([sized('/packages/arusha/mount-meru.webp', 320)]);
    expect(sized('/packages/arusha/mount-meru.webp', 320)).toBe('https://www.theenhakkore.com/packages/arusha/mount-meru.webp');
  });

  test('overlay text is ivory on its own veil; a row card has a thumbnail and a plain heart', async () => {
    await render(
      <MediaCard
        layout="overlay"
        image="https://example.test/forest-inn.jpg"
        title="Forest Inn Motel"
        subtitle="Hotels · Nzega"
        meta={<MediaMeta icon="star" tone="gold">4.6</MediaMeta>}
        onPress={jest.fn()}
        testID="over"
      />,
    );
    expect(screen.getByText('Forest Inn Motel')).toHaveStyle({ color: c.onImage });
    expect(screen.getByText('Hotels · Nzega')).toHaveStyle({ color: c.onImage });
    expect(screen.getByText('4.6')).toHaveStyle({ color: c.gold });

    await render(
      <MediaCard
        layout="row"
        image="https://example.test/run.jpg"
        title="Morning run"
        meta={<MediaMeta icon="calendar">Sat 14 Dec, 07:00</MediaMeta>}
        favourite={{ saved: true, onToggle: jest.fn(), label: 'Remove Morning run from saved', testID: 'explore-save' }}
        onPress={jest.fn()}
        testID="explore-card"
      />,
    );
    expect(screen.getByText('Sat 14 Dec, 07:00')).toHaveStyle({ color: c.textMuted });
    const thumb = screen.container.queryAll((n) => n.props.source?.uri === sized('https://example.test/run.jpg', 96));
    expect(thumb).toHaveLength(1);
    expect(screen.getByTestId('explore-save')).toBeSelected();
    expect(screen.getByTestId('explore-save-heart', hidden).parent).not.toHaveStyle({ backgroundColor: c.scrim });
  });

  test('gives a little under the finger (0.98) and springs back; role can be a button', async () => {
    jest.useFakeTimers();
    await render(<MediaCard title="Mkuranga Community Outreach" layout="row" accessibilityRole="button" onPress={jest.fn()} testID="impact-card" />);
    const card = screen.getByRole('button', { name: /Mkuranga Community Outreach/ });
    const box = card.children[0]!;
    await fireEvent(card, 'pressIn');
    await later(motionTokens.duration.pressIn + 100);
    expectAnimated(box).toHaveAnimatedStyle({ transform: [{ scale: motionTokens.scale.card }] });
    await fireEvent(card, 'pressOut');
    await later(1000);
    expectAnimated(box).toHaveAnimatedStyle({ transform: [{ scale: 1 }] });
  });
});
