import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ACCOUNTS, type Api, prisma, startApi, waitFor } from './helpers';
import { testOutbox } from '../src/services/email';

/**
 * R14: reset by 6-digit code, "keep me signed in", interests saved after sign-up,
 * and demo events that cannot be registered for.
 */
let api: Api;
before(async () => {
  api = await startApi();
});
after(async () => {
  await api.close();
});
beforeEach(() => {
  testOutbox.length = 0;
});

async function codeFor(email: string) {
  const r = await api.request('POST', '/auth/forgot-password', { body: { email } });
  assert.equal(r.status, 200);
  assert.equal(typeof r.body.emailConnected, 'boolean', 'the page is told whether emails can arrive at all');
  const mail = await waitFor(() => testOutbox.find((m) => m.to === email));
  const code = mail.text.match(/Your code: (\d{6})/)?.[1];
  assert.ok(code, 'the email carries a 6-digit code');
  assert.match(mail.subject, new RegExp(code!));
  return code!;
}

describe('reset by code', () => {
  test('the right code sets the new password and signs in; the code works once; the old password stops working', async () => {
    const user = await api.register('coder');
    const code = await codeFor(user.email);
    const stored = await prisma.passwordResetToken.findFirstOrThrow({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } });
    assert.ok(stored.codeHash && !stored.codeHash.includes(code), 'only a hash of the code is stored');
    const done = await api.request('POST', '/auth/reset-password/code', { body: { email: user.email, code, password: 'BrandNew-456' } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.ok(done.body.token);
    const again = await api.request('POST', '/auth/reset-password/code', { body: { email: user.email, code, password: 'Another-789' } });
    assert.equal(again.status, 422);
    assert.equal((await api.request('POST', '/auth/login', { body: { email: user.email, password: 'TestPass-123' } })).status, 401);
    assert.equal((await api.request('POST', '/auth/login', { body: { email: user.email, password: 'BrandNew-456' } })).status, 200);
  });

  test('five wrong codes retire it; another account’s code never works', async () => {
    const a = await api.register('codea');
    const b = await api.register('codeb');
    const codeA = await codeFor(a.email);
    const codeB = await codeFor(b.email);
    if (codeA !== codeB) {
      const cross = await api.request('POST', '/auth/reset-password/code', { body: { email: a.email, code: codeB, password: 'Cross-12345' } });
      assert.equal(cross.status, 422);
    }
    const wrong = codeA === '000000' ? '111111' : '000000';
    let last;
    for (let i = 0; i < 5; i += 1) last = await api.request('POST', '/auth/reset-password/code', { body: { email: a.email, code: wrong, password: 'Guess-12345' } });
    assert.equal(last!.body.error.code, 'reset_code_locked');
    const right = await api.request('POST', '/auth/reset-password/code', { body: { email: a.email, code: codeA, password: 'Right-12345' } });
    assert.equal(right.status, 422, 'after too many tries even the right code is refused');
    const unknown = await api.request('POST', '/auth/reset-password/code', { body: { email: 'nobody@test.local', code: '123456', password: 'Whatever-123' } });
    assert.equal(unknown.status, 422);
    assert.equal(unknown.body.error.code, 'reset_code_invalid', 'no hint about whether the address exists');
  });
});

describe('keep me signed in', () => {
  test('members get a 90-day session when remembered, the standard one otherwise; team accounts never get the long one', async () => {
    const m = await api.register('remember');
    const long = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', remember: true } });
    const short = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', remember: false } });
    const days = async (token: string) => {
      const sid = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).sid as string;
      const s = await prisma.session.findUniqueOrThrow({ where: { id: sid } });
      return Math.round((s.expiresAt.getTime() - s.createdAt.getTime()) / 86_400_000);
    };
    assert.equal(await days(long.body.token), 90);
    assert.ok((await days(short.body.token)) <= 7);
    // The login default is remember = true, so this is the long-session case for a team account.
    const adminToken = await api.login(ACCOUNTS.admin);
    assert.ok((await days(adminToken)) <= 7, 'admins keep the short session');
  });
});

describe('interests after sign-up', () => {
  test('a new account has no interests until the member chooses them', async () => {
    const m = await api.register('picker');
    const before = await api.request('GET', '/auth/session', { token: m.token });
    assert.deepEqual(before.body.user.interests, []);
    const saved = await api.request('PATCH', '/me', { token: m.token, body: { interests: ['Travel', 'Gaming', 'Football'] } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const afterSave = await api.request('GET', '/auth/session', { token: m.token });
    assert.deepEqual(afterSave.body.user.interests, ['Travel', 'Gaming', 'Football']);
  });
});

describe('demo events', () => {
  test('demo events are listed, labelled and cannot be registered for', async () => {
    // Every page: other test files add upcoming events, which can push a demo event past the first 60.
    const items: { slug: string; isDemo: boolean; title: string }[] = [];
    for (let page = 1, pages = 1; page <= pages; page += 1) {
      const list = await api.request('GET', `/public/events?pageSize=60&page=${page}`);
      assert.equal(list.status, 200, JSON.stringify(list.body));
      items.push(...list.body.items);
      pages = list.body.totalPages;
    }
    const demos = items.filter((e) => e.slug.startsWith('demo-'));
    assert.ok(demos.length >= 8, `found ${demos.length}`);
    assert.ok(demos.every((e: { isDemo: boolean; title: string }) => e.isDemo && /\(demo\)/.test(e.title)));
    const m = await api.register('demoreg');
    const r = await api.request('POST', `/community/events/${demos[0].slug}/register`, { token: m.token, body: { quantity: 1, acceptedTerms: true, country: 'Tanzania' } });
    assert.notEqual(r.status, 201, 'nobody can register for a demo event');
  });
});
