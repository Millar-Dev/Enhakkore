import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { DEFAULT_ROLES } from '@enhakkore/shared';
import { totpCode } from '../src/lib/totp';
import { prisma } from './helpers';
import { everyAddress, openAccessDesk, uniq } from './acDesk';

/**
 * Repair 4 Part C, S-9: the owner and anyone holding finance, donations, payment settings, settings,
 * staff or security rights must have two-step sign-in on before those areas open. Everything else
 * keeps working, sign-in and the set-up page stay open, and nothing else is newly refused.
 */
let d: Awaited<ReturnType<typeof openAccessDesk>>;
before(async () => {
  d = await openAccessDesk();
});
after(async () => {
  await d?.api.close();
});

const HELD = 'two_factor_setup_required';
const PASSWORD = 'HoldPass-12345';

/** Signs in as someone with two-step sign-in genuinely off (the test fixture's marker removed). */
async function withoutTwoStep(userId: string) {
  await prisma.user.update({ where: { id: userId }, data: { totpEnabled: false, totpSecret: null } });
}
async function freshOwner() {
  const email = `r4c-owner-${uniq()}@test.local`;
  const user = await prisma.user.create({ data: { email, name: 'Sample Second Owner', role: 'ADMIN', status: 'ACTIVE', isDemo: true, passwordHash: await bcrypt.hash(PASSWORD, 10) } });
  const token = (await d.api.request('POST', '/auth/login', { body: { email, password: PASSWORD } })).body.token as string;
  await withoutTwoStep(user.id);
  return { id: user.id, email, token };
}
async function roleHolder(name: string) {
  const role = DEFAULT_ROLES.find((r) => r.name === name)!;
  const staff = await d.withRole(name.toLowerCase().replace(/[^a-z]+/g, '-'), [...role.permissions]);
  await withoutTwoStep(staff.id);
  return staff;
}
/** Switches two-step sign-in on for real, in the same session, with an authenticator code. */
async function switchOn(token: string) {
  const setup = await d.api.request('POST', '/auth/2fa/setup', { token, body: {} });
  assert.equal(setup.status, 200, JSON.stringify(setup.body));
  const on = await d.api.request('POST', '/auth/2fa/enable', { token, body: { code: totpCode(setup.body.secret) } });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  return setup.body.secret as string;
}
const get = (path: string, who: { token: string }) => d.api.request('GET', path, { token: who.token });
/** The error code an address answers with, for any answer (CSV files included). */
async function codeAt(path: string, token: string): Promise<string | undefined> {
  const answer = await fetch(d.api.base + path.replace(':group', 'contact').replace(/:\w+/g, 'none'), { headers: { Authorization: `Bearer ${token}` } });
  const text = await answer.text();
  try {
    return JSON.parse(text)?.error?.code;
  } catch {
    return undefined;
  }
}

/** Reading addresses in every protected area (payment settings are the payment-methods records). */
const PROTECTED_READS: Array<[area: string, path: string]> = [
  ['finance', '/cc/finance/transactions'],
  ['finance', '/cc/finance/reports'],
  ['donations', '/cc/finance/donations'],
  ['staff', '/cc/people/staff'],
  ['staff', '/cc/people/roles'],
  ['staff', '/cc/people/roles/review'],
  ['security', '/cc/people/security/sessions'],
  ['security', '/cc/people/security/audit'],
  ['settings', '/cc/themes'],
  ['payments', '/cc/r/payment-methods'],
];
const OPEN_FOR_EVERYONE = ['/cc/me', '/auth/2fa', '/auth/session'];

