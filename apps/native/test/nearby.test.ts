import type { NearbyState } from '@enhakkore/api-client';
import { bandKey, detectEveryMs, positionToSend, radiusKey, shouldDetect, statusOf } from '@/features/nearby/data';
import { i18n, initI18n } from '@/core/i18n';

const state = (settings: Partial<NearbyState['settings']> = {}, extra: Partial<NearbyState> = {}): NearbyState => ({
  config: { enabled: true, autoDetect: true, manualDiscovery: true, cards: true, push: false, radiusChoices: [250, 500, 1000], freshnessSec: 300, minUpdateIntervalSec: 20 },
  consentVersion: 'v',
  eligible: true,
  reason: null,
  settings: { status: 'ACTIVE', invisible: false, autoDetect: true, radiusM: 500, notify: true, sharedInterestAlerts: true, showPhoto: true, showUsername: true, showInterests: true, consentedAt: '2026-12-09T00:00:00Z', locationPermission: 'GRANTED', updatedAt: null, ...settings },
  location: { updatedAt: '2026-12-09T00:00:00Z', expiresAt: '2026-12-09T00:05:00Z' },
  matches: [],
  ...extra,
});

describe('Nearby', () => {
  test('status follows the same order as the website', () => {
    expect(statusOf(undefined, false)).toBe('loading');
    expect(statusOf(state({ status: 'OFF' }), false)).toBe('off');
    expect(statusOf(state({ status: 'PAUSED' }), false)).toBe('paused');
    expect(statusOf(state({ invisible: true }), false)).toBe('invisible');
    expect(statusOf(state(), true)).toBe('needsLocation');
    expect(statusOf(state({}, { location: null }), false)).toBe('needsLocation');
    expect(statusOf(state(), false)).toBe('active');
  });

  test('automatic detection only when on, visible, eligible, allowed and chosen', () => {
    expect(shouldDetect(state(), true)).toBe(true);
    expect(shouldDetect(state(), false)).toBe(false);
    expect(shouldDetect(state({ autoDetect: false }), true)).toBe(false);
    expect(shouldDetect(state({ invisible: true }), true)).toBe(false);
    expect(shouldDetect(state({ status: 'PAUSED' }), true)).toBe(false);
    expect(shouldDetect(state({}, { eligible: false }), true)).toBe(false);
    expect(shouldDetect(state({}, { config: { ...state().config, enabled: false } }), true)).toBe(false);
  });

  test('never checks more than once a minute', () => {
    expect(detectEveryMs(state())).toBe(60_000);
    expect(detectEveryMs(state({}, { config: { ...state().config, minUpdateIntervalSec: 120 } }))).toBe(120_000);
  });

  test('a broken (0, 0) reading is not sent; accuracy is rounded and bounded', () => {
    expect(positionToSend({ latitude: 0, longitude: 0, accuracy: 5 })).toBeNull();
    expect(positionToSend({ latitude: -3.37, longitude: 36.68, accuracy: 12.6 })).toEqual({ lat: -3.37, lng: 36.68, accuracy: 13 });
    expect(positionToSend({ latitude: -3.37, longitude: 36.68, accuracy: null })!.accuracy).toBe(1000);
  });

  test('bands are labels only; unknown bands read as Nearby', async () => {
    await initI18n('en');
    expect(i18n.t(bandKey('LT250'))).toBe('Within 250 m');
    expect(i18n.t(bandKey('SOMETHING'))).toBe('Nearby');
    expect(radiusKey(1000)).toBe('nearby.band.LT1000');
    // 2 km is the under-16 Nearby distance (age-safety policy).
    expect(radiusKey(2000)).toBe('nearby.band.LT2000');
    expect(radiusKey(5000)).toBeNull();
  });
});
