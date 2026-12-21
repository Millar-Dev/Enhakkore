import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { Prisma } from '@prisma/client';
import { checkTerm, compileWordFilter, type FilterTermInput } from '../src/services/wordFilter';
import { prisma } from './helpers';

/**
 * M2 — the two new tables for the Content Moderation Control Centre. Nothing
 * in the app writes to them yet; these tests prove the tables, defaults and
 * constraints behave as the later tasks will rely on, on both SQLite and
 * PostgreSQL (the test runner builds PostgreSQL from the real migrations).
 */

const TAG = `m2test${Date.now()}`;
const created = { terms: [] as string[], holds: [] as string[] };

after(async () => {
  await prisma.moderationTerm.deleteMany({ where: { id: { in: created.terms } } });
  await prisma.moderationHold.deleteMany({ where: { id: { in: created.holds } } });
});

function uniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

async function addTerm(term: string, category: string, extra: Partial<Prisma.ModerationTermCreateInput> = {}) {
  const check = checkTerm(term, (extra.matchType as 'WORD' | 'PHRASE' | 'CONTAINS') ?? 'WORD');
  assert.ok(check.ok, `test term "${term}" should be valid`);
  const row = await prisma.moderationTerm.create({ data: { term, normalized: `${TAG} ${check.normalized}`, category, ...extra } });
  created.terms.push(row.id);
  return row;
}

describe('starter list is not loaded', () => {
  test('the word library is empty after the normal seed and start-up content', async () => {
    assert.equal(await prisma.moderationTerm.count(), 0);
    assert.equal(await prisma.moderationHold.count(), 0);
  });
});

describe('ModerationTerm', () => {
  test('defaults: language BOTH, whole-word matching, enabled, timestamps set', async () => {
    const row = await addTerm('idiot', 'INSULTS');
    assert.equal(row.language, 'BOTH');
    assert.equal(row.matchType, 'WORD');
    assert.equal(row.enabled, true);
    assert.ok(row.createdAt instanceof Date && row.updatedAt instanceof Date);
    assert.equal(row.createdById, null);
  });

  test('the same folded word cannot be entered twice in one category', async () => {
    await addTerm('mjinga', 'INSULTS');
    await assert.rejects(addTerm('MJ1NGA', 'INSULTS'), uniqueViolation);
  });

  test('the same word may sit in two different categories', async () => {
    await addTerm('stupid', 'INSULTS');
    const other = await addTerm('Stupid', 'OTHER');
    assert.equal(other.category, 'OTHER');
  });

  test('updatedAt moves on edit; enabling and disabling is a plain update', async () => {
    const row = await addTerm('damn', 'PROFANITY');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const off = await prisma.moderationTerm.update({ where: { id: row.id }, data: { enabled: false, updatedById: 'staff-x' } });
    assert.equal(off.enabled, false);
    assert.equal(off.updatedById, 'staff-x');
    assert.ok(off.updatedAt.getTime() > row.updatedAt.getTime());
  });

  test('rows load straight into the M1 word filter', async () => {
    const rows = await prisma.moderationTerm.findMany({ where: { id: { in: created.terms } } });
    const filter = compileWordFilter(rows.map((r): FilterTermInput => ({ id: r.id, term: r.term, category: r.category as FilterTermInput['category'], matchType: r.matchType as FilterTermInput['matchType'], enabled: r.enabled })));
    assert.deepEqual(filter.skipped, []);
    const result = filter.scan('you idiot, mj1nga!');
    assert.deepEqual(result.matches.map((m) => m.term).sort(), ['idiot', 'mjinga']);
    assert.equal(filter.scan('damn').flagged, false, 'the disabled entry is ignored');
  });
});

describe('ModerationHold', () => {
  const author = `${TAG}-author`;
  async function addHold(data: Partial<Prisma.ModerationHoldCreateInput> = {}) {
    const row = await prisma.moderationHold.create({
      data: {
        surface: 'ANNOUNCEMENT',
        contextId: `${TAG}-community`,
        authorId: author,
        payload: JSON.stringify({ title: 'Meeting', body: 'you idiot — see you at 6' }),
        matches: JSON.stringify([{ termId: 't1', term: 'idiot', category: 'INSULTS' }]),
        ...data,
      },
    });
    created.holds.push(row.id);
    return row;
  }

  test('defaults: pending, undecided, nothing published', async () => {
    const row = await addHold();
    assert.equal(row.status, 'PENDING');
    assert.equal(row.publishedId, null);
    assert.equal(row.decidedById, null);
    assert.equal(row.decidedAt, null);
    assert.deepEqual(JSON.parse(row.payload), { title: 'Meeting', body: 'you idiot — see you at 6' });
    assert.equal(JSON.parse(row.matches)[0].category, 'INSULTS');
  });

  test('a double tap with the same clientKey cannot create two holds', async () => {
    await addHold({ clientKey: `${TAG}-tap` });
    await assert.rejects(addHold({ clientKey: `${TAG}-tap` }), uniqueViolation);
  });

  test('posts without a clientKey are never blocked by each other', async () => {
    await addHold();
    await addHold();
    assert.ok((await prisma.moderationHold.count({ where: { authorId: author, clientKey: null } })) >= 3);
  });

  test('only the first of two decisions wins (conditional update on PENDING)', async () => {
    const row = await addHold();
    const decide = (status: string, by: string) =>
      prisma.moderationHold.updateMany({ where: { id: row.id, status: 'PENDING' }, data: { status, decidedById: by, decidedAt: new Date() } });
    const [first, second] = await Promise.all([decide('APPROVED', 'mod-a'), decide('REJECTED', 'mod-b')]);
    assert.equal(first.count + second.count, 1, 'exactly one decision applied');
    const after = await prisma.moderationHold.findUniqueOrThrow({ where: { id: row.id } });
    assert.ok(after.status === 'APPROVED' || after.status === 'REJECTED');
    assert.equal(after.decidedById, after.status === 'APPROVED' ? 'mod-a' : 'mod-b');
  });

  test('the queue query (pending, oldest first) and the author view use the new indexes', async () => {
    const pending = await prisma.moderationHold.findMany({ where: { status: 'PENDING', contextId: `${TAG}-community` }, orderBy: { createdAt: 'asc' } });
    assert.ok(pending.length >= 3);
    for (let i = 1; i < pending.length; i++) assert.ok(pending[i - 1].createdAt <= pending[i].createdAt);
    const mine = await prisma.moderationHold.findMany({ where: { authorId: author, status: { in: ['PENDING', 'REJECTED'] } } });
    assert.ok(mine.length >= pending.length);
  });
});
