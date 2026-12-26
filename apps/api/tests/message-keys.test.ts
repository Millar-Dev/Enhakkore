import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import {
  KeyConfigError,
  UNREADABLE_MESSAGE,
  decryptText,
  decryptTotpSecret,
  encryptText,
  isSealed,
  loadKeyRing,
  resetKeyRing,
  tryDecryptText,
} from '../src/lib/crypto';
import { prisma } from '../src/lib/prisma';
import { totpCode } from '../src/lib/totp';
import { missingLegacyKeys, reencryptStoredValues } from '../src/services/messageKeys';
import { detailsWithEvidence, readEvidence } from '../src/services/reports';
import { startApi, type Api } from './helpers';

/**
 * Message-encryption key ring (owner decision 4B, development only). Keys here are random
 * test keys made in this process; no real key is used or printed.
 * docs/MESSAGE-ENCRYPTION-KEY-PLAN.md, section 2, item 7.
 */
const k = () => randomBytes(32).toString('base64');
const K1 = k();
const K2 = k();
const LEGACY = k();
const JWT = 'test-only-secret';

/** Runs `fn` with these variables set (and only these of the key variables), then puts things back. */
async function withKeys<T>(vars: Record<string, string | undefined>, fn: () => T | Promise<T>): Promise<T> {
  const names = ['MESSAGE_KEYS', 'MESSAGE_KEY_LEGACY_V1', 'TOTP_KEY_LEGACY', 'MESSAGE_ENCRYPTION_KEY'];
  const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  for (const n of names) {
    if (vars[n] === undefined) delete process.env[n];
    else process.env[n] = vars[n];
  }
  resetKeyRing();
  try {
    return await fn();
  } finally {
    for (const n of names) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
    resetKeyRing();
  }
}

