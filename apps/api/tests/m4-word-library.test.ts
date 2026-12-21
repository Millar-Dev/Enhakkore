import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { MODERATION_CATEGORIES, MODERATION_LANGUAGES, MODERATION_MATCH_TYPES, type ModerationCategory, type ModerationMatchType } from '@enhakkore/shared';
import { CONTENT_MODERATION_KEY, clearContentModerationCache } from '../src/services/contentModerationSettings';
import { clearWordFilterCache, getActiveWordFilter } from '../src/services/moderationTerms';
import { checkTerm, compileWordFilter } from '../src/services/wordFilter';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/**
 * M4 — the flagged-word library: add, edit, switch on/off and remove words
 * from the dashboard, search and filters, the sentence test box, the cached
 * active filter used by posting (task M5), and the draft starter list, which
 * must stay unloaded.
 */

let api: Api;
let owner: string;
let ownerReauth: string;
let moderator: { token: string };
let reviewsAll: { token: string };
let member: string;
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const TERMS = '/cc/content-moderation/terms';
const TEST = '/cc/content-moderation/test';
const HISTORY = '/cc/content-moderation/history';
const SWITCH = '/cc/content-moderation/switch';
const CATEGORIES = '/cc/content-moderation/categories';

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  return { id: created.body.id as string, token: await api.login(email, password) };
}

const add = (body: Record<string, unknown>, token = owner) => api.request('POST', TERMS, { token, body });
const list = (query = '', token = owner) => api.request('GET', `${TERMS}${query ? `?${query}` : ''}`, { token });
const termAudits = () => prisma.auditLog.count({ where: { entityType: 'content_moderation_term' } });
const setSwitch = (enabled: boolean) => api.request('PUT', SWITCH, { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { enabled, reason: 'M4 test' } });
const setCategory = (key: ModerationCategory, on: boolean) => api.request('PUT', CATEGORIES, { token: owner, body: { categories: { [key]: on } } });

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  ownerReauth = step.body.reauthToken;
  member = await api.login(ACCOUNTS.grace);
  moderator = await staffWith('m4-mod', ['reviews.view', 'reviews.manage']);
  reviewsAll = await staffWith('m4-revall', ['reviews.*']);
  await prisma.platformSetting.deleteMany({ where: { key: CONTENT_MODERATION_KEY } });
  clearContentModerationCache();
  clearWordFilterCache();
});

after(async () => {
  // Leave the shared test database as we found it: empty library, switch off.
  await prisma.moderationTerm.deleteMany({});
  await prisma.platformSetting.deleteMany({ where: { key: CONTENT_MODERATION_KEY } });
  clearContentModerationCache();
  clearWordFilterCache();
  await api.close();
});

describe('the library starts empty — the starter list is not loaded', () => {
  test('no words in the database after setup, and the dashboard says so', async () => {
    assert.equal(await prisma.moderationTerm.count(), 0);
    const r = await list();
    assert.equal(r.status, 200);
    assert.equal(r.body.counts.total, 0);
    assert.deepEqual(r.body.items, []);
    assert.equal(r.body.counts.byCategory.length, 6);
    assert.equal(r.body.canManage, true);
  });
});

describe('permissions — checked on the server', () => {
  test('moderators can view the library and use the test box, but cannot change words', async () => {
    assert.equal((await list('', moderator.token)).status, 200);
    const l = await list('', moderator.token);
    assert.equal(l.body.canManage, false);
    assert.equal((await api.request('POST', TEST, { token: moderator.token, body: { text: 'hello' } })).status, 200);
    const created = await add({ term: 'permcheck', category: 'OTHER' }, moderator.token);
    assert.equal(created.status, 403);
  });

  test('reviews.* is not enough to change words (special permission)', async () => {
    assert.equal((await add({ term: 'permcheck', category: 'OTHER' }, reviewsAll.token)).status, 403);
    const row = (await add({ term: 'permcheck', category: 'OTHER' })).body;
    assert.equal((await api.request('PATCH', `${TERMS}/${row.id}`, { token: reviewsAll.token, body: { enabled: false } })).status, 403);
    assert.equal((await api.request('DELETE', `${TERMS}/${row.id}`, { token: reviewsAll.token })).status, 403);
    assert.equal((await api.request('PATCH', `${TERMS}/${row.id}`, { token: moderator.token, body: { enabled: false } })).status, 403);
    assert.equal((await api.request('DELETE', `${TERMS}/${row.id}`, { token: moderator.token })).status, 403);
    assert.equal((await api.request('DELETE', `${TERMS}/${row.id}`, { token: owner })).status, 204);
  });

  test('members and signed-out visitors cannot reach any of it', async () => {
    assert.equal((await list('', member)).status, 403);
    assert.equal((await api.request('POST', TEST, { token: member, body: { text: 'hello' } })).status, 403);
    assert.equal((await add({ term: 'x1x', category: 'OTHER' }, member)).status, 403);
    assert.equal((await api.request('GET', TERMS)).status, 401);
    assert.equal((await api.request('POST', TEST, { body: { text: 'hello' } })).status, 401);
  });

  test('a role that names reviews.word_filter can manage words', async () => {
    const manager = await staffWith('m4-wf', ['reviews.view', 'reviews.word_filter']);
    const r = await add({ term: 'managercheck', category: 'OTHER' }, manager.token);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await api.request('DELETE', `${TERMS}/${r.body.id}`, { token: manager.token })).status, 204);
  });
});

