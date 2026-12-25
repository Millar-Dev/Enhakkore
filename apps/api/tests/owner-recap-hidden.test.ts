/**
 * Owner decision (Final closure, approved): when a moderator hides a member's activity recap, the
 * author is told, in their own language, with the owner-approved wording. The note names the activity,
 * never the moderator, and links to the activity. The author's own removal sends no such note.
 * Both ways a moderator can hide a recap are covered: the recap's own menu and the report queue.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma } from './helpers';
import { openAccessDesk, roleNamed, uniq, type Desk } from './acDesk';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8).toLowerCase();
type Who = { token: string; id: string };
let activityId = '';
let slug = '';
let title = '';
let moderator: Who;

const member = (prefix: string) => d.api.register(`zrh${prefix}${T}`);
const req = (method: string, path: string, who: Who | null, body?: unknown) => d.api.request(method, path, { token: who?.token ?? null, body });

async function recapBy(author: Who) {
  await prisma.activityParticipant.create({ data: { activityId, userId: author.id, status: 'APPROVED' } }).catch(() => undefined);
  return prisma.activityRecap.create({ data: { activityId, userId: author.id, caption: `Hidden-notice recap ${uniq()}`, media: '[]', status: 'PUBLISHED' } });
}
const notesFor = (userId: string, recapId: string) => prisma.notification.findMany({ where: { userId, dedupeKey: { startsWith: `recap-hidden:${recapId}:` } } });

const EN = (t: string) => `Your recap of ${t} was hidden by a moderator because it may break the community rules.`;
const SW = (t: string) => `Kumbukumbu yako ya ${t} imefichwa na msimamizi kwa sababu huenda inakiuka kanuni za jumuiya.`;

before(async () => {
  d = await openAccessDesk();
  const org = await member('org');
  slug = `zrh-act-${T}`;
  title = `Hidden notice run ${T}`;
  const act = await prisma.activity.create({ data: { slug, title, description: 'A real activity.', organiserName: 'Org', organiserUserId: org.id, status: 'COMPLETED', startsAt: new Date(Date.now() - 86_400_000) } });
  activityId = act.id;
  moderator = await d.staffWith(`zrhmod${T}`, roleNamed('Moderator').permissions);
});
after(async () => { await d.api.close(); });

describe('a hidden recap: the author is told', () => {
  test('hidden from the recap menu: one English note naming the activity, linking to it, never naming the moderator', async () => {
    const author = await member('en');
    const recap = await recapBy(author);
    const hid = await req('DELETE', `/recaps/${recap.id}`, moderator);
    assert.equal(hid.status, 200, JSON.stringify(hid.body));
    assert.equal(hid.body.status, 'HIDDEN');
    const notes = await notesFor(author.id, recap.id);
    assert.equal(notes.length, 1, 'exactly one note');
    assert.equal(notes[0]!.body, EN(title));
    assert.equal(notes[0]!.title, title);
    assert.equal(notes[0]!.link, `/activities/${slug}`);
    const staff = await prisma.user.findUniqueOrThrow({ where: { id: moderator.id }, select: { name: true } });
    assert.ok(!JSON.stringify(notes[0]).includes(staff.name), 'the moderator is not named');
  });

  test('a Swahili-speaking author gets the approved Swahili line', async () => {
    const author = await member('sw');
    await prisma.user.update({ where: { id: author.id }, data: { locale: 'sw' } });
    const recap = await recapBy(author);
    assert.equal((await req('DELETE', `/recaps/${recap.id}`, moderator)).status, 200);
    const notes = await notesFor(author.id, recap.id);
    assert.equal(notes.length, 1);
    assert.equal(notes[0]!.body, SW(title));
  });

  test('hidden from the report queue: the author is told too; putting it back sends no hidden note', async () => {
    const [author, reporter] = [await member('rq'), await member('rqr')];
    const recap = await recapBy(author);
    assert.equal((await req('POST', '/community/reports', reporter, { targetType: 'RECAP', targetId: recap.id, reason: 'Spam or scam' })).status, 201);
    const report = await prisma.report.findFirstOrThrow({ where: { targetType: 'RECAP', targetId: recap.id, reporterId: reporter.id } });
    const hid = await d.api.request('POST', `/cc/moderation/reports/${report.id}/content`, { token: moderator.token, body: { action: 'hide', note: 'Breaks the rules.' } });
    assert.equal(hid.status, 200, JSON.stringify(hid.body));
    let notes = await notesFor(author.id, recap.id);
    assert.equal(notes.length, 1);
    assert.equal(notes[0]!.body, EN(title));
    const back = await d.api.request('POST', `/cc/moderation/reports/${report.id}/content`, { token: moderator.token, body: { action: 'restore', note: 'Fine after all.' } });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    notes = await notesFor(author.id, recap.id);
    assert.equal(notes.length, 1, 'no second hidden note on restore');
  });

  test('the author removing their own recap sends no note; a refused hide sends none either', async () => {
    const [author, other] = [await member('own'), await member('oth')];
    const recap = await recapBy(author);
    assert.equal((await req('DELETE', `/recaps/${recap.id}`, other)).status, 403);
    assert.equal((await notesFor(author.id, recap.id)).length, 0);
    assert.equal((await req('DELETE', `/recaps/${recap.id}`, author)).status, 200);
    assert.equal((await notesFor(author.id, recap.id)).length, 0);
  });
});
