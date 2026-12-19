import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ACCOUNTS, type Api, prisma, startApi, waitFor, invitationLinkFor } from './helpers';
import { testOutbox } from '../src/services/email';
import { totpCode } from '../src/lib/totp';
import { DUMMY_PASSWORD_HASH } from '../src/routes/auth';
import { MAX_CODE_ATTEMPTS, completePasswordResetWithCode } from '../src/services/passwordReset';
import { PASSWORD_COST } from '../src/lib/passwords';

/**
 * Security remediation: password reset vs two-factor (H-3), reset-code race
 * (M-14), TOTP replay (L-2), login timing (L-1), and privilege changes
 * (item 5, M-16, L-3).
 */
let api: Api;
let owner: string;
let ownerId: string;

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.admin } })).id;
});
after(async () => {
  await api.close();
});
beforeEach(() => {
  testOutbox.length = 0;
});

/** Forgets the last-used TOTP step, so a test can use more than one fresh code. */
async function forgetTotpStep(userId: string) {
  await prisma.platformSetting.deleteMany({ where: { key: `security.totp-last-step:${userId}` } });
}

/** A member with two-factor sign-in on. Returns their secret. */
async function memberWith2fa(prefix: string) {
  const m = await api.register(prefix);
  const setup = await api.request('POST', '/auth/2fa/setup', { token: m.token });
  assert.equal(setup.status, 200);
  const secret: string = setup.body.secret;
  assert.equal((await api.request('POST', '/auth/2fa/enable', { token: m.token, body: { code: totpCode(secret) } })).status, 200);
  await forgetTotpStep(m.id);
  return { ...m, secret };
}

async function resetEmail(email: string) {
  assert.equal((await api.request('POST', '/auth/forgot-password', { body: { email } })).status, 200);
  const mail = await waitFor(() => testOutbox.find((m) => m.to === email && /reset-password\?token=/.test(m.text)));
  const link = mail.text.match(/reset-password\?token=([^\s]+)/)?.[1];
  const code = mail.text.match(/Your code: (\d{6})/)?.[1];
  assert.ok(link && code);
  return { token: decodeURIComponent(link!), code: code! };
}

const sessionCount = (userId: string) => prisma.session.count({ where: { userId } });

describe('H-3: a password reset never gets past two-factor sign-in', () => {
  test('reset link: no code → refused, nothing consumed, no session; wrong code → refused; right code → works', async () => {
    const m = await memberWith2fa('reset2fa-link');
    const { token } = await resetEmail(m.email);
    const sessionsBefore = await sessionCount(m.id);

    const check = await api.request('POST', '/auth/reset-password/check', { body: { token } });
    assert.equal(check.body.twoFactor, true, 'the page knows to ask for the code');

    const noCode = await api.request('POST', '/auth/reset-password', { body: { token, password: 'Hijacked-123' } });
    assert.equal(noCode.status, 401);
    assert.equal(noCode.body.error.code, 'two_factor_required');
    assert.equal(noCode.body.token, undefined, 'no session token');

    const wrong = totpCode(m.secret) === '000000' ? '111111' : '000000';
    const bad = await api.request('POST', '/auth/reset-password', { body: { token, password: 'Hijacked-123', totpCode: wrong } });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error.code, 'two_factor_invalid');
    assert.equal(bad.body.token, undefined);

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    assert.ok(await bcrypt.compare('TestPass-123', stored.passwordHash), 'password unchanged after refused resets');
    assert.equal(await sessionCount(m.id), sessionsBefore, 'no session was created');
    const record = await prisma.passwordResetToken.findFirstOrThrow({ where: { userId: m.id }, orderBy: { createdAt: 'desc' } });
    assert.equal(record.usedAt, null, 'the link is still usable by its owner');

    const ok = await api.request('POST', '/auth/reset-password', { body: { token, password: 'Rightful-123', totpCode: totpCode(m.secret) } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(ok.body.token);
  });

  test('reset code: no authenticator code → refused with no session; right code → works', async () => {
    const m = await memberWith2fa('reset2fa-code');
    const { code } = await resetEmail(m.email);
    const sessionsBefore = await sessionCount(m.id);
    const noCode = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'Hijacked-123' } });
    assert.equal(noCode.status, 401);
    assert.equal(noCode.body.error.code, 'two_factor_required');
    assert.equal(noCode.body.token, undefined);
    assert.equal(await sessionCount(m.id), sessionsBefore);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    assert.ok(await bcrypt.compare('TestPass-123', stored.passwordHash));

    const ok = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'Rightful-123', totpCode: totpCode(m.secret) } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(ok.body.token);
  });

  test('wrong authenticator codes count against the reset attempt limit', async () => {
    const m = await memberWith2fa('reset2fa-limit');
    const { token } = await resetEmail(m.email);
    const wrong = totpCode(m.secret) === '000000' ? '111111' : '000000';
    for (let i = 0; i < MAX_CODE_ATTEMPTS; i += 1) {
      await api.request('POST', '/auth/reset-password', { body: { token, password: 'Guessing-123', totpCode: wrong } });
    }
    const right = await api.request('POST', '/auth/reset-password', { body: { token, password: 'Guessing-123', totpCode: totpCode(m.secret) } });
    assert.equal(right.status, 422, 'the link is retired after too many wrong codes');
  });

  test('accounts without two-factor still reset and sign in as before', async () => {
    const m = await api.register('reset-plain');
    const { code } = await resetEmail(m.email);
    const ok = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'Plain-12345' } });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.token);
  });
});

