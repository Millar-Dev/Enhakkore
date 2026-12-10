import type { CommunityDetail } from '@enhakkore/api-client';
import en from '../src/core/i18n/locales/en.json';
import sw from '../src/core/i18n/locales/sw.json';
import { resolveIncoming } from '../src/core/links';
import { accessKey, firstTab, joinLabelKey, slugFromHref, sortGroups, tabsFor } from '../src/features/communities/data';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

type C = CommunityDetail['community'];
const base = { id: 'c1', slug: 'arusha-runners', name: 'Arusha Runners', summary: null, image: null, official: true, featured: false, category: null, section: null, country: 'Tanzania', members: 10, groups: 2, href: '/experiences/communities/arusha-runners', description: null, rules: null, kind: 'COMMUNITY', chatEnabled: true, scope: 'COUNTRY', accessType: 'OPEN' } as C;
const group = (name: string, extra: Partial<CommunityDetail['groups'][number]> = {}) => ({ ...base, id: name, slug: name.toLowerCase(), name, kind: 'GROUP', mine: false, members: 1, region: null, ...extra });

describe('communities in the app', () => {
  test('community links from the website and Explore open the app screen', () => {
    expect(resolveIncoming('https://theenhakkore.com/experiences/communities/arusha-runners')).toBe('/communities/arusha-runners');
    expect(slugFromHref('/experiences/communities/kahawa%20club')).toBe('kahawa club');
    expect(slugFromHref('/activities/run')).toBeNull();
  });

  test('tabs and labels follow the website', () => {
    expect(firstTab(base)).toBe('groups');
    expect(tabsFor({ ...base, kind: 'GROUP' })).not.toContain('groups');
    expect(joinLabelKey(base)).toBe('joinCommunity');
    expect(joinLabelKey({ ...base, official: false })).toBe('joinGroup');
    expect(joinLabelKey({ ...base, accessType: 'APPROVAL' })).toBe('request');
    expect(joinLabelKey({ ...base, accessType: 'PRIVATE' })).toBe('privateGroup');
    expect(accessKey('PAID')).toBe('approval');
  });

  test('my groups first, then by size; local groups apart; filter by name or area', () => {
    const { topic, local } = sortGroups([group('Big', { members: 50 }), group('Mine', { mine: true }), group('Moshi', { region: 'Kilimanjaro', members: 5 })]);
    expect(topic.map((g) => g.name)).toEqual(['Mine', 'Big']);
    expect(local.map((g) => g.name)).toEqual(['Moshi']);
    expect(sortGroups([group('Moshi', { region: 'Kilimanjaro' })], 'kilim').local).toHaveLength(1);
  });

  test('every text is in English and Swahili', () => {
    const flat = (o: object, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [`${p}${k}`]));
    expect(flat(sw.community).sort()).toEqual(flat(en.community).sort());
  });
});
