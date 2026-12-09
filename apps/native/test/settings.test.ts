import { appRouteFor, LEGAL_PAGES } from '@enhakkore/shared';
import { deviceKind, legalGroups, legalPage } from '../src/features/settings/data';
import { menuFor } from '../src/features/account/data';

describe('settings and policies', () => {
  it('names signed-in devices, the app first', () => {
    expect(deviceKind('enhakkore-app/1.0.0 (android)')).toBe('app');
    expect(deviceKind('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)')).toBe('iphone');
    expect(deviceKind('Mozilla/5.0 (Linux; Android 14)')).toBe('android');
    expect(deviceKind(null)).toBe('unknown');
  });

  it('groups every policy once, in the website order', () => {
    const groups = legalGroups();
    expect(groups.flatMap((g) => g.pages).length).toBe(LEGAL_PAGES.length);
    expect(groups[0]!.group).toBe(LEGAL_PAGES[0]!.group);
    expect(legalPage('terms')?.title).toBeTruthy();
    expect(legalPage('nope')).toBeNull();
  });

  it('opens Settings and the Policy Centre as app screens', () => {
    const items = menuFor(null).flatMap((g) => g.items);
    expect(items.find((i) => i.key === 'settings')?.app).toBe('/account/settings');
    expect(items.find((i) => i.key === 'legal')?.app).toBe('/legal');
    expect(appRouteFor('https://theenhakkore.com/legal/privacy')).toBe('/legal/privacy');
    expect(appRouteFor('https://theenhakkore.com/account/settings')).toBe('/account/settings');
  });
});