describe('adding words', () => {
  test('defaults: whole word, both languages, switched on; audited with the full entry', async () => {
    const before = await termAudits();
    const r = await add({ term: '  Scoundrel ', category: 'INSULTS' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.term, 'Scoundrel');
    assert.equal(r.body.matchType, 'WORD');
    assert.equal(r.body.language, 'BOTH');
    assert.equal(r.body.enabled, true);
    assert.equal(r.body.categoryLabel, 'Insults and personal attacks');
    const row = await prisma.moderationTerm.findUniqueOrThrow({ where: { id: r.body.id } });
    assert.equal(row.normalized, 'scoundrel');
    assert.ok(row.createdById);
    assert.equal(await termAudits(), before + 1);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'content_moderation_term', entityId: r.body.id } });
    assert.equal(audit.action, 'create');
    assert.match(audit.summary, /Word added: "Scoundrel" \(Insults and personal attacks; Whole word; Both\)/);
    assert.deepEqual(JSON.parse(audit.after!), { term: 'Scoundrel', category: 'INSULTS', language: 'BOTH', matchType: 'WORD', enabled: true });
  });

  test('the same word in another spelling is a duplicate in the same category, but allowed in another', async () => {
    for (const spelling of ['SCOUNDREL', 'sc0undrel', 'scoundrel']) {
      const r = await add({ term: spelling, category: 'INSULTS' });
      assert.equal(r.status, 409, spelling);
      assert.equal(r.body.error.code, 'duplicate');
      assert.match(r.body.error.fields.term, /already in the library under "Insults and personal attacks"/);
    }
    assert.equal((await add({ term: 'scoundrel', category: 'OTHER' })).status, 201);
  });

  test('entries the matcher cannot use are refused with a clear message on the field', async () => {
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ term: '   ', category: 'OTHER' }, /Enter a word or phrase/],
      [{ term: 'f**k', category: 'PROFANITY' }, /without \*/],
      [{ term: 'a', category: 'OTHER' }, /Too short/],
      [{ term: 'ab', category: 'OTHER', matchType: 'CONTAINS' }, /at least 3 letters/],
      [{ term: 'two words', category: 'OTHER', matchType: 'CONTAINS' }, /single word/],
      [{ term: 'x'.repeat(101), category: 'OTHER' }, /under 100 characters/],
      [{ term: 'one two three four five six seven eight nine', category: 'OTHER', matchType: 'PHRASE' }, /at most 8 words/],
    ];
    for (const [body, message] of cases) {
      const r = await add(body);
      assert.equal(r.status, 422, JSON.stringify(body));
      assert.match(JSON.stringify(r.body.error), message, JSON.stringify(body));
    }
  });

  test('unknown categories, languages, match types and extra fields are refused', async () => {
    for (const body of [
      { term: 'zzz', category: 'SPAM' },
      { term: 'zzz', category: 'OTHER', language: 'FR' },
      { term: 'zzz', category: 'OTHER', matchType: 'REGEX' },
      { term: 'zzz', category: 'OTHER', normalized: 'zzz' },
      { term: 'zzz' },
      { term: 42, category: 'OTHER' },
    ]) {
      assert.equal((await add(body)).status, 422, JSON.stringify(body));
    }
  });
});