describe('L-2: an authenticator code works once', () => {
  test('the same code is refused the second time', async () => {
    const m = await memberWith2fa('totp-replay');
    const code = totpCode(m.secret);
    const first = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', code } });
    assert.equal(first.status, 200);
    const again = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', code } });
    assert.equal(again.status, 401);
    assert.equal(again.body.error.code, 'two_factor_invalid');
    // An earlier step is refused too.
    const earlier = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', code: totpCode(m.secret, Date.now() - 30_000) } });
    assert.equal(earlier.status, 401);
  });
});

describe('M-14: parallel reset-code guesses cannot exceed the limit', () => {
  test('20 wrong guesses at once: at most the limit are compared, then even the right code is refused', async () => {
    const m = await api.register('reset-race');
    const { code } = await resetEmail(m.email);
    const wrong = code === '000000' ? '111111' : '000000';
    const results = await Promise.all(Array.from({ length: 20 }, () => completePasswordResetWithCode(m.email, wrong, 'Guessing-123')));
    const compared = results.filter((r) => !r.ok && r.reason === 'invalid').length;
    assert.ok(compared <= MAX_CODE_ATTEMPTS - 1, `only ${MAX_CODE_ATTEMPTS - 1} plain "wrong" answers before locking (got ${compared})`);
    assert.ok(results.every((r) => !r.ok));
    const record = await prisma.passwordResetToken.findFirstOrThrow({ where: { userId: m.id }, orderBy: { createdAt: 'desc' } });
    assert.ok(record.attempts <= MAX_CODE_ATTEMPTS, `attempts stayed within the limit (${record.attempts})`);
    const right = await completePasswordResetWithCode(m.email, code, 'Right-12345');
    assert.equal(right.ok, false);
  });

  test('reset emails per account are capped per hour', async () => {
    const m = await api.register('reset-flood');
    // Five earlier emailed resets in the last hour (outside the one-minute cooldown).
    for (let i = 0; i < 5; i += 1) {
      await prisma.passwordResetToken.create({ data: { userId: m.id, tokenHash: `flood-${m.id}-${i}`, codeHash: 'x', expiresAt: new Date(Date.now() + 60_000), createdAt: new Date(Date.now() - (5 + i) * 60_000) } });
    }
    await api.request('POST', '/auth/forgot-password', { body: { email: m.email } });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(testOutbox.filter((mail) => mail.to === m.email).length, 0, 'no sixth email within the hour');
  });
});

