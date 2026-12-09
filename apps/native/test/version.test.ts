import { compareVersions, needsUpdate } from '@/core/config/version';

describe('version checks', () => {
  it('compares versions number by number', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('0.1.0', '0.2.0')).toBeLessThan(0);
  });
  it('requires an update only when below the minimum', () => {
    expect(needsUpdate('0.1.0', '0.2.0')).toBe(true);
    expect(needsUpdate('0.2.0', '0.2.0')).toBe(false);
    expect(needsUpdate('0.1.0', undefined)).toBe(false);
    expect(needsUpdate('0.1.0', '0.0.0')).toBe(false);
  });
});