describe('search, filters, sorting and paging', () => {
  before(async () => {
    const seed: Record<string, unknown>[] = [
      { term: 'mpumbavu', category: 'INSULTS', language: 'SW' },
      { term: 'nitakuua', category: 'THREATS', language: 'SW' },
      { term: 'i will hurt you', category: 'THREATS', language: 'EN', matchType: 'PHRASE' },
      { term: 'blastword', category: 'PROFANITY', language: 'EN', matchType: 'CONTAINS', enabled: false },
      { term: 'idiotface', category: 'INSULTS', language: 'EN' },
    ];
    for (const body of seed) assert.equal((await add(body)).status, 201, JSON.stringify(body));
  });

  test('counts by category, switched on and off', async () => {
    const r = await list();
    const insults = r.body.counts.byCategory.find((c: { key: string }) => c.key === 'INSULTS');
    assert.equal(insults.total, 3); // Scoundrel, mpumbavu, idiotface
    const profanity = r.body.counts.byCategory.find((c: { key: string }) => c.key === 'PROFANITY');
    assert.deepEqual([profanity.total, profanity.enabled, profanity.disabled], [1, 0, 1]);
    assert.equal(r.body.counts.total, await prisma.moderationTerm.count());
    assert.equal(r.body.counts.disabled, 1);
  });

  test('search ignores case and disguises, and finds part of a word', async () => {
    const names = async (q: string) => (await list(`q=${encodeURIComponent(q)}`)).body.items.map((i: { term: string }) => i.term).sort();
    assert.deepEqual(await names('MPUMBAVU'), ['mpumbavu']);
    assert.deepEqual(await names('mpumb4vu'), ['mpumbavu']);
    assert.deepEqual(await names('pumba'), ['mpumbavu']);
    assert.deepEqual(await names('hurt you'), ['i will hurt you']);
    assert.deepEqual(await names('nothing-like-this'), []);
  });

  test('filters: category, language (Both shows under each), match type, status', async () => {
    const terms = async (query: string) => (await list(query)).body.items.map((i: { term: string }) => i.term).sort();
    assert.deepEqual(await terms('category=THREATS'), ['i will hurt you', 'nitakuua']);
    assert.deepEqual(await terms('language=SW'), ['Scoundrel', 'mpumbavu', 'nitakuua', 'scoundrel'].sort());
    assert.deepEqual(await terms('language=BOTH'), ['Scoundrel', 'scoundrel'].sort());
    assert.deepEqual(await terms('matchType=PHRASE'), ['i will hurt you']);
    assert.deepEqual(await terms('status=disabled'), ['blastword']);
    assert.ok(!(await terms('status=enabled')).includes('blastword'));
    assert.deepEqual(await terms('category=INSULTS&language=EN'), ['Scoundrel', 'idiotface']);
    assert.equal((await list('category=NOPE')).status, 422);
    assert.equal((await list('status=maybe')).status, 422);
  });

  test('sorting A–Z or newest first, with pages', async () => {
    // First and last only: databases order spaces differently in the middle.
    const az = (await list('sort=az&limit=100')).body.items.map((i: { term: string }) => i.term.toLowerCase());
    assert.equal(az[0], 'blastword');
    assert.equal(az[az.length - 1], 'scoundrel');
    const newest = (await list('sort=newest&limit=1')).body;
    assert.equal(newest.items[0].term, 'idiotface');
    assert.equal(newest.pages, newest.matching);
    const page2 = (await list('sort=newest&limit=1&page=2')).body;
    assert.equal(page2.items[0].term, 'blastword');
    assert.equal((await list('limit=500')).status, 422);
  });
});

