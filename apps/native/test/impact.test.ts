import type { ImpactProject } from '@enhakkore/api-client';
import { router } from 'expo-router';
import { Linking } from 'react-native';
import { appRouteFor } from '@enhakkore/shared';
import { absolute, donateUrl, donationAccounts, fundingOf, isWsc, monthYear, openDonate, splitProjects } from '../src/features/impact/data';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const base: ImpactProject = {
  id: '1', slug: 'mkuranga', title: 'Mkuranga outreach', category: 'COMMUNITY', status: 'COMPLETED', summary: 's', description: 'd',
  beneficiaryGroup: null, location: 'Mkuranga', partnerName: 'WSC — We Save Children', partnerNote: null, heroImage: '/impact/mkuranga/cover.webp',
  gallery: [], videoUrl: null, beneficiaries: null, startedAt: null, completedAt: '2026-03-14T00:00:00.000Z',
};

describe('impact data', () => {
  it('splits current and completed projects, keeping order', () => {
    const list = [base, { ...base, slug: 'a', status: 'ACTIVE' }, { ...base, slug: 'b', status: 'PAUSED' }];
    const { current, completed } = splitProjects(list);
    expect(current.map((p) => p.slug)).toEqual(['a', 'b']);
    expect(completed.map((p) => p.slug)).toEqual(['mkuranga']);
  });

  it('makes website paths absolute and leaves full addresses alone', () => {
    expect(absolute('/impact/x.webp')).toBe('https://www.theenhakkore.com/impact/x.webp');
    expect(absolute('https://res.cloudinary.com/x.jpg')).toBe('https://res.cloudinary.com/x.jpg');
    expect(absolute('')).toBeNull();
  });

  it('shows funding only when the API sends it', () => {
    expect(fundingOf(base)).toBeNull();
    const f = fundingOf({ ...base, funding: { goal: 1000000, raised: 250000, currency: 'TZS', contributors: 3 } });
    expect(f?.percent).toBe(25);
    expect(f?.goal).toBeTruthy();
    expect(fundingOf({ ...base, funding: { goal: null, raised: 5, currency: 'TZS', contributors: 1 } })?.goal).toBeNull();
  });

  it('formats the completion month, recognises WSC, and builds the donate link', () => {
    expect(monthYear(base.completedAt!)).toBe('March 2026');
    expect(isWsc(base.partnerName)).toBe(true);
    expect(isWsc('Someone else')).toBe(false);
    expect(donateUrl('mkuranga')).toBe('https://www.theenhakkore.com/donate?project=mkuranga');
    expect(donateUrl()).toBe('https://www.theenhakkore.com/donate');
  });

  it('opens website impact links in the app', () => {
    expect(appRouteFor('https://theenhakkore.com/impact/mkuranga')).toBe('/impact/mkuranga');
  });
});

describe('donate and volunteer', () => {

  it('lists only the accounts marked for donations', () => {
    const acct = (id: string, scopes: string[]) => ({ id, name: id, kind: 'BANK', provider: null, accountName: null, accountNumber: null, extraDetails: null, instructions: null, referenceFormat: null, currencies: [], scopes, isDefault: false });
    const site = { settings: { contact: { numbers: [] }, whatsapp: {} }, paymentMethods: [acct('trip', ['TRIPS']), acct('give', ['DONATIONS', 'TRIPS'])] };
    expect(donationAccounts(site).map((a) => a.id)).toEqual(['give']);
    expect(donationAccounts(undefined)).toEqual([]);
  });

  it('shows donation details in the app on Android and opens the website on iPhone', () => {
    openDonate('mkuranga', 'android');
    expect(router.push).toHaveBeenCalledWith('/impact/donate?project=mkuranga');
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    openDonate('mkuranga', 'ios');
    expect(open).toHaveBeenCalledWith('https://www.theenhakkore.com/donate?project=mkuranga');
  });
});