describe('L-1: unknown emails cost the same bcrypt work', () => {
  test('the dummy hash is a real bcrypt hash at the normal cost, which nothing matches', async () => {
    assert.match(DUMMY_PASSWORD_HASH, /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/);
    assert.equal(bcrypt.getRounds(DUMMY_PASSWORD_HASH), PASSWORD_COST);
    assert.equal(await bcrypt.compare('anything', DUMMY_PASSWORD_HASH), false);
    const unknown = await api.request('POST', '/auth/login', { body: { email: 'nobody-at-all@test.local', password: 'Whatever-123' } });
    assert.equal(unknown.status, 401);
    assert.equal(unknown.body.error.message, 'That email and password do not match.');
  });
});

/* ------------------------------- Privileges ------------------------------- */

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const token = await api.login(email, await api.acceptInvite(invitationLinkFor(email)));
  return { id: created.body.id as string, email, token, roleId: role.id };
}

/** Makes a session look old, so only a step-up token counts as recent re-authentication. */
async function ageSession(token: string) {
  const sid = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).sid as string;
  await prisma.session.update({ where: { id: sid }, data: { createdAt: new Date(Date.now() - 60 * 60 * 1000) } });
}

describe('item 5: role, permission and status changes', () => {
  test('a member cannot change roles, staff or status, and PATCH /me ignores role fields', async () => {
    const m = await api.register('priv-member');
    const other = await api.register('priv-other');
    const role = await prisma.adminRole.findUniqueOrThrow({ where: { name: 'Finance Manager' } });
    for (const [method, path, body] of [
      ['POST', '/cc/people/staff', { email: m.email, roleId: role.id }],
      ['PATCH', `/cc/people/staff/${m.id}`, { roleId: role.id }],
      ['PATCH', `/cc/people/staff/${other.id}`, { roleId: role.id }],
      ['POST', '/cc/people/roles', { name: 'Mine', permissions: ['*'] }],
      ['POST', `/cc/people/members/${other.id}/status`, { status: 'SUSPENDED', reason: 'nope nope' }],
      ['POST', `/admin/users/${other.id}/status`, { status: 'SUSPENDED' }],
      ['POST', `/cc/people/people/${other.id}/password-link`, {}],
    ] as const) {
      const r = await api.request(method, path, { token: m.token, body });
      assert.equal(r.status, 403, `${method} ${path}`);
    }
    await api.request('PATCH', '/me', { token: m.token, body: { role: 'ADMIN', status: 'ACTIVE', adminRoleId: role.id, permissions: ['*'], totpEnabled: false } });
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    assert.equal(stored.role, 'TRAVELER');
    assert.equal(stored.adminRoleId, null);
  });

  test('the generic content editor cannot reach accounts, roles or sessions', async () => {
    for (const key of ['users', 'user', 'adminRoles', 'roles', 'sessions', 'passwordResetTokens']) {
      const r = await api.request('PATCH', `/cc/r/${key}/${ownerId}`, { token: owner, body: { role: 'TRAVELER' } });
      assert.ok(r.status === 404 || r.status === 400, `/cc/r/${key} → ${r.status}`);
    }
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: ownerId } })).role, 'ADMIN');
  });

  test('staff cannot suspend, reset or sign out the owner, nor act on staff with equal access', async () => {
    const a = await staffWith('ops-a', ['members.*', 'staff.*', 'security.*']);
    const b = await staffWith('ops-b', ['members.*', 'staff.*', 'security.*']);
    assert.equal((await api.request('POST', `/cc/people/members/${ownerId}/status`, { token: a.token, body: { status: 'SUSPENDED', reason: 'take over' } })).status, 403);
    assert.equal((await api.request('POST', `/cc/people/people/${ownerId}/password-link`, { token: a.token, body: {} })).status, 403);
    assert.equal((await api.request('POST', `/cc/people/security/users/${ownerId}/revoke-all`, { token: a.token })).status, 403);
    assert.equal((await api.request('POST', `/cc/people/people/${ownerId}/two-factor/reset`, { token: a.token, body: { reason: 'lost my phone really' } })).status, 403);
    // Equal access: refused.
    assert.equal((await api.request('POST', `/cc/people/members/${b.id}/status`, { token: a.token, body: { status: 'SUSPENDED', reason: 'peer fight' } })).status, 403);
    assert.equal((await api.request('POST', `/cc/people/security/users/${b.id}/revoke-all`, { token: a.token })).status, 403);
    // Own account: refused.
    assert.equal((await api.request('POST', `/cc/people/members/${a.id}/status`, { token: a.token, body: { status: 'SUSPENDED', reason: 'myself now' } })).status, 400);
    // Staff never change roles (owner only).
    assert.equal((await api.request('PATCH', `/cc/people/staff/${b.id}`, { token: a.token, body: { roleIds: [a.roleId] } })).status, 403);
    assert.equal((await api.request('PATCH', `/cc/people/staff/${a.id}`, { token: a.token, body: { roleIds: [a.roleId] } })).status, 403);
    assert.equal((await api.request('PATCH', `/cc/people/roles/${a.roleId}`, { token: a.token, body: { permissions: ['*'] } })).status, 403);
    // A wider role may act on a narrower one (with a recent sign-in).
    const lesser = await staffWith('ops-lesser', ['members.view']);
    const r = await api.request('POST', `/cc/people/members/${lesser.id}/status`, { token: a.token, body: { status: 'SUSPENDED', reason: 'out-ranked' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });

  test('the owner cannot change their own role or status; the last real owner cannot be suspended', async () => {
    assert.equal((await api.request('PATCH', `/cc/people/staff/${ownerId}`, { token: owner, body: { roleId: null } })).status, 403);
    assert.equal((await api.request('POST', `/admin/users/${ownerId}/status`, { token: owner, body: { status: 'SUSPENDED' } })).status, 400);
    assert.equal((await api.request('POST', `/cc/people/members/${ownerId}/status`, { token: owner, body: { status: 'SUSPENDED', reason: 'myself now' } })).status, 400);

    // The seeded owner is a demonstration account; make a real owner and ensure it is the only one.
    const others = await prisma.user.findMany({ where: { role: 'ADMIN', isDemo: false }, select: { id: true } });
    await prisma.user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { isDemo: true } });
    try {
      const real = await prisma.user.create({ data: { email: `real-owner-${Date.now()}@test.local`, name: 'Real Owner', role: 'ADMIN', passwordHash: 'x' } });
      const refused = await api.request('POST', `/admin/users/${real.id}/status`, { token: owner, body: { status: 'SUSPENDED' } });
      assert.equal(refused.status, 422);
      assert.equal(refused.body.error.code, 'last_admin');
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: real.id } })).status, 'ACTIVE');
      await prisma.user.delete({ where: { id: real.id } });
    } finally {
      await prisma.user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { isDemo: false } });
    }
  });
});