describe('editing, switching on/off and removing', () => {
  const find = async (term: string) => (await prisma.moderationTerm.findFirstOrThrow({ where: { term } }));

  test('switching a word off and on is audited with before and after', async () => {
    const row = await find('mpumbavu');
    const off = await api.request('PATCH', `${TERMS}/${row.id}`, { token: owner, body: { enabled: false, reason: 'too many friendly uses' } });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal(off.body.enabled, false);
    assert.equal(off.body.changed, true);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'content_moderation_term', entityId: row.id, action: 'update' }, orderBy: { createdAt: 'desc' } });
    assert.match(audit.summary, /^Word switched off: "mpumbavu".*Reason: too many friendly uses$/);
    assert.equal(JSON.parse(audit.before!).enabled, true);
    assert.equal(JSON.parse(audit.after!).enabled, false);
    const on = await api.request('PATCH', `${TERMS}/${row.id}`, { token: owner, body: { enabled: true } });
    assert.equal(on.body.enabled, true);
  });

  test('editing the word, category, language and match type; normalised form follows', async () => {
    const row = await find('idiotface');
    const r = await api.request('PATCH', `${TERMS}/${row.id}`, { token: owner, body: { term: 'Idiot Face', matchType: 'PHRASE', category: 'OTHER', language: 'BOTH' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.term, r.body.matchType, r.body.category, r.body.language], ['Idiot Face', 'PHRASE', 'OTHER', 'BOTH']);
    const stored = await prisma.moderationTerm.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(stored.normalized, 'idiot face');
    assert.ok(stored.updatedById);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'content_moderation_term', entityId: row.id, action: 'update' }, orderBy: { createdAt: 'desc' } });
    assert.match(audit.summary, /Word edited: "idiotface" .* → "Idiot Face" \(Other abusive or offensive language; Phrase; Both\)/);
  });

  test('saving with nothing changed writes nothing', async () => {
    const row = await find('nitakuua');
    const before = await termAudits();
    const r = await api.request('PATCH', `${TERMS}/${row.id}`, { token: owner, body: { enabled: true, category: 'THREATS' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.changed, false);
    assert.equal(await termAudits(), before);
    assert.equal((await api.request('PATCH', `${TERMS}/${row.id}`, { token: owner, body: {} })).status, 422);
  });

  test('editing into an existing entry is refused; invalid edits are refused', async () => {
    const row = await find('nitakuua');
    const dup = await api.request('PATCH', `${TERMS}/${row.id}`, { token: owner, body: { term: 'SCOUNDREL', category: 'INSULTS' } });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'duplicate');
    const bad = await api.request('PATCH', `${TERMS}/${row.id}`, { token: owner, body: { term: 'ab', matchType: 'CONTAINS' } });
    assert.equal(bad.status, 422);
    assert.equal((await find('nitakuua')).category, 'THREATS', 'unchanged');
  });

  test('an edit based on an old version is refused instead of overwriting', async () => {
    const row = await find('nitakuua');
    const seen = row.updatedAt.toISOString();
    assert.equal((await api.request('PATCH', `${TERMS}/${row.id}`, { token: owner, body: { language: 'BOTH', updatedAt: seen } })).status, 200);
    const stale = await api.request('PATCH', `${TERMS}/${row.id}`, { token: owner, body: { language: 'SW', updatedAt: seen } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'stale_term');
    assert.equal((await find('nitakuua')).language, 'BOTH');
  });

  test('two editors at the same moment: one wins, the other is told to reload', async () => {
    const row = await find('nitakuua');
    const seen = row.updatedAt.toISOString();
    const results = await Promise.all([
      api.request('PATCH', `${TERMS}/${row.id}`, { token: owner, body: { language: 'SW', updatedAt: seen } }),
      api.request('PATCH', `${TERMS}/${row.id}`, { token: owner, body: { language: 'EN', updatedAt: seen } }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  });

  test('removing a word: gone from the library, kept in full in the history', async () => {
    const row = await find('scoundrel');
    const r = await api.request('DELETE', `${TERMS}/${row.id}`, { token: owner, body: { reason: 'duplicate of the insult entry' } });
    assert.equal(r.status, 204);
    assert.equal(await prisma.moderationTerm.findUnique({ where: { id: row.id } }), null);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'content_moderation_term', entityId: row.id, action: 'delete' } });
    assert.match(audit.summary, /^Word removed: "scoundrel" \(Other abusive or offensive language; Whole word; Both\). Reason: duplicate of the insult entry$/);
    assert.deepEqual(JSON.parse(audit.before!), { term: 'scoundrel', category: 'OTHER', language: 'BOTH', matchType: 'WORD', enabled: true });
    assert.equal((await api.request('DELETE', `${TERMS}/${row.id}`, { token: owner })).status, 404);
    assert.equal((await api.request('PATCH', `${TERMS}/${row.id}`, { token: owner, body: { enabled: false } })).status, 404);
  });

  test('the history shows word changes with names only', async () => {
    const r = await api.request('GET', `${HISTORY}?limit=100`, { token: moderator.token });
    assert.equal(r.status, 200);
    const words = r.body.items.filter((i: { what: string }) => i.what === 'word');
    assert.ok(words.length >= 5);
    assert.ok(words.some((i: { summary: string }) => i.summary.startsWith('Word removed: "scoundrel"')));
    assert.ok(!JSON.stringify(r.body).includes('@'), 'no email addresses');
  });
});

