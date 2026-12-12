import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/** H4: the admin's builder settings decide what members can host (on the server), and one review queue decides what goes live. */
let api: Api;
let admin = '';
const stamp = Date.now().toString(36);
let countryId = '';
let cityId = '';

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
  await prisma.platformSetting.deleteMany({ where: { key: 'builder.settings' } });
  const country = await prisma.country.findFirstOrThrow({ where: { cities: { some: {} } }, include: { cities: { take: 1 } } });
  countryId = country.id;
  cityId = country.cities[0].id;
});
after(async () => {
  await prisma.platformSetting.deleteMany({ where: { key: 'builder.settings' } });
  await api.close();
});

let n = 0;
async function member(dateOfBirth = '1995-05-10') {
  n += 1;
  const r = await api.request('POST', '/auth/register', {
    body: { name: 'Queue Tester', email: `h4-${stamp}-${n}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10', username: `h4_${stamp}${n}`.slice(0, 20) },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (dateOfBirth !== '1995-05-10') await prisma.user.update({ where: { id: r.body.user.id }, data: { dateOfBirth: new Date(dateOfBirth) } });
  return { token: r.body.token as string, id: r.body.user.id as string };
}

const soon = (days: number, hour = 9) => {
  const d = new Date(Date.now() + days * 86400000);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

async function publish(token: string, optionKey: string, extra: { participation?: Record<string, unknown>; details?: Record<string, unknown> } = {}) {
  const body: Record<string, any> = {
    optionKey,
    title: `H4 ${optionKey} ${stamp} ${++n}`,
    description: 'A friendly gathering for everyone who wants to take part this week.',
    details: { ...(extra.details ?? {}) },
    schedule: { type: 'ONE_TIME', startsAt: soon(5), endsAt: soon(5, 11) },
    location: { mode: 'IN_PERSON', countryId, cityId, meetingPoint: 'Main gate of the park' },
    participation: { price: 0, capacity: 20, ...(extra.participation ?? {}) },
    host: { organiserPhone: '+255700000000' },
    acceptedRules: true,
  };
  const config = await api.request('GET', '/host/builder/config', { token });
  const option = config.body.options?.find((o: any) => o.key === optionKey);
  for (const field of option?.fields ?? []) {
    if (!field.required || body.details[field.key] !== undefined) continue;
    body.details[field.key] = field.type === 'number' ? field.min ?? 1 : field.type === 'toggle' ? true : field.type === 'select' ? field.options[0] : field.type === 'chips' || field.type === 'list' ? [field.options?.[0] ?? 'Item'] : 'Provided';
  }
  return api.request('POST', '/host/builder/publish', { token, body });
}

const set = (key: string, body: Record<string, unknown>) => api.request('PATCH', `/cc/builder/options/${key}`, { token: admin, body });
const offered = async (token: string) => ((await api.request('GET', '/host/builder/config', { token })).body.options as any[]).map((o) => o.key);

describe('H4 builder settings', () => {
  test('only the team can read or change builder settings and the review queue', async () => {
    const m = await member();
    assert.equal((await api.request('GET', '/cc/builder', { token: m.token })).status, 403);
    assert.equal((await api.request('PATCH', '/cc/builder/options/running', { token: m.token, body: { enabled: false } })).status, 403);
    assert.equal((await api.request('GET', '/cc/moderation/queue', { token: m.token })).status, 403);
    assert.equal((await api.request('POST', '/cc/moderation/listings/activity/x', { token: m.token, body: { action: 'approve' } })).status, 403);
    const r = await api.request('GET', '/cc/builder', { token: admin });
    assert.equal(r.status, 200);
    assert.ok(r.body.options.some((o: any) => o.key === 'running' && o.enabled));
  });

  test('switching a kind off removes it from the builder and the server refuses it', async () => {
    const m = await member();
    assert.equal((await set('cycling', { enabled: false })).status, 200);
    assert.ok(!(await offered(m.token)).includes('cycling'));
    const r = await publish(m.token, 'cycling');
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal((await set('cycling', { enabled: true })).status, 200);
    assert.ok((await offered(m.token)).includes('cycling'));
    const audit = await prisma.auditLog.findFirst({ where: { entityType: 'builder', entityId: 'cycling' } });
    assert.ok(audit, 'change is in the audit trail');
  });

  test('who may host and the minimum age are enforced on the server', async () => {
    assert.equal((await set('tennis', { hosts: 'STAFF' })).status, 200);
    const m = await member();
    const refused = await publish(m.token, 'tennis');
    assert.equal(refused.status, 403, JSON.stringify(refused.body));
    const byStaff = await publish(admin, 'tennis');
    assert.equal(byStaff.status, 201, JSON.stringify(byStaff.body));

    assert.equal((await set('hiking', { minAge: 21 })).status, 200);
    const young = await member(new Date(Date.now() - 19 * 365.25 * 86400000).toISOString().slice(0, 10));
    assert.equal((await publish(young.token, 'hiking')).status, 403);
    const older = await publish(m.token, 'hiking');
    assert.equal(older.status, 201, JSON.stringify(older.body));
    const row = await prisma.activity.findUniqueOrThrow({ where: { id: older.body.id } });
    assert.match(row.eligibility ?? '', /Age: 21\+/);
  });

  test('public-only kinds refuse invite-only listings, and admin questions replace the built-in ones', async () => {
    const m = await member();
    assert.equal((await set('meetup', { visibility: 'PUBLIC' })).status, 200);
    const priv = await publish(m.token, 'meetup', { participation: { joinMode: 'INVITE' } });
    assert.equal(priv.status, 422, JSON.stringify(priv.body));

    const bad = await set('running', { fields: [{ key: 'pace', label: 'Pace', type: 'select', options: ['Easy'] }] });
    assert.equal(bad.status, 422, 'a choice question needs two choices');
    assert.equal((await set('running', { fields: [{ key: 'route', label: 'Route', type: 'text', required: true }] })).status, 200);
    const config = await api.request('GET', '/host/builder/config', { token: m.token });
    const running = config.body.options.find((o: any) => o.key === 'running');
    assert.ok(running.fields.some((f: any) => f.key === 'route' && f.required));
    const body = await api.request('POST', '/host/builder/publish', { token: m.token, body: { optionKey: 'running', title: `Run ${stamp}`, description: 'A friendly gathering for everyone who wants to take part this week.', details: {}, schedule: { type: 'ONE_TIME', startsAt: soon(4), endsAt: soon(4, 11) }, location: { mode: 'IN_PERSON', countryId, cityId, meetingPoint: 'Gate' }, participation: { price: 0, capacity: 10 }, host: { organiserPhone: '+255700000000' }, acceptedRules: true } });
    assert.equal(body.status, 422);
    assert.match(body.body.error.message, /Route/);
    assert.equal((await set('running', { fields: null })).status, 200);
  });

  test('the team adds a new kind under an existing category, without code; used kinds cannot be deleted', async () => {
    const category = await prisma.category.findFirstOrThrow({ where: { kind: 'ACTIVITY', status: 'PUBLISHED', hostable: true } });
    const made = await api.request('POST', '/cc/builder/options', { token: admin, body: { label: `Chess ${stamp}`, icon: '♟️', blurb: 'Board games in the park.', destination: 'ACTIVITY', categoryId: category.id } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const key = made.body.key as string;
    assert.match(key, /^c-chess/);
    const m = await member();
    assert.ok((await offered(m.token)).includes(key));
    const r = await publish(m.token, key);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const row = await prisma.activity.findUniqueOrThrow({ where: { id: r.body.id } });
    assert.equal(row.builderKey, key);
    assert.equal(row.categoryId, category.id);
    assert.equal((await api.request('DELETE', `/cc/builder/options/${key}`, { token: admin })).status, 409);
    assert.equal((await api.request('DELETE', '/cc/builder/options/running', { token: admin })).status, 400);
    const spare = await api.request('POST', '/cc/builder/options', { token: admin, body: { label: `Spare ${stamp}`, icon: '🧩', destination: 'TRAVEL' } });
    assert.equal(spare.status, 201, JSON.stringify(spare.body));
    assert.equal((await api.request('DELETE', `/cc/builder/options/${spare.body.key}`, { token: admin })).status, 200);
    assert.equal((await api.request('POST', '/cc/builder/options', { token: admin, body: { label: 'No category', icon: '❓', destination: 'EVENT' } })).status, 422);
  });
});

describe('H4 review queue', () => {
  test('a reviewed kind waits in the queue; changes need a note; approve publishes and notifies; history is kept', async () => {
    assert.equal((await set('basketball', { alwaysReview: true })).status, 200);
    const m = await member();
    const first = await publish(m.token, 'basketball');
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.review, true);

    const queue = await api.request('GET', '/cc/moderation/queue', { token: admin });
    assert.equal(queue.status, 200);
    const item = queue.body.listings.find((l: any) => l.id === first.body.id);
    assert.ok(item, 'listed in the queue');
    assert.equal(item.kind, 'ACTIVITY');

    const noNote = await api.request('POST', `/cc/moderation/listings/activity/${first.body.id}`, { token: admin, body: { action: 'changes' } });
    assert.equal(noNote.status, 422);
    const changes = await api.request('POST', `/cc/moderation/listings/activity/${first.body.id}`, { token: admin, body: { action: 'changes', note: 'Add the court address please.' } });
    assert.equal(changes.status, 200, JSON.stringify(changes.body));
    const back = await prisma.activity.findUniqueOrThrow({ where: { id: first.body.id } });
    assert.equal(back.status, 'DRAFT');
    assert.equal(back.reviewNotes, 'Add the court address please.');
    const again = await api.request('POST', `/cc/moderation/listings/activity/${first.body.id}`, { token: admin, body: { action: 'approve' } });
    assert.equal(again.status, 409, 'cannot approve something no longer waiting');

    const second = await publish(m.token, 'basketball');
    const ok = await api.request('POST', `/cc/moderation/listings/activity/${second.body.id}`, { token: admin, body: { action: 'approve', note: null } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const live = await prisma.activity.findUniqueOrThrow({ where: { id: second.body.id } });
    assert.equal(live.status, 'PUBLISHED');
    assert.ok(live.publishedAt);
    const told = await prisma.notification.findFirst({ where: { userId: m.id, title: { contains: 'is live' } } });
    assert.ok(told, 'host notified');

    const history = await api.request('GET', `/cc/moderation/history?kind=ACTIVITY&id=${second.body.id}`, { token: admin });
    assert.equal(history.status, 200);
    assert.ok(history.body.items.some((h: any) => /approve/.test(h.summary)));
    assert.ok(!history.body.items.some((h: any) => /@/.test(h.actorName)), 'no email addresses in the history view');
    await set('basketball', { alwaysReview: false });
  });

  test('a report can suspend the listing it is about, and a suspended listing can be restored', async () => {
    const m = await member();
    const listing = await publish(m.token, 'football');
    assert.equal(listing.status, 201, JSON.stringify(listing.body));
    const report = await prisma.report.create({ data: { reporterId: m.id, targetType: 'ACTIVITY', targetId: listing.body.id, reason: 'Misleading', details: 'Wrong place' } });

    const queue = await api.request('GET', '/cc/moderation/queue', { token: admin });
    const item = queue.body.reports.find((r: any) => r.id === report.id);
    assert.ok(item?.target?.actionable);

    assert.equal((await api.request('POST', `/cc/moderation/reports/${report.id}`, { token: admin, body: { status: 'RESOLVED' } })).status, 422);
    const done = await api.request('POST', `/cc/moderation/reports/${report.id}`, { token: admin, body: { status: 'RESOLVED', note: 'Hidden while we check the venue.', listingAction: 'suspend' } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal((await prisma.activity.findUniqueOrThrow({ where: { id: listing.body.id } })).status, 'SUSPENDED');
    assert.equal((await prisma.report.findUniqueOrThrow({ where: { id: report.id } })).status, 'RESOLVED');
    assert.equal((await api.request('POST', `/cc/moderation/reports/${report.id}`, { token: admin, body: { status: 'DISMISSED', note: 'x' } })).status, 409);

    const restore = await api.request('POST', `/cc/moderation/listings/activity/${listing.body.id}`, { token: admin, body: { action: 'restore' } });
    assert.equal(restore.status, 200, JSON.stringify(restore.body));
    assert.equal((await prisma.activity.findUniqueOrThrow({ where: { id: listing.body.id } })).status, 'PUBLISHED');

    const removed = await api.request('POST', `/cc/moderation/listings/activity/${listing.body.id}`, { token: admin, body: { action: 'remove', note: 'Duplicate listing.' } });
    assert.equal(removed.status, 200);
    const kept = await prisma.activity.findUnique({ where: { id: listing.body.id } });
    assert.equal(kept?.status, 'ARCHIVED', 'removed listings are archived, never deleted');
  });
});
