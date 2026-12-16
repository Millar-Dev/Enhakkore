import type { ImpactProject } from '@enhakkore/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { sized } from '@/core/images';
import { initI18n } from '@/core/i18n';
import { ImpactScreen } from '@/features/impact/ImpactScreen';

/*
 * The redesigned Impact tab: the WSC introduction over a real project photo,
 * a skeleton only when nothing is saved, error and empty states with real ways
 * out, project cards with a clear status that open the project, the project's
 * own photographs, Donate / Volunteer / Partner keeping their targets, and the
 * Instagram links. Nothing is shown that the records do not hold.
 */

const mockProjects = jest.fn();
const mockProject = jest.fn();
const mockOpenLink = jest.fn();
let mockOnline = true;
let mockSite: unknown = { settings: { contact: { numbers: [] }, whatsapp: {} } };

jest.mock('@/core/api', () => ({
  api: {
    impact: { projects: (...a: unknown[]) => mockProjects(...a), project: (...a: unknown[]) => mockProject(...a) },
    site: async () => mockSite,
  },
}));
jest.mock('@/core/net/useOnline', () => ({ useOnline: () => mockOnline }));
jest.mock('@/core/links', () => ({ ...jest.requireActual('@/core/links'), openLink: (...a: unknown[]) => mockOpenLink(...a) }));
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  return { router, useRouter: () => router };
});

const push = () => jest.requireMock('expo-router').router.push as jest.Mock;
const pending = () => new Promise<never>(() => undefined);
const hidden = { includeHiddenElements: true };

/** The real bootstrap record, as the API returns it (no completion date, no funding). */
const MKURANGA: ImpactProject = {
  id: 'p-mkuranga', slug: 'mkuranga-outreach', title: 'Mkuranga Community Outreach', category: 'COMMUNITY', status: 'COMPLETED',
  summary: 'A day spent with children at Hoyoyo village in Mkuranga.', description: 'The team travelled from Dar es Salaam to Hoyoyo village.',
  beneficiaryGroup: 'Children of Hoyoyo village, Mkuranga', location: 'Hoyoyo village, Mkuranga, Tanzania', partnerName: 'WSC — We Save Children',
  partnerNote: null, heroImage: '/impact/mkuranga/cover.webp',
  gallery: ['bus', 'travelling', 'village', 'welcome', 'arrival-crowd', 'meal-served', 'plates', 'meal-shared', 'eating', 'gathering', 'under-trees', 'together', 'afternoon', 'crowd-wide', 'group', 'group-photo', 'farewell', 'waving'].map((f) => `/impact/mkuranga/${f}.webp`),
  videoUrl: null, beneficiaries: null, startedAt: null, completedAt: null,
};
/** Test fixtures only (never seeded): other shapes a project can take. */
const WELLS: ImpactProject = {
  ...MKURANGA, id: 'p-wells', slug: 'school-wells', title: 'School wells for three villages near Bagamoyo, built with the parents’ committees', category: 'CLEAN_WATER',
  status: 'ACTIVE', location: 'Bagamoyo, Tanzania', heroImage: '', gallery: [], completedAt: null,
};
const LIBRARY: ImpactProject = { ...MKURANGA, id: 'p-lib', slug: 'reading-corner', title: 'Reading corner', status: 'COMPLETED', heroImage: '/impact/lib.webp', gallery: [], completedAt: '2026-03-14T00:00:00.000Z', location: 'Temeke, Dar es Salaam' };
const CLINIC: ImpactProject = { ...MKURANGA, id: 'p-clinic', slug: 'clinic-day', title: 'Clinic day', status: 'COMPLETED', heroImage: '/impact/clinic.webp', gallery: [], location: 'Kibaha' };
const TREES: ImpactProject = { ...MKURANGA, id: 'p-trees', slug: 'tree-planting', title: 'Tree planting', status: 'COMPLETED', heroImage: '/impact/trees.webp', gallery: [], location: 'Kisarawe' };

const SITE_WITH_SETTINGS = {
  settings: {
    contact: { numbers: [{ display: '+255 700 000 001', digits: '255700000001', whatsapp: true }] },
    whatsapp: { general: 'Hello Enhakkore' },
    brand: { wscLogoUrl: '/partners/wsc.webp' },
    impact: { wscIntro: 'WSC — We Save Children — is an initiative within Enhakkore Impact, working so that no child grows up in poverty.' },
    social: [
      { platform: 'instagram', label: 'Enhakkore Travel', handle: '@enhakkoretravel', url: 'https://www.instagram.com/enhakkoretravel' },
      { platform: 'instagram', label: 'Enhakkore Impact', handle: '@enhakkore.impact', url: 'https://www.instagram.com/enhakkore.impact' },
      { platform: 'instagram', label: 'WSC — We Save Children', handle: '@_wsc2022', url: 'https://www.instagram.com/_wsc2022' },
      { platform: 'tiktok', label: 'Enhakkore Impact', handle: '@x', url: 'https://www.tiktok.com/@x' },
    ],
  },
};

