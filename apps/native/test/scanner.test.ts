import { createHash } from 'node:crypto';
import type { OfflineBundle } from '@enhakkore/api-client';
import { memoryStore, setStoreForTests } from '@/core/storage/store';
import { bundleUsable, isRepeat, offlineCheck, saveQueue, savedQueue, toBase64Url, toneForResult } from '../src/features/scanner/logic';

// The server's own hash (apps/api/src/services/passes.ts hashToken), so the phone's matches it.
const serverHash = (token: string, salt: string) => createHash('sha256').update(`${salt}:${token}`).digest('base64url');
const phoneHash = async (token: string, salt: string) => toBase64Url(createHash('sha256').update(`${salt}:${token}`).digest('base64'));

const bundle: OfflineBundle = {
  listingType: 'EVENT',
  listingId: 'evt_12345',
  salt: 'salt-abc',
  issuedAt: '2026-12-12T08:00:00.000Z',
  expiresAt: '2026-12-12T20:00:00.000Z',
  signature: 'sig',
  entries: [
    { h: serverHash('tok-valid', 'salt-abc'), ref: 'PASS-AAAA1111', name: 'Asha M.', status: 'VALID' },
    { h: serverHash('tok-in', 'salt-abc'), ref: 'PASS-BBBB2222', name: 'Juma K.', status: 'CHECKED_IN' },
    { h: serverHash('tok-off', 'salt-abc'), ref: 'PASS-CCCC3333', name: 'Neema T.', status: 'CANCELLED' },
    { h: serverHash('tok-old', 'salt-abc'), ref: 'PASS-DDDD4444', name: 'Baraka L.', status: 'EXPIRED' },
  ],
};

describe('offlineCheck', () => {
  it('matches a QR by the same hash the server stores', async () => {
    expect(await phoneHash('tok-valid', 'salt-abc')).toBe(serverHash('tok-valid', 'salt-abc'));
    const out = await offlineCheck('ENH1.tok-valid', bundle, [], phoneHash);
    expect(out.result).toBe('VALID');
    expect(out.entry?.name).toBe('Asha M.');
  });

  it('gives the pass state for checked-in, cancelled and expired passes', async () => {
    expect((await offlineCheck('ENH1.tok-in', bundle, [], phoneHash)).result).toBe('ALREADY_CHECKED_IN');
    expect((await offlineCheck('ENH1.tok-off', bundle, [], phoneHash)).result).toBe('CANCELLED');
    expect((await offlineCheck('ENH1.tok-old', bundle, [], phoneHash)).result).toBe('EXPIRED');
  });

  it('does not admit the same QR twice from this phone', async () => {
    const queue = [{ code: 'ENH1.tok-valid', scannedAt: '2026-12-12T09:00:00.000Z' }];
    expect((await offlineCheck('ENH1.tok-valid', bundle, queue, phoneHash)).result).toBe('ALREADY_CHECKED_IN');
  });

  it('asks for identity on a typed reference, in any case', async () => {
    const out = await offlineCheck(' pass-aaaa1111 ', bundle, [], phoneHash);
    expect(out.result).toBe('REVIEW');
    expect(out.entry?.ref).toBe('PASS-AAAA1111');
  });

  it('reads an unknown code as not found', async () => {
    expect(await offlineCheck('ENH1.someone-else', bundle, [], phoneHash)).toEqual({ result: 'NOT_FOUND', entry: null });
    expect((await offlineCheck('PASS-ZZZZ9999', bundle, [], phoneHash)).result).toBe('NOT_FOUND');
  });
});

describe('scanner helpers', () => {
  it('uses an offline list only until it expires', () => {
    expect(bundleUsable(bundle, Date.parse('2026-12-12T19:59:00Z'))).toBe(true);
    expect(bundleUsable(bundle, Date.parse('2026-12-12T20:01:00Z'))).toBe(false);
    expect(bundleUsable(null)).toBe(false);
  });

  it('ignores the same QR held in front of the camera', () => {
    expect(isRepeat({ code: 'A', at: 1000 }, 'A', 3000)).toBe(true);
    expect(isRepeat({ code: 'A', at: 1000 }, 'A', 6000)).toBe(false);
    expect(isRepeat({ code: 'A', at: 1000 }, 'B', 1500)).toBe(false);
    expect(isRepeat(null, 'A', 1000)).toBe(false);
  });

  it('colours results as the website does', () => {
    expect(toneForResult('VALID')).toBe('success');
    expect(toneForResult('REVIEW')).toBe('warning');
    expect(toneForResult('ALREADY_CHECKED_IN')).toBe('warning');
    expect(toneForResult('NOT_FOUND')).toBe('danger');
    expect(toneForResult('CANCELLED')).toBe('danger');
  });

  it('keeps the waiting check-ins per listing on the phone', () => {
    setStoreForTests(memoryStore());
    const a = { type: 'EVENT' as const, id: 'evt_1' };
    const b = { type: 'EVENT' as const, id: 'evt_2' };
    saveQueue(a, [{ code: 'ENH1.x', scannedAt: '2026-12-12T09:00:00.000Z' }]);
    expect(savedQueue(a)).toHaveLength(1);
    expect(savedQueue(b)).toEqual([]);
    saveQueue(a, []);
    expect(savedQueue(a)).toEqual([]);
  });
});