describe('M-16: password links go to the account holder, never to staff', () => {
  test('the response carries no link or token; the email goes to the member', async () => {
    const m = await api.register('pwlink');
    const r = await api.request('POST', `/cc/people/people/${m.id}/password-link`, { token: owner, body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const text = JSON.stringify(r.body);
    assert.ok(!/token=|reset-password|https?:\/\//.test(text), `no usable link in ${text}`);
    assert.equal(r.body.link, undefined);
    const mail = await waitFor(() => testOutbox.find((x) => x.to === m.email));
    const token = decodeURIComponent(mail.text.match(/reset-password\?token=([^\s]+)/)![1]!);
    assert.ok(!text.includes(token));
    const audit = await prisma.auditLog.findFirst({ where: { entityId: m.id, summary: { contains: 'password link' } } });
    assert.ok(audit?.sensitive);
  });
});

describe('L-3: sensitive changes need recent re-authentication', () => {
  test('an old session is refused until it steps up with the password', async () => {
    const login = await api.request('POST', '/auth/login', { body: { email: ACCOUNTS.admin, password: 'Enhakkore2026!' } });
    const token: string = login.body.token;
    await ageSession(token);
    const m = await api.register('stepup');
    const role = await prisma.adminRole.findUniqueOrThrow({ where: { name: 'Finance Manager' } });

    const cases = [
      ['POST', '/cc/people/roles', { name: `StepUp-${Date.now()}`, permissions: ['finance.view'] }],
      ['POST', '/cc/people/staff', { email: m.email, roleId: role.id }],
      ['POST', `/cc/people/people/${m.id}/password-link`, {}],
    ] as const;
    for (const [method, path, body] of cases) {
      const r = await api.request(method, path, { token, body });
      assert.equal(r.status, 403, `${method} ${path}`);
      assert.equal(r.body.error.code, 'reauth_required', `${method} ${path}`);
    }

    assert.equal((await api.request('POST', '/auth/reauth', { token, body: { password: 'wrong-password' } })).status, 400);
    const step = await api.request('POST', '/auth/reauth', { token, body: { password: 'Enhakkore2026!' } });
    assert.equal(step.status, 200);
    assert.ok(step.body.reauthToken);
    // A step-up token is not a session token.
    assert.equal((await api.request('GET', '/auth/session', { token: step.body.reauthToken })).status, 401);
    // Bound to its own session: another (old) session of the same owner cannot use it.
    const second = (await api.request('POST', '/auth/login', { body: { email: ACCOUNTS.admin, password: 'Enhakkore2026!' } })).body.token as string;
    await ageSession(second);
    const borrowed = await api.request('POST', '/cc/people/roles', { token: second, headers: { 'X-Reauth': step.body.reauthToken }, body: { name: `Borrowed-${Date.now()}`, permissions: [] } });
    assert.equal(borrowed.status, 403);
    // A forged header is ignored.
    assert.equal((await api.request('POST', '/cc/people/roles', { token, headers: { 'X-Reauth': 'forged.token.value' }, body: { name: `Forged-${Date.now()}`, permissions: [] } })).status, 403);

    const headers = { 'X-Reauth': step.body.reauthToken };
    for (const [method, path, body] of cases) {
      const r = await api.request(method, path, { token, body, headers });
      assert.ok([200, 201].includes(r.status), `${method} ${path} with step-up → ${r.status} ${JSON.stringify(r.body)}`);
    }
  });

  test('step-up on a two-factor account needs a fresh authenticator code', async () => {
    const m = await memberWith2fa('stepup-2fa');
    const login = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', code: totpCode(m.secret) } });
    assert.equal(login.status, 200);
    const noCode = await api.request('POST', '/auth/reauth', { token: login.body.token, body: { password: 'TestPass-123' } });
    assert.equal(noCode.status, 401);
    const reused = await api.request('POST', '/auth/reauth', { token: login.body.token, body: { password: 'TestPass-123', code: totpCode(m.secret) } });
    assert.equal(reused.status, 401, 'the sign-in code cannot be replayed for step-up');
  });

  test('owner-assisted two-factor recovery: owner only, signs the account out, emails the holder', async () => {
    const m = await memberWith2fa('lost-phone');
    const r = await api.request('POST', `/cc/people/people/${m.id}/two-factor/reset`, { token: owner, body: { reason: 'Confirmed by video call with photo ID' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    assert.equal(stored.totpEnabled, false);
    assert.equal(stored.totpSecret, null);
    assert.equal((await api.request('GET', '/auth/session', { token: m.token })).status, 401, 'signed out everywhere');
    await waitFor(() => testOutbox.find((x) => x.to === m.email));
  });
});