let client: QueryClient | null = null;
async function show(seed?: (c: QueryClient) => void) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  seed?.(client);
  await render(
    <QueryClientProvider client={client}>
      <ImpactScreen />
    </QueryClientProvider>,
  );
}
const cards = () => screen.queryAllByTestId('impact-card');
/** Every piece of text on screen, hidden parts included. */
function allText(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(allText);
  if (node && typeof node === 'object' && 'children' in node) return allText((node as { children: unknown }).children ?? []);
  return [];
}
/** The address an ImageWithFallback with this testID is showing (its photo layer), or null for its fallback. */
const photoOf = (testID: string) => screen.queryByTestId(`${testID}-photo`, hidden)?.props.source?.uri ?? null;
/** The photo addresses drawn inside an element. */
type Node = { props: Record<string, any>; queryAll: (match: (n: Node) => boolean) => Node[] };
const photosIn = (el: unknown): string[] => (el as Node).queryAll((n) => typeof n.props.source?.uri === 'string').map((n) => n.props.source.uri as string);

beforeAll(() => initI18n('en'));
beforeEach(() => {
  mockProjects.mockReset();
  mockProject.mockReset();
  mockProject.mockImplementation(pending);
  mockOpenLink.mockReset();
  mockOnline = true;
  mockSite = { settings: { contact: { numbers: [] }, whatsapp: {} } };
  push().mockClear();
  mockProjects.mockImplementation(async () => [MKURANGA]);
});
afterEach(() => {
  client?.clear();
  client = null;
});

describe('Impact loading, error and empty states', () => {
  test('the first load shows a row skeleton under the introduction, then the projects', async () => {
    let reply: (value: ImpactProject[]) => void = () => undefined;
    mockProjects.mockImplementation(() => new Promise((resolve) => (reply = resolve)));
    await show();
    expect(screen.getByTestId('impact-header-title')).toHaveTextContent('Impact');
    expect(screen.getByTestId('impact-header-subtitle')).toHaveTextContent('WSC – We Save Children');
    // The introduction and its two ways in do not wait for the projects.
    expect(screen.getByTestId('impact-headline')).toHaveTextContent('Supporting children and communities to create brighter futures.');
    expect(screen.getByTestId('impact-donate')).toBeTruthy();
    expect(screen.getByTestId('impact-skeleton')).toHaveProp('accessibilityLabel', 'Loading…');
    expect(cards()).toHaveLength(0);
    await act(async () => reply([MKURANGA]));
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.queryByTestId('impact-skeleton')).toBeNull();
  });

  test('saved projects show at once, with no skeleton, and stay on screen while they reload', async () => {
    mockProjects.mockImplementation(pending);
    await show((c) => c.setQueryData(['impact', 'projects'], [MKURANGA]));
    expect(cards()).toHaveLength(1);
    expect(screen.queryByTestId('impact-skeleton')).toBeNull();
    // Pull to refresh: projects and the site settings reload; the card stays.
    await act(async () => screen.getByTestId('impact-list').props.refreshControl.props.onRefresh());
    expect(mockProjects).toHaveBeenCalled();
    expect(cards()).toHaveLength(1);
    expect(screen.queryByTestId('impact-skeleton')).toBeNull();
  });

  test('a failed first load says so, with a retry that loads again', async () => {
    mockProjects.mockImplementation(async () => {
      throw new Error('offline');
    });
    await show();
    await waitFor(() => expect(screen.getByTestId('impact-error')).toBeTruthy());
    expect(screen.getByText("Projects couldn't load. Check your connection and try again.")).toBeTruthy();
    mockProjects.mockImplementation(async () => [MKURANGA]);
    await act(async () => fireEvent.press(screen.getByTestId('impact-error-retry')));
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.queryByTestId('impact-error')).toBeNull();
  });

  test('offline with nothing saved shows the offline wording', async () => {
    mockOnline = false;
    mockProjects.mockImplementation(async () => {
      throw new Error('offline');
    });
    await show();
    await waitFor(() => expect(screen.getByTestId('impact-error')).toBeTruthy());
    expect(screen.getByText("You're offline")).toBeTruthy();
  });

  test('no projects yet: an empty state with a real way to help, and no gallery or photo', async () => {
    mockProjects.mockImplementation(async () => []);
    await show();
    await waitFor(() => expect(screen.getByTestId('impact-empty')).toBeTruthy());
    expect(screen.getByText('Projects will appear here')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByTestId('impact-empty-action')));
    expect(push()).toHaveBeenCalledWith('/impact/volunteer');
    expect(screen.queryByTestId('impact-gallery')).toBeNull();
    expect(screen.queryByTestId('impact-trust')).toBeNull();
    // The introduction keeps a plain panel: no photo stands in for a project's.
    expect(photoOf('impact-hero-photo')).toBeNull();
  });
});