describe('the test box', () => {
  before(async () => {
    for (const body of [
      { term: 'fuck', category: 'PROFANITY', matchType: 'CONTAINS', language: 'EN' },
      { term: 'kuma', category: 'PROFANITY', language: 'SW' },
      { term: 'go back to your country', category: 'HATE', matchType: 'PHRASE', language: 'EN' },
      { term: 'dimwit', category: 'INSULTS', language: 'EN', enabled: false },
    ]) assert.equal((await add(body)).status, 201, JSON.stringify(body));
  });
  const run = (text: string, extra: Record<string, unknown> = {}, token = owner) => api.request('POST', TEST, { token, body: { text, ...extra } });

  test('a clean sentence publishes normally', async () => {
    const r = await run('Karibu sana, tutaonana kesho kwenye mazoezi!');
    assert.equal(r.status, 200);
    assert.equal(r.body.flagged, false);
    assert.equal(r.body.wouldHold, false);
    assert.deepEqual(r.body.matches, []);
    assert.match(r.body.verdict, /publish normally/);
  });

  test('with the switch OFF a listed word is found but the post would still publish', async () => {
    assert.equal((await setSwitch(false)).status, 200);
    const r = await run('what the f.u.c.k is this');
    assert.equal(r.body.switchOn, false);
    assert.equal(r.body.flagged, true);
    assert.equal(r.body.wouldHold, false);
    assert.match(r.body.verdict, /OFF, so this post would publish normally/);
  });

  test('with the switch ON it would be held; matches give the word, category and where it is', async () => {
    assert.equal((await setSwitch(true)).status, 200);
    const text = 'Wewe K U M A, go back to your country';
    const r = await run(text);
    assert.equal(r.body.switchOn, true);
    assert.equal(r.body.wouldHold, true);
    assert.match(r.body.verdict, /would be held for review/);
    const terms = r.body.matches.map((m: { term: string }) => m.term);
    assert.deepEqual(terms, ['kuma', 'go back to your country']);
    for (const m of r.body.matches) assert.equal(text.slice(m.start, m.end), m.found);
    assert.equal(r.body.matches[0].found, 'K U M A');
    assert.equal(r.body.matches[0].categoryLabel, 'Profanity and vulgar language');
    assert.deepEqual(r.body.categories.map((c: { key: string }) => c.key), ['PROFANITY', 'HATE']);
  });

  test('switched-off words and switched-off categories are shown separately and do not hold', async () => {
    const r1 = await run('you dimwit');
    assert.equal(r1.body.flagged, false);
    assert.deepEqual(r1.body.inactiveMatches.map((m: { term: string; why: string }) => [m.term, m.why]), [['dimwit', 'word_off']]);
    assert.equal((await setCategory('HATE', false)).status, 200);
    const r2 = await run('go back to your country');
    assert.equal(r2.body.flagged, false);
    assert.equal(r2.body.wouldHold, false);
    assert.deepEqual(r2.body.inactiveMatches.map((m: { term: string; why: string }) => [m.term, m.why]), [['go back to your country', 'category_off']]);
    assert.equal((await setCategory('HATE', true)).status, 200);
    assert.equal((await run('go back to your country')).body.wouldHold, true);
  });

  test('a word can be tried before it is added — including how Contains would over-match', async () => {
    const r = await run('Our class went to assess the glass', { candidate: { term: 'ass', matchType: 'CONTAINS', category: 'INSULTS' } });
    assert.equal(r.body.candidate.ok, true);
    // One entry per word, at its first appearance (the highlight shows where).
    assert.deepEqual(r.body.candidate.matches.map((m: { found: string }) => m.found), ['class']);
    assert.equal(r.body.candidate.alreadyInLibrary, false);
    const whole = await run('Our class went to assess the glass', { candidate: { term: 'ass', matchType: 'WORD', category: 'INSULTS' } });
    assert.deepEqual(whole.body.candidate.matches, []);
    const existing = await run('kuma', { candidate: { term: 'KUMA', category: 'PROFANITY' } });
    assert.equal(existing.body.candidate.alreadyInLibrary, true);
    const invalid = await run('hello', { candidate: { term: 'ab', matchType: 'CONTAINS' } });
    assert.equal(invalid.body.candidate.ok, false);
    assert.match(invalid.body.candidate.reason, /at least 3 letters/);
  });

  test('testing saves nothing, logs nothing and holds nothing', async () => {
    const audits = await prisma.auditLog.count();
    const holds = await prisma.moderationHold.count();
    const terms = await prisma.moderationTerm.count();
    await run('fuck this, kuma', { candidate: { term: 'newword', category: 'OTHER' } });
    assert.equal(await prisma.auditLog.count(), audits);
    assert.equal(await prisma.moderationHold.count(), holds);
    assert.equal(await prisma.moderationTerm.count(), terms);
  });

  test('input limits', async () => {
    assert.equal((await run('')).status, 422);
    assert.equal((await run('a'.repeat(5001))).status, 422);
    assert.equal((await run('ok', { extra: true })).status, 422);
    assert.equal((await run('ok'.repeat(2500))).status, 200);
  });

  test('moderators can use the test box', async () => {
    const r = await run('kuma', {}, moderator.token);
    assert.equal(r.status, 200);
    assert.equal(r.body.flagged, true);
  });
});

