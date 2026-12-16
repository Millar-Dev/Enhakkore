import { appRouteFor, LEGAL_PAGES } from '@enhakkore/shared';
import { deviceKind, legalGroups, legalPage, versionLabel } from '../src/features/settings/data';
import { menuFor } from '../src/features/account/data';
import { buildName } from '../src/core/config/env';

describe('settings and policies', () => {
  it('names signed-in devices, the app first', () => {
    expect(deviceKind('enhakkore-app/1.0.0 (android)')).toBe('app');
    expect(deviceKind('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)')).toBe('iphone');
    expect(deviceKind('Mozilla/5.0 (Linux; Android 14)')).toBe('android');
    expect(deviceKind(null)).toBe('unknown');
  });

  it('shows the version, and which preview build it is when the build machine named it', () => {
    const en = require('../src/core/i18n/locales/en.json').settings as Record<string, string>;
    const tr = (key: string, values: Record<string, string>) =>
      en[key.replace('settings.', '')]!.replace(/{{(\w+)}}/g, (_: string, name: string) => values[name] ?? '');
    expect(versionLabel(tr, '0.1.0', '58 (dd0a9bb)')).toBe('Enhakkore 0.1.0 · build 58 (dd0a9bb)');
    expect(versionLabel(tr, '0.1.0', null)).toBe('Enhakkore 0.1.0');
    // What the build machine may hand over: only a real name is shown.
    expect(buildName('58 (dd0a9bb)')).toBe('58 (dd0a9bb)');
    expect(buildName({})).toBeNull();
    expect(buildName('  ')).toBeNull();
    expect(buildName(undefined)).toBeNull();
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
