import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/** Voting: staff-only campaigns, server-checked votes, audited corrections, verified results. */
let api: Api;
let admin = '';
const stamp = Date.now().toString(36);
let tanzaniaId = '';
let otherCountryId = '';

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
  tanzaniaId = (await prisma.country.findFirstOrThrow({ where: { name: 'Tanzania' } })).id;
  otherCountryId = (await prisma.country.findFirstOrThrow({ where: { name: { not: 'Tanzania' } } })).id;
});
after(async () => api.close());

let n = 0;
async function member(country = 'Tanzania', dateOfBirth = '1995-05-10') {
  n += 1;
  const r = await api.request('POST', '/auth/register', {
    body: { name: 'Vote Tester', email: `vt-${stamp}-${n}@test.local`, password: 'TestPass-123', acceptedTerms: true, country, dateOfBirth, username: `vt_${stamp}${n}`.slice(0, 20) },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token as string, id: r.body.user.id as string };
}

const hours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

async function campaign(extra: Record<string, unknown> = {}) {
  const body = {
    title: `Best Community Award ${stamp} ${++n}`,
    description: 'Vote for the community that did the most for its members this year.',
    rules: 'Members vote under the rule shown. Fraudulent votes are voided.',
    organiserName: 'Enhakkore Awards Committee',
    category: 'Awards',
    opensAt: hours(-1),
    closesAt: hours(48),
    voteRule: 'ONE_PER_ACCOUNT',
    resultsVisibility: 'AFTER_VERIFICATION',
    ...extra,
  };
  const r = await api.request('POST', '/cc/voting', { token: admin, body });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.id as string;
  const ids: string[] = [];
  for (const [num, name] of [['1', `Asha Runners ${stamp}`], ['2', 'Dar Cyclists'], ['3', 'Moshi Hikers']]) {
    const c = await api.request('POST', `/cc/voting/${id}/candidates`, { token: admin, body: { number: num, name } });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    ids.push(c.body.id);
  }
  const p = await api.request('POST', `/cc/voting/${id}/status`, { token: admin, body: { action: 'publish' } });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  return { id, slug: r.body.slug as string, candidates: ids };
}

describe('H3 voting', () => {
  test('ordinary members cannot create or manage campaigns', async () => {
    const m = await member();
    const r = await api.request('POST', '/cc/voting', { token: m.token, body: { title: 'Mine' } });
    assert.equal(r.status, 403);
    const list = await api.request('GET', '/cc/voting', { token: m.token });
    assert.equal(list.status, 403);
    const anon = await api.request('POST', '/cc/voting', { body: {} });
    assert.equal(anon.status, 401);
  });

  test('a draft is not public; a published campaign is listed and searchable by candidate, with no counts', async () => {
    const draft = await api.request('POST', '/cc/voting', { token: admin, body: { title: `Draft ${stamp}`, description: 'A draft campaign that nobody should see yet.', rules: 'Rules to come later.', organiserName: 'Org', opensAt: hours(-1), closesAt: hours(5), voteRule: 'ONE_PER_ACCOUNT', resultsVisibility: 'LIVE' } });
    assert.equal(draft.status, 201);
    assert.equal((await api.request('GET', `/voting/${draft.body.slug}`)).status, 404);

    const c = await campaign();
    const list = await api.request('GET', `/voting?q=${encodeURIComponent(`asha runners ${stamp}`)}`);
    assert.equal(list.status, 200);
    const found = list.body.open.find((x: any) => x.id === c.id);
    assert.ok(found, 'found by candidate name (any case)');
    assert.equal(found.candidates, 3);
    assert.equal(found.phase, 'OPEN');
    assert.equal(JSON.stringify(list.body).includes('"votes"'), false, 'no vote counts in the list');
    // A worldwide campaign also shows when a country is chosen.
    const inTz = await api.request('GET', `/voting?country=TZ&q=${encodeURIComponent(`asha runners ${stamp}`)}`);
    assert.ok(inTz.body.open.some((x: any) => x.id === c.id), 'worldwide campaign shows under a country');
  });

  test('one vote per account: signed in only, duplicates refused, also when sent together', async () => {
    const c = await campaign();
    assert.equal((await api.request('POST', `/voting/${c.slug}/vote`, { body: { candidateId: c.candidates[0] } })).status, 401);
    const m = await member();
    const results = await Promise.all([0, 1, 2].map((i) => api.request('POST', `/voting/${c.slug}/vote`, { token: m.token, body: { candidateId: c.candidates[i] } })));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
    const ok = results.find((r) => r.status === 201)!;
    assert.equal(ok.body.message, 'Your vote has been successfully submitted.');
    assert.equal(await prisma.vote.count({ where: { campaignId: c.id, userId: m.id } }), 1);
    const detail = await api.request('GET', `/voting/${c.slug}`, { token: m.token });
    assert.equal(detail.body.viewer.remaining, 0);
    assert.equal(detail.body.results.state, 'HIDDEN', 'AFTER_VERIFICATION hides totals');
  });

  test('one vote per candidate and a daily allowance', async () => {
    const per = await campaign({ voteRule: 'ONE_PER_CANDIDATE' });
    const m = await member();
    assert.equal((await api.request('POST', `/voting/${per.slug}/vote`, { token: m.token, body: { candidateId: per.candidates[0] } })).status, 201);
    assert.equal((await api.request('POST', `/voting/${per.slug}/vote`, { token: m.token, body: { candidateId: per.candidates[1] } })).status, 201);
    assert.equal((await api.request('POST', `/voting/${per.slug}/vote`, { token: m.token, body: { candidateId: per.candidates[0] } })).status, 409);

    const allow = await campaign({ voteRule: 'ALLOWANCE', allowance: 3, allowanceDaily: true, resultsVisibility: 'LIVE' });
    const statuses = await Promise.all([0, 0, 1, 2, 0].map((i) => api.request('POST', `/voting/${allow.slug}/vote`, { token: m.token, body: { candidateId: allow.candidates[i] } }).then((r) => r.status)));
    assert.deepEqual(statuses.sort(), [201, 201, 201, 409, 409]);
    const detail = await api.request('GET', `/voting/${allow.slug}`, { token: m.token });
    assert.equal(detail.body.results.state, 'PROVISIONAL');
    assert.equal(detail.body.results.total, 3);
    assert.equal(detail.body.viewer.remaining, 0);
  });

  test('open/close times, pause, eligibility and withdrawn candidates are enforced on the server', async () => {
    const m = await member();
    const upcoming = await campaign({ opensAt: hours(2), closesAt: hours(30) });
    assert.equal((await api.request('POST', `/voting/${upcoming.slug}/vote`, { token: m.token, body: { candidateId: upcoming.candidates[0] } })).status, 409);

    const c = await campaign({ voteRule: 'ONE_PER_CANDIDATE' });
    await api.request('POST', `/cc/voting/${c.id}/status`, { token: admin, body: { action: 'pause' } });
    const paused = await api.request('POST', `/voting/${c.slug}/vote`, { token: m.token, body: { candidateId: c.candidates[0] } });
    assert.equal(paused.status, 409);
    assert.equal(paused.body.error.code, 'paused');
    await api.request('POST', `/cc/voting/${c.id}/status`, { token: admin, body: { action: 'resume' } });

    await api.request('POST', `/cc/voting/${c.id}/candidates/${c.candidates[2]}/withdraw`, { token: admin, body: {} });
    assert.equal((await api.request('POST', `/voting/${c.slug}/vote`, { token: m.token, body: { candidateId: c.candidates[2] } })).status, 400);

    await prisma.votingCampaign.update({ where: { id: c.id }, data: { closesAt: new Date(Date.now() - 1000) } });
    const closed = await api.request('POST', `/voting/${c.slug}/vote`, { token: m.token, body: { candidateId: c.candidates[0] } });
    assert.equal(closed.status, 409);
    assert.equal(closed.body.error.code, 'closed');

    const local = await campaign({ eligibleCountryId: otherCountryId, minAge: 18 });
    const refused = await api.request('POST', `/voting/${local.slug}/vote`, { token: m.token, body: { candidateId: local.candidates[0] } });
    assert.equal(refused.status, 403);
    const tz = await campaign({ eligibleCountryId: tanzaniaId, minAge: 18 });
    const young = await member('Tanzania', '2012-01-01');
    assert.equal((await api.request('POST', `/voting/${tz.slug}/vote`, { token: young.token, body: { candidateId: tz.candidates[0] } })).status, 403);
    assert.equal((await api.request('POST', `/voting/${tz.slug}/vote`, { token: m.token, body: { candidateId: tz.candidates[0] } })).status, 201);
  });

  test('rules lock once votes exist; votes cannot be deleted, only voided with a reason and an audit entry', async () => {
    const c = await campaign();
    const m = await member();
    await api.request('POST', `/voting/${c.slug}/vote`, { token: m.token, body: { candidateId: c.candidates[0] } });
    const camp = await prisma.votingCampaign.findUniqueOrThrow({ where: { id: c.id } });
    const edit = await api.request('PATCH', `/cc/voting/${c.id}`, { token: admin, body: { title: camp.title, description: camp.description, rules: camp.rules, organiserName: camp.organiserName, opensAt: camp.opensAt, closesAt: camp.closesAt, voteRule: 'ALLOWANCE', allowance: 5, resultsVisibility: camp.resultsVisibility } });
    assert.equal(edit.status, 409);
    assert.equal((await api.request('POST', `/cc/voting/${c.id}/candidates/${c.candidates[0]}/remove`, { token: admin, body: {} })).status, 409);

    const vote = await prisma.vote.findFirstOrThrow({ where: { campaignId: c.id } });
    assert.equal((await api.request('POST', `/cc/voting/${c.id}/votes/void`, { token: admin, body: { voteIds: [vote.id], reason: 'short' } })).status, 422);
    const v = await api.request('POST', `/cc/voting/${c.id}/votes/void`, { token: admin, body: { voteIds: [vote.id], reason: 'Duplicate account confirmed by support' } });
    assert.equal(v.body.voided, 1);
    const stored = await prisma.vote.findUniqueOrThrow({ where: { id: vote.id } });
    assert.equal(stored.status, 'VOIDED');
    assert.ok(stored.voidedById);
    const trail = await prisma.votingAudit.findFirst({ where: { campaignId: c.id, action: 'VOTES_VOIDED' } });
    assert.ok(trail && trail.detail.includes('Duplicate account'));
    // A voided vote keeps its slot: the same account cannot vote again.
    assert.equal((await api.request('POST', `/voting/${c.slug}/vote`, { token: m.token, body: { candidateId: c.candidates[1] } })).status, 409);
  });

  test('results: verify after close, publish from the verified snapshot, refuse if votes changed in between', async () => {
    const c = await campaign();
    const voters = await Promise.all([member(), member(), member()]);
    for (const [i, v] of voters.entries()) await api.request('POST', `/voting/${c.slug}/vote`, { token: v.token, body: { candidateId: c.candidates[i === 2 ? 1 : 0] } });

    assert.equal((await api.request('POST', `/cc/voting/${c.id}/verify`, { token: admin })).status, 409, 'cannot verify while open');
    assert.equal((await api.request('POST', `/cc/voting/${c.id}/publish-results`, { token: admin })).status, 409, 'cannot publish unverified');
    assert.equal((await api.request('POST', `/cc/voting/${c.id}/status`, { token: admin, body: { action: 'close' } })).status, 200);
    assert.equal((await api.request('GET', `/voting/${c.slug}`)).body.results.state, 'HIDDEN');

    const ver = await api.request('POST', `/cc/voting/${c.id}/verify`, { token: admin });
    assert.equal(ver.status, 200);
    assert.equal(ver.body.snapshot.total, 3);

    // A correction after verification forces a fresh verification.
    const one = await prisma.vote.findFirstOrThrow({ where: { campaignId: c.id, candidateId: c.candidates[1] } });
    await api.request('POST', `/cc/voting/${c.id}/votes/void`, { token: admin, body: { voteIds: [one.id], reason: 'Account found to be a duplicate' } });
    const stale = await api.request('POST', `/cc/voting/${c.id}/publish-results`, { token: admin });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'changed_since_verified');

    assert.equal((await api.request('POST', `/cc/voting/${c.id}/verify`, { token: admin })).status, 200);
    assert.equal((await api.request('POST', `/cc/voting/${c.id}/publish-results`, { token: admin })).status, 200);
    const pub = await api.request('GET', `/voting/${c.slug}`);
    assert.equal(pub.body.results.state, 'FINAL');
    assert.equal(pub.body.results.total, 2);
    assert.equal(pub.body.results.counts[c.candidates[0]], 2);
    assert.match(pub.body.campaign.disclaimer, /not an official or legally binding/);

    // Once published, votes are final.
    const any = await prisma.vote.findFirstOrThrow({ where: { campaignId: c.id, status: 'COUNTED' } });
    assert.equal((await api.request('POST', `/cc/voting/${c.id}/votes/void`, { token: admin, body: { voteIds: [any.id], reason: 'Trying to change after publishing' } })).status, 409);

    const detail = await api.request('GET', `/cc/voting/${c.id}`, { token: admin });
    const actions = detail.body.audit.map((a: any) => a.action);
    for (const a of ['CAMPAIGN_CREATED', 'STATUS_PUBLISHED', 'STATUS_CLOSED', 'RESULTS_VERIFIED', 'VOTES_VOIDED', 'RESULTS_PUBLISHED']) assert.ok(actions.includes(a), a);
  });
});