test('the owner without two-step sign-in: protected areas wait, everything else works', async () => {
  const owner = await freshOwner();
  for (const [area, path] of PROTECTED_READS) {
    const r = await get(path, owner);
    assert.equal(r.status, 403, `${area} ${path} ${r.status}`);
    assert.equal(r.body.error.code, HELD, `${area} ${path}`);
  }
  // The CSV export answers the hold in JSON before any file is made.
  const csv = await get('/cc/finance/export/transactions.csv', owner);
  assert.equal(csv.status, 403);
  assert.equal(csv.body.error.code, HELD, 'CSV export');
  const save = await d.api.request('PUT', '/cc/settings/contact', { token: owner.token, body: { value: {}, confirm: true } });
  assert.equal(save.status, 403);
  assert.equal(save.body.error.code, HELD, 'saving website settings');
  // The older owner-only addresses are all-powers: they wait too.
  assert.equal((await get('/admin/stats', owner)).body.error?.code, HELD);
  // Other work goes on.
  for (const path of ['/cc/r/places', '/cc/r/events', '/cc/r/experiences', '/cc/enquiries', '/cc/applications', '/cc/registrations', '/cc/people/members', ...OPEN_FOR_EVERYONE]) {
    const r = await get(path, owner);
    assert.equal(r.status, 200, `${path} ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
  }
  const me = await get('/cc/me', owner);
  assert.deepEqual([...me.body.twoFactorHeld].sort(), ['donations', 'finance', 'payments', 'security', 'settings', 'staff']);
  const session = await get('/auth/session', owner);
  assert.deepEqual([...session.body.user.twoFactorHeld].sort(), ['donations', 'finance', 'payments', 'security', 'settings', 'staff']);
  // The overview leaves out money and security figures rather than failing.
  const overview = await get('/cc/overview', owner);
  assert.equal(overview.status, 200);
});

test('switching it on opens the areas in the same session; switching it off closes them again', async () => {
  const owner = await freshOwner();
  assert.equal((await get('/cc/finance/transactions', owner)).body.error.code, HELD);
  const secret = await switchOn(owner.token);
  for (const [area, path] of PROTECTED_READS) assert.equal((await get(path, owner)).status, 200, `${area} ${path}`);
  assert.deepEqual((await get('/cc/me', owner)).body.twoFactorHeld, []);
  await prisma.platformSetting.deleteMany({ where: { key: `security.totp-last-step:${owner.id}` } });
  const off = await d.api.request('POST', '/auth/2fa/disable', { token: owner.token, body: { password: PASSWORD, code: totpCode(secret, Date.now() + 30_000) } });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal((await get('/cc/finance/transactions', owner)).body.error.code, HELD);
  assert.equal((await get('/cc/r/places', owner)).status, 200);
});

test('the Finance Manager waits for finance and donations, keeps trip payments and bookings', async () => {
  const finance = await roleHolder('Finance Manager');
  for (const path of ['/cc/finance/transactions', '/cc/finance/donations', '/cc/finance/reports']) {
    const r = await get(path, finance);
    assert.equal(r.status, 403, path);
    assert.equal(r.body.error.code, HELD, path);
  }
  assert.equal((await get('/cc/receipts', finance)).status, 200);
  assert.equal((await get('/cc/applications', finance)).status, 200);
  await switchOn(finance.token);
  assert.equal((await get('/cc/finance/transactions', finance)).status, 200);
});

test('a protected right that comes from a second role is held too', async () => {
  const travel = await roleHolder('Travel Manager');
  assert.equal((await get('/cc/applications', travel)).status, 200);
  assert.deepEqual((await get('/cc/me', travel)).body.twoFactorHeld, []);
  await d.addRole(travel.id, ['security.view']);
  const r = await get('/cc/people/security/audit', travel);
  assert.equal(r.status, 403);
  assert.equal(r.body.error.code, HELD);
  assert.deepEqual((await get('/cc/me', travel)).body.twoFactorHeld, ['security']);
  // Their own work is unaffected.
  assert.equal((await get('/cc/applications', travel)).status, 200);
});

test('no default role without a protected right ever meets the hold, at any address', async () => {
  const plain = DEFAULT_ROLES.filter((role) => !role.permissions.some((p) => p === '*' || /^(finance|donations|payments|settings|staff|security)\./.test(p)));
  assert.ok(plain.length >= 8, `only ${plain.length} roles without protected rights`);
  const people = [];
  for (const role of plain.slice(0, 6)) people.push(await roleHolder(role.name));
  const addresses = everyAddress().filter((a) => a.method === 'GET');
  const held: string[] = [];
  for (const [i, { path }] of addresses.entries()) {
    const who = people[i % people.length]!;
    if ((await codeAt(path, who.token)) === HELD) held.push(path);
  }
  assert.deepEqual(held, []);
  for (const who of people) assert.deepEqual((await get('/cc/me', who)).body.twoFactorHeld, []);
});

test('every address that answers the hold is in a protected area, and every one opens once two-step is on', async () => {
  const owner = await freshOwner();
  const addresses = everyAddress().filter((a) => a.method === 'GET');
  const heldAt: string[] = [];
  for (const { path } of addresses) {
    if ((await codeAt(path, owner.token)) === HELD) heldAt.push(path);
  }
  assert.ok(heldAt.length >= 8, `only ${heldAt.length} held`);
  const outside = heldAt.filter((path) => !/^\/cc\/(finance|people\/(staff|roles|security|people)|settings|r\/(payment-methods|agreements|donations|transactions|expenses|budgets|campaigns|staff|roles)|refunds|nia|assistant)/.test(path) && !/donation|finance|payout|security|staff|role|settings|nearby|themes|audit/i.test(path));
  console.log(`held for an owner without two-step sign-in (${heldAt.length}): ${heldAt.join(', ')}`);
  assert.deepEqual(outside, [], 'held outside the protected areas');
  await switchOn(owner.token);
  const still: string[] = [];
  for (const path of heldAt) {
    if ((await codeAt(path, owner.token)) === HELD) still.push(path);
  }
  assert.deepEqual(still, []);
});

test('owner recovery still resets two-step sign-in, and the areas then wait again', async () => {
  const owner = await freshOwner();
  await switchOn(owner.token);
  process.env.OWNER_RECOVERY_TOKEN = 'r4c-recovery-token-for-tests-123456789';
  try {
    const r = await d.api.request('POST', '/auth/recover-owner', { body: { token: process.env.OWNER_RECOVERY_TOKEN, email: owner.email, password: 'Recovered-12345', resetTwoFactor: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  } finally {
    delete process.env.OWNER_RECOVERY_TOKEN;
  }
  const login = await d.api.request('POST', '/auth/login', { body: { email: owner.email, password: 'Recovered-12345' } });
  assert.equal(login.status, 200, 'signs in without a code after recovery');
  await withoutTwoStep(owner.id); // the test fixture marks team sign-ins; recovery left it off
  const token = login.body.token as string;
  assert.equal((await d.api.request('GET', '/cc/finance/transactions', { token })).body.error.code, HELD);
  assert.equal((await d.api.request('GET', '/cc/r/places', { token })).status, 200);
  assert.equal((await d.api.request('POST', '/auth/2fa/setup', { token, body: {} })).status, 200, 'set-up is open');
});

test('an owner with two-step on can still reset a team member\'s two-step sign-in', async () => {
  const travel = await roleHolder('Travel Manager');
  await switchOn(travel.token);
  const owner = await freshOwner();
  const ownerSecret = await switchOn(owner.token);
  const step = await d.api.request('POST', '/auth/reauth', { token: owner.token, body: { password: PASSWORD, code: totpCode(ownerSecret, Date.now() + 30_000) } });
  assert.equal(step.status, 200, JSON.stringify(step.body));
  const r = await d.api.request('POST', `/cc/people/people/${travel.id}/two-factor/reset`, { token: owner.token, headers: { 'X-Reauth': step.body.reauthToken }, body: { reason: 'Confirmed by phone call with the sample team member.' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: travel.id } })).totpEnabled, false);
});

test('an owner without two-step sign-in cannot reset a team member\'s two-step sign-in', async () => {
  const travel = await roleHolder('Travel Manager');
  await switchOn(travel.token);
  const owner = await freshOwner();
  const r = await d.api.request('POST', `/cc/people/people/${travel.id}/two-factor/reset`, { token: owner.token, body: { reason: 'Confirmed by phone call with the sample team member.' } });
  assert.equal(r.status, 403);
  assert.equal(r.body.error.code, HELD);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: travel.id } })).totpEnabled, true);
});