describe('key ring: values', () => {
  test('the first key encrypts with a v2 label; every listed key decrypts', async () => {
    const onK1 = await withKeys({ MESSAGE_KEYS: `k1:${K1}` }, () => encryptText('habari rafiki'));
    assert.match(onK1, /^v2:k1:/);
    const onK2 = await withKeys({ MESSAGE_KEYS: `k2:${K2},k1:${K1}` }, () => {
      assert.equal(decryptText(onK1), 'habari rafiki', 'an older key still decrypts');
      return encryptText('second');
    });
    assert.match(onK2, /^v2:k2:/, 'the first listed key encrypts');
    await withKeys({ MESSAGE_KEYS: `k2:${K2},k1:${K1}` }, () => assert.equal(decryptText(onK2), 'second'));
  });

  test('old v1 values still read: with the explicit legacy key, and in development with the derived key', async () => {
    const v1 = await withKeys({ MESSAGE_KEY_LEGACY_V1: LEGACY }, () => encryptText('before the ring'));
    assert.match(v1, /^v1:/, 'without MESSAGE_KEYS development writes the old format');
    await withKeys({ MESSAGE_KEYS: `k1:${K1}`, MESSAGE_KEY_LEGACY_V1: LEGACY }, () => assert.equal(decryptText(v1), 'before the ring'));
    // Development data written before this change (key derived from JWT_SECRET) stays readable.
    const derived = await withKeys({}, () => encryptText('dev data'));
    await withKeys({ MESSAGE_KEYS: `k1:${K1}` }, () => assert.equal(decryptText(derived), 'dev data'));
  });

  test('a value on a removed key, or a damaged value, reads as the placeholder, not a crash', async () => {
    const onK2 = await withKeys({ MESSAGE_KEYS: `k2:${K2}` }, () => encryptText('gone'));
    await withKeys({ MESSAGE_KEYS: `k1:${K1}` }, () => {
      assert.equal(decryptText(onK2), UNREADABLE_MESSAGE);
      assert.equal(tryDecryptText(onK2), null);
      assert.equal(decryptText(onK2.slice(0, -3) + 'AAA'), UNREADABLE_MESSAGE);
      assert.equal(decryptText('v2:k1:not:a:value'), UNREADABLE_MESSAGE);
      assert.equal(decryptText('plain text'), 'plain text', 'unencrypted text passes through');
    });
  });

  test('the label is authenticated: a value cannot be relabelled to another key id or kind', async () => {
    await withKeys({ MESSAGE_KEYS: `k1:${K1},k9:${K1}` }, () => {
      const sealed = encryptText('bound');
      assert.equal(tryDecryptText(sealed.replace(/^v2:k1:/, 'v2:k9:')), null, 'same key bytes, different id: refused');
    });
  });

  test('report evidence sealed on the ring opens on the audited screen', async () => {
    await withKeys({ MESSAGE_KEYS: `k1:${K1}` }, () => {
      const details = detailsWithEvidence('Abuse', { id: 'm', conversationId: 'c', authorId: 'u', kind: 'TEXT', body: 'proof', attachments: [], createdAt: new Date(0).toISOString() } as never);
      assert.match(details, /\[evidence:v2:k1:/);
      assert.equal(readEvidence(details)?.body, 'proof');
    });
  });
});

describe('key ring: start-up check', () => {
  const refuses = (vars: Record<string, string>, production: boolean, pattern: RegExp) => {
    let error: unknown;
    try {
      loadKeyRing(vars, production, JWT);
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof KeyConfigError, `expected a refusal for ${Object.keys(vars).join(',') || 'nothing set'}`);
    assert.match(error.message, pattern);
    for (const value of Object.values(vars)) for (const part of value.split(/[,:]/)) if (part.length > 20) assert.ok(!error.message.includes(part), 'the error never shows a key');
  };

  test('production refuses a missing ring; development does not', () => {
    refuses({}, true, /MESSAGE_KEYS is not set/);
    const dev = loadKeyRing({}, false, JWT);
    assert.equal(dev.current, null);
    assert.ok(dev.legacyMessages && dev.legacyTotp, 'development keeps the keys used until now');
  });

  test('a wrong-length key, a bad id or a duplicate id is refused everywhere', () => {
    for (const production of [true, false]) {
      refuses({ MESSAGE_KEYS: `k1:${randomBytes(16).toString('base64')}` }, production, /not a 32-byte key/);
      refuses({ MESSAGE_KEYS: `k1:not base64!` }, production, /not a 32-byte key/);
      refuses({ MESSAGE_KEYS: `:${K1}` }, production, /no valid id/);
      refuses({ MESSAGE_KEYS: `bad id:${K1}` }, production, /no valid id/);
      refuses({ MESSAGE_KEYS: `k1:${K1},k1:${K2}` }, production, /repeats the id "k1"/);
      refuses({ MESSAGE_KEYS: `k1:${K1}`, MESSAGE_KEY_LEGACY_V1: 'short' }, production, /MESSAGE_KEY_LEGACY_V1 is not a 32-byte key/);
      refuses({ MESSAGE_KEYS: `k1:${K1}`, TOTP_KEY_LEGACY: randomBytes(31).toString('base64') }, production, /TOTP_KEY_LEGACY is not a 32-byte key/);
    }
    // A mistyped old key is no longer ignored silently (plan, risk 2).
    refuses({ MESSAGE_ENCRYPTION_KEY: 'typo' }, false, /MESSAGE_ENCRYPTION_KEY is not a 32-byte key/);
  });

  test('production never derives a key from JWT_SECRET', () => {
    const ring = loadKeyRing({ MESSAGE_KEYS: `k1:${K1}`, MESSAGE_ENCRYPTION_KEY: LEGACY }, true, JWT);
    assert.equal(ring.legacyMessages, null, 'MESSAGE_ENCRYPTION_KEY is not read in production; MESSAGE_KEY_LEGACY_V1 must be set');
    assert.equal(ring.legacyTotp, null);
    assert.equal(ring.current?.id, 'k1');
  });
});

describe('re-encryption job (test database only)', () => {
  let api: Api;
  before(async () => {
    api = await startApi();
  });
  after(async () => {
    await api.close();
  });

  /** A conversation with v1 messages written the old way (development, no ring). */
  async function oldConversation(prefix: string) {
    const a = await api.register(`${prefix}-a`);
    const b = await api.register(`${prefix}-b`);
    const conversation = await prisma.conversation.create({
      data: { kind: 'DIRECT', title: 'Private conversation', directKey: [a.id, b.id].sort().join(':'), requestStatus: 'ACCEPTED', requestedById: a.id, members: { create: [{ userId: a.id }, { userId: b.id }] } },
    });
    const texts = ['first', 'second', 'third'];
    const ids: string[] = [];
    await withKeys({}, async () => {
      for (const text of texts) {
        const row = await prisma.message.create({
          data: { conversationId: conversation.id, userId: a.id, kind: 'TEXT', encrypted: true, body: encryptText(text), attachments: encryptText(JSON.stringify([{ url: '/u/x.jpg' }])) },
        });
        ids.push(row.id);
      }
    });
    return { a, b, conversation, ids, texts };
  }

  test('dry run counts only; the run moves values to the current key; a second run changes nothing', async () => {
    const { ids, texts } = await oldConversation('rk-run');
    const limitTo = { message: ids, report: [], user: [] };
    await withKeys({ MESSAGE_KEYS: `k1:${K1}` }, async () => {
      const before = await prisma.message.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } });
      const dry = await reencryptStoredValues({ dryRun: true, limitTo });
      assert.deepEqual(dry, { byKey: { v1: 6 }, unreadable: 0, reencrypted: 0, skippedChanged: 0 });
      const unchanged = await prisma.message.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } });
      assert.deepEqual(unchanged.map((m) => m.body), before.map((m) => m.body), 'a dry run writes nothing');

      const run = await reencryptStoredValues({ dryRun: false, limitTo });
      assert.equal(run.reencrypted, 3, 'three rows, body and attachments each');
      const rows = await prisma.message.findMany({ where: { id: { in: ids } }, orderBy: { createdAt: 'asc' } });
      assert.ok(rows.every((m) => m.body.startsWith('v2:k1:') && m.attachments.startsWith('v2:k1:')));
      assert.deepEqual(rows.map((m) => decryptText(m.body)), texts, 'the same text, now on k1');
      assert.equal(JSON.parse(decryptText(rows[0]!.attachments))[0].url, '/u/x.jpg');

      const again = await reencryptStoredValues({ dryRun: false, limitTo });
      assert.deepEqual(again, { byKey: { 'v2:k1': 6 }, unreadable: 0, reencrypted: 0, skippedChanged: 0 }, 'idempotent');
    });
  });

  test('the members still read the conversation through the API after the run', async () => {
    const { a, conversation, ids, texts } = await oldConversation('rk-api');
    await withKeys({ MESSAGE_KEYS: `k1:${K1}` }, async () => {
      await reencryptStoredValues({ dryRun: false, limitTo: { message: ids, report: [], user: [] } });
      const res = await api.request('GET', `/messages/${conversation.id}`, { token: a.token });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const bodies = (res.body.items as { body: string }[]).map((m) => m.body);
      for (const text of texts) assert.ok(bodies.includes(text), `"${text}" reads`);
    });
  });

  test('a row changed between reading and writing is skipped, not overwritten, and moved next time', async () => {
    const { ids } = await oldConversation('rk-race');
    const limitTo = { message: ids, report: [], user: [] };
    await withKeys({ MESSAGE_KEYS: `k1:${K1}` }, async () => {
      const run = await reencryptStoredValues({
        dryRun: false,
        limitTo,
        beforeWrite: async (table, batch) => {
          // A member edits (here: unsends) one message while the job is between read and write.
          if (table === 'message') await prisma.message.update({ where: { id: batch[0]! }, data: { body: encryptText('edited meanwhile') } });
        },
      });
      assert.equal(run.skippedChanged, 1);
      assert.equal(run.reencrypted, 2);
      const edited = await prisma.message.findUniqueOrThrow({ where: { id: ids[0]! } });
      assert.equal(decryptText(edited.body), 'edited meanwhile', 'the newer change was kept');
      const next = await reencryptStoredValues({ dryRun: false, limitTo });
      assert.equal(next.reencrypted, 1, 'the skipped row moves on the next run');
    });
  });

  test('a value no key opens is counted and never rewritten', async () => {
    const { ids } = await oldConversation('rk-bad');
    const limitTo = { message: ids, report: [], user: [] };
    // Production-like: no legacy key, so the v1 values cannot be opened.
    await withKeys({ MESSAGE_KEYS: `k1:${K1}`, MESSAGE_KEY_LEGACY_V1: LEGACY }, async () => {
      const before = await prisma.message.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } });
      const run = await reencryptStoredValues({ dryRun: false, limitTo });
      assert.equal(run.unreadable, 6, 'written with the derived key, not LEGACY: none opens');
      assert.equal(run.reencrypted, 0);
      const after = await prisma.message.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } });
      assert.deepEqual(after.map((m) => m.body), before.map((m) => m.body));
    });
  });

  test('authenticator sign-in works before and after its secret is re-encrypted', async () => {
    const m = await api.register('rk-totp');
    const login = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123' } });
    const token = login.body.token as string;
    const setup = await api.request('POST', '/auth/2fa/setup', { token, body: {} });
    assert.equal(setup.status, 200, JSON.stringify(setup.body));
    const secret = setup.body.secret as string;
    const now = Date.now();
    const enable = await api.request('POST', '/auth/2fa/enable', { token, body: { code: totpCode(secret, now - 30_000) } });
    assert.equal(enable.status, 200, JSON.stringify(enable.body));
    const stored = (await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).totpSecret!;
    assert.ok(!stored.startsWith('t2:'), 'written the old way before the ring');

    await withKeys({ MESSAGE_KEYS: `k1:${K1}` }, async () => {
      const run = await reencryptStoredValues({ dryRun: false, limitTo: { message: [], report: [], user: [m.id] } });
      assert.equal(run.reencrypted, 1);
      const moved = (await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).totpSecret!;
      assert.match(moved, /^t2:k1:/);
      assert.equal(decryptTotpSecret(moved), secret);
      const signIn = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', code: totpCode(secret, now) } });
      assert.equal(signIn.status, 200, JSON.stringify(signIn.body));
      assert.ok(signIn.body.token, 'signed in with the authenticator code after re-encryption');
    });
  });

  test('production start-up check: old values without their legacy key are named, never shown', async () => {
    await oldConversation('rk-start');
    await withKeys({ MESSAGE_KEYS: `k1:${K1}` }, async () => {
      // Production's ring has no legacy keys unless they are set explicitly.
      const problems = await missingLegacyKeys(loadKeyRing({ MESSAGE_KEYS: `k1:${K1}` }, true, JWT));
      assert.ok(problems.some((p) => /MESSAGE_KEY_LEGACY_V1 is not set/.test(p)));
      assert.ok(problems.every((p) => !p.includes(K1)));
    });
  });

  test('values are labelled so nothing else is mistaken for one', () => {
    assert.equal(isSealed('v2:k1:a:b:c'), true);
    assert.equal(isSealed('v1:a:b:c'), true);
    assert.equal(isSealed('hello v2:'), false);
  });
});