describe('Impact introduction', () => {
  test('the cover of the first completed project sits behind the words, named for screen readers', async () => {
    mockProjects.mockImplementation(async () => [WELLS, MKURANGA]);
    await show();
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(photoOf('impact-hero-photo')).toBe('https://www.theenhakkore.com/impact/mkuranga/cover.webp');
    expect(screen.getByLabelText('Photograph from Mkuranga Community Outreach')).toBeTruthy();
  });

  test('the WSC logo comes from the settings, else the website file; the introduction only when it is set', async () => {
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(photoOf('impact-logo')).toContain('/brand/refined/wsc-logo.png');
    expect(screen.getByLabelText('WSC — We Save Children')).toBeTruthy();
    expect(screen.queryByTestId('impact-intro')).toBeNull();
    client?.clear();
    mockSite = SITE_WITH_SETTINGS;
    await show();
    await waitFor(() => expect(screen.getByTestId('impact-intro')).toBeTruthy());
    expect(screen.getByTestId('impact-intro')).toHaveTextContent(/working so that no child grows up in poverty/);
    expect(photoOf('impact-logo')).toBe('https://www.theenhakkore.com/partners/wsc.webp');
  });

  test('Donate is the gold button and keeps its target; Get involved is an outline button to the volunteer form', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    await act(async () => fireEvent.press(screen.getByTestId('impact-donate')));
    // Jest runs as iOS: the website's donate page (Android shows the details in the app; see impact.test.ts).
    expect(open).toHaveBeenCalledWith('https://www.theenhakkore.com/donate');
    await act(async () => fireEvent.press(screen.getByTestId('impact-get-involved')));
    expect(push()).toHaveBeenCalledWith('/impact/volunteer');
    expect(screen.getByRole('button', { name: 'Get involved' })).toBeTruthy();
    open.mockRestore();
  });
});

describe('Impact projects', () => {
  test('Mkuranga Community Outreach is listed with a Completed status pill and its place, and opens its page', async () => {
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    const card = cards()[0]!;
    expect(within(card).getByText('Mkuranga Community Outreach')).toBeTruthy();
    expect(within(card).getByText('Completed')).toBeTruthy();
    expect(within(card).getByText('Hoyoyo village, Mkuranga, Tanzania')).toBeTruthy();
    expect(card).toHaveProp('accessibilityLabel', 'Completed. Mkuranga Community Outreach. Community Development. Hoyoyo village, Mkuranga, Tanzania');
    // The record has no completion date, so none is shown.
    expect(within(card).queryByText(/20\d\d/)).toBeNull();
    await act(async () => fireEvent.press(card));
    expect(push()).toHaveBeenCalledWith('/impact/mkuranga-outreach');
  });

  test('the status pill is at least 12 points (the old badge was 10.5)', async () => {
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    const pill = within(cards()[0]!).getByText('Completed');
    const size = [pill.props.style].flat(Infinity).reduce((s: number | undefined, x: { fontSize?: number } | undefined) => x?.fontSize ?? s, undefined);
    expect(size).toBeGreaterThanOrEqual(12);
  });

  test('current projects come first with their own status; a completion date shows only when recorded', async () => {
    mockProjects.mockImplementation(async () => [WELLS, LIBRARY, MKURANGA]);
    await show();
    await waitFor(() => expect(cards()).toHaveLength(3));
    expect(screen.getByTestId('impact-current-title')).toHaveTextContent('Current projects');
    const [wells, library, mkuranga] = cards();
    expect(within(wells!).getByText('Ongoing')).toBeTruthy();
    // A long title wraps rather than being cut.
    expect(within(wells!).getByText(WELLS.title)).toHaveProp('numberOfLines', 3);
    expect(within(library!).getByText('March 2026')).toBeTruthy();
    expect(within(mkuranga!).queryByText(/20\d\d/)).toBeNull();
  });

  test('a missing project photo gets the designed fallback, never another photo', async () => {
    mockProjects.mockImplementation(async () => [WELLS, MKURANGA]);
    await show();
    await waitFor(() => expect(cards()).toHaveLength(2));
    const [wells, mkuranga] = cards();
    expect(photosIn(wells)).toEqual([]);
    expect(photosIn(mkuranga)).toEqual([sized('/impact/mkuranga/cover.webp', 96)]);
  });

  test('"See all" appears only past three projects, and shows the rest', async () => {
    mockProjects.mockImplementation(async () => [MKURANGA]);
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.queryByTestId('impact-done-action')).toBeNull();
    client?.clear();
    mockProjects.mockImplementation(async () => [MKURANGA, LIBRARY, CLINIC, TREES]);
    await show();
    await waitFor(() => expect(cards()).toHaveLength(3));
    await act(async () => fireEvent.press(screen.getByTestId('impact-done-action')));
    expect(cards()).toHaveLength(4);
    expect(screen.queryByTestId('impact-done-action')).toBeNull();
  });

  test('the shown project pages load ahead of a tap', async () => {
    mockProjects.mockImplementation(async () => [WELLS, MKURANGA]);
    await show();
    await waitFor(() => expect(mockProject).toHaveBeenCalledWith('mkuranga-outreach'));
    expect(mockProject).toHaveBeenCalledWith('school-wells');
  });
});