describe('the active filter used by posting (task M5)', () => {
  test('a word added from the dashboard is used at once', async () => {
    const t = `zorbleflap${uniq().replace(/\d/g, '')}`;
    assert.equal((await add({ term: t, category: 'OTHER' })).status, 201);
    const { filter } = await getActiveWordFilter();
    assert.equal(filter.scan(`hey ${t}`).flagged, true);
  });

  test('a change made on another server is picked up within seconds', async () => {
    await getActiveWordFilter();
    const check = checkTerm('quibblesnort', 'WORD');
    assert.ok(check.ok);
    await prisma.moderationTerm.create({ data: { term: 'quibblesnort', normalized: check.normalized, category: 'OTHER' } });
    await new Promise((r) => setTimeout(r, 3_100));
    const { filter } = await getActiveWordFilter();
    assert.equal(filter.scan('quibblesnort').flagged, true);
  });

  test('switching a category off removes its words from the active filter at once', async () => {
    assert.equal((await getActiveWordFilter()).filter.scan('kuma').flagged, true);
    assert.equal((await setCategory('PROFANITY', false)).status, 200);
    assert.equal((await getActiveWordFilter()).filter.scan('kuma').flagged, false);
    assert.equal((await setCategory('PROFANITY', true)).status, 200);
    assert.equal((await getActiveWordFilter()).filter.scan('kuma').flagged, true);
  });

  test('switched-off words are not in the active filter', async () => {
    assert.equal((await getActiveWordFilter()).filter.scan('you dimwit').flagged, false);
  });

  test('cleanup: switch back off', async () => {
    assert.equal((await setSwitch(false)).status, 200);
  });
});

// ---------------------------------------------------------------------------
// The draft starter list
// ---------------------------------------------------------------------------

const REPO = resolve(__dirname, '../../..');
const LIST_PATH = join(REPO, 'docs/trust-safety/starter-word-list.draft.json');
const SHEET_PATH = join(REPO, 'docs/trust-safety/STARTER-WORD-LIST-REVIEW.md');

interface StarterEntry {
  term: string;
  category: ModerationCategory;
  language: string;
  matchType: ModerationMatchType;
  confidence: string;
  meaning: string;
  note: string;
}
const starter = JSON.parse(readFileSync(LIST_PATH, 'utf8')) as { status: string; entries: StarterEntry[]; consideredNotProposed: { term: string }[] };