describe('Impact photographs', () => {
  test('the gallery shows the project’s own photographs, beyond its cover, and opens the project', async () => {
    await show();
    await waitFor(() => expect(screen.getByTestId('impact-gallery')).toBeTruthy());
    const tiles = screen.getAllByTestId('impact-gallery-photo');
    expect(tiles).toHaveLength(8);
    expect(tiles[0]).toHaveProp('accessibilityLabel', 'Mkuranga Community Outreach, photo 2 of 19');
    const shown = tiles.map((tile) => photosIn(tile)[0]);
    expect(shown).toEqual(MKURANGA.gallery.slice(0, 8).map((src) => sized(src, 136)));
    expect(screen.getByText('19 photos')).toBeTruthy();
    expect(screen.getByTestId('impact-gallery-all')).toHaveProp('accessibilityLabel', 'See all 19 photos');
    await act(async () => fireEvent.press(tiles[2]!));
    expect(push()).toHaveBeenCalledWith('/impact/mkuranga-outreach');
  });

  test('no gallery when no project has photographs beyond its cover', async () => {
    mockProjects.mockImplementation(async () => [LIBRARY]);
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.queryByTestId('impact-gallery')).toBeNull();
  });
});

describe('Ways to help and links', () => {
  test('Donate, Volunteer and Partner keep their targets; Partner only with a WhatsApp number', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.queryByTestId('impact-way-partner')).toBeNull();
    await act(async () => fireEvent.press(screen.getByTestId('impact-way-donate')));
    expect(open).toHaveBeenCalledWith('https://www.theenhakkore.com/donate');
    await act(async () => fireEvent.press(screen.getByTestId('impact-way-volunteer')));
    expect(push()).toHaveBeenCalledWith('/impact/volunteer');
    client?.clear();
    mockSite = SITE_WITH_SETTINGS;
    await show();
    await waitFor(() => expect(screen.getByTestId('impact-way-partner')).toBeTruthy());
    await act(async () => fireEvent.press(screen.getByTestId('impact-way-partner')));
    expect(mockOpenLink.mock.calls[0]?.[0]).toMatch(/^https:\/\/wa\.me\/255700000001\?text=/);
    open.mockRestore();
  });

  test('WSC’s Instagram stays, and the Enhakkore Impact account is added from the settings', async () => {
    mockSite = SITE_WITH_SETTINGS;
    await show();
    await waitFor(() => expect(screen.getByLabelText('Enhakkore Impact on Instagram (@enhakkore.impact)')).toBeTruthy());
    await act(async () => fireEvent.press(screen.getByTestId('impact-instagram')));
    expect(mockOpenLink.mock.calls[0]?.[0]).toBe('https://www.instagram.com/_wsc2022');
    expect(screen.getByLabelText('WSC on Instagram (@_wsc2022)')).toBeTruthy();
    // Travel's own account and other platforms are not part of Impact.
    expect(screen.queryByText('@enhakkoretravel')).toBeNull();
    expect(screen.queryByText('@x')).toBeNull();
  });

  test('no figures or totals are added: only the record’s own text and the photo count', async () => {
    mockSite = SITE_WITH_SETTINGS;
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    const text = allText(screen.toJSON()).join(' ');
    expect(text).not.toMatch(/TZS|raised|%|donors|beneficiaries/i);
    const numbers = text.match(/\d[\d,.]*/g) ?? [];
    // 19 photos (and @_wsc2022, a handle) are the only numbers on the tab.
    expect([...new Set(numbers)].sort()).toEqual(['19', '2022'].sort());
    expect(screen.getByText('Recorded as it happened: real photographs, no invented figures.')).toBeTruthy();
    expect(screen.getByText('Not every Enhakkore trip supports a charity project. Where one does, its page says so.')).toBeTruthy();
  });
});