describe('the draft starter list (for review — not loaded)', () => {
  test('is marked as a draft', () => {
    assert.match(starter.status, /DRAFT/);
    assert.match(starter.status, /NOT LOADED/);
  });

  test('nothing in the API, its scripts or the seed reads it', () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (name === 'node_modules' || name === 'dist') continue;
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|js|mjs|cjs|json)$/.test(name) && /starter-word-list/i.test(readFileSync(path, 'utf8'))) hits.push(path);
      }
    };
    for (const dir of ['apps/api/src', 'apps/api/scripts', 'apps/api/prisma', 'apps/web/src', 'packages/shared/src']) walk(join(REPO, dir));
    assert.deepEqual(hits, []);
  });

  test('every entry is valid for the matcher, with known category, language and match type', () => {
    const cats = new Set(MODERATION_CATEGORIES.map((c) => c.key));
    const langs = new Set(MODERATION_LANGUAGES.map((l) => l.key));
    const types = new Set(MODERATION_MATCH_TYPES.map((m) => m.key));
    for (const e of starter.entries) {
      assert.ok(cats.has(e.category), e.term);
      assert.ok(langs.has(e.language as never), e.term);
      assert.ok(types.has(e.matchType), e.term);
      assert.ok(['high', 'check'].includes(e.confidence), e.term);
      const check = checkTerm(e.term, e.matchType);
      assert.ok(check.ok, `${e.term}: ${check.ok ? '' : check.reason}`);
    }
    assert.ok(starter.entries.length >= 60);
    assert.ok(starter.entries.some((e) => e.language === 'SW'));
    assert.ok(starter.entries.some((e) => e.language === 'EN'));
  });

  test('no duplicates (same word and category, in any spelling)', () => {
    const seen = new Set<string>();
    for (const e of starter.entries) {
      const check = checkTerm(e.term, e.matchType);
      assert.ok(check.ok);
      const key = `${check.normalized}|${e.category}`;
      assert.ok(!seen.has(key), `duplicate: ${e.term}`);
      seen.add(key);
    }
  });

  const compiled = compileWordFilter(starter.entries.map((e, i) => ({ id: String(i), term: e.term, category: e.category, matchType: e.matchType })));

  test('catches abusive messages in Swahili and English, including disguised spellings', () => {
    for (const text of [
      'kuma mamako',
      'wewe ni mbwa kabisa',
      'Nitakuua kesho',
      'nitakuchoma kisu',
      'nitumie picha za uchi',
      'mwana haramu wewe',
      'nitakutomba',
      'k.u.m.a',
      'wewe ni mpumbavu',
      'what the f*ck',
      'f u c k off',
      'You are a b1tch',
      'kill yourself',
      'I know where you live',
      'send me nudes',
      'go back to your country',
      'Ill kill you',
      'shiiiit',
    ]) {
      assert.equal(compiled.scan(text).flagged, true, text);
    }
  });

  test('does not flag everyday Swahili and English sentences', () => {
    for (const text of [
      'Mbwa wangu anapenda kukimbia asubuhi.',
      'Tutakula nyama choma na ndizi leo jioni.',
      'Shoga yangu amekuja kunitembelea.',
      'Nitakupiga 3-0 kwenye FIFA leo!',
      'Utakufa kwa kicheko ukiona video hii.',
      'Nguruwe na mbuzi wako shambani.',
      'Mavi ya ng\u2019ombe hutumika kama mbolea.',
      'Mjinga mmoja alipotea njia, tulimsaidia.',
      'Our class went to assess the glass pass.',
      'Scunthorpe United won at the weekend.',
      'Shiitake mushrooms with rice, please.',
      'We visited the ancient tomb near the cockpit.',
      'Dick Smith brought his cat to the park.',
      'The news report about the rape trial was hard to read.',
      'I will kill it at the karaoke tonight!',
      'Blue tits and robins in the garden.',
      'The dyke protects the town from the sea.',
      'Flame retardant clothing is required.',
      'Assistant coach Hassan scored a hat-trick.',
      'Karibu Arusha! Welcome to Enhakkore.',
    ]) {
      const result = compiled.scan(text);
      assert.equal(result.flagged, false, `${text} → ${result.matches.map((m) => m.term).join(', ')}`);
    }
  });

  test('the review sheet lists every entry and every "not proposed" item', () => {
    const sheet = readFileSync(SHEET_PATH, 'utf8');
    assert.match(sheet, /DRAFT\. Not loaded\. Not active\./);
    for (const e of starter.entries) assert.ok(sheet.includes(`**${e.term.replace(/\|/g, '\\|')}**`), e.term);
    for (const c of starter.consideredNotProposed) assert.ok(sheet.includes(c.term), c.term);
    const rows = sheet.split('\n').filter((l) => /^\| \d+ \| \*\*/.test(l));
    assert.equal(rows.length, starter.entries.length);
  });

  test('after all of this, the library holds only what these tests added — never the starter list', async () => {
    const listed = await prisma.moderationTerm.findMany({ select: { term: true } });
    const starterOnly = starter.entries.map((e) => e.term).filter((t) => !['fuck', 'kuma', 'go back to your country', 'mpumbavu', 'nitakuua'].includes(t));
    assert.ok(!listed.some((r) => starterOnly.includes(r.term)));
  });
});
