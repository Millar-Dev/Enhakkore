/**
 * Repair 4 Part C, A-15: a place imported from the map goes live only once the
 * team has marked it "Verified by Enhakkore". The edit form already refused it;
 * the status button and the bulk action must refuse it the same way.
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { prisma } from './helpers';
import { openAccessDesk, roleNamed, type Desk } from './acDesk';

let d: Desk;
let editor: { token: string; id: string };
before(async () => {
  d = await openAccessDesk();
  editor = await d.withRole('a15-editor', roleNamed('Explore Editor').permissions);
});
after(async () => { await d.api.close(); });

let n = 0;
const place = (opts: { imported?: boolean; source?: 'UNVERIFIED' | 'VERIFIED' | 'OWNER'; status?: string } = {}) => {
  n += 1;
  const mark = `${Date.now()}-${n}`;
  return prisma.place.create({
    data: {
      slug: `a15-${mark}`, name: `A15 place ${mark}`, latitude: -3.37, longitude: 36.68,
      osmRef: opts.imported === false ? null : `node/a15${mark}`,
      infoSource: opts.source ?? 'UNVERIFIED', status: opts.status ?? 'DRAFT',
    },
  });
};
const statusOf = async (id: string) => (await prisma.place.findUniqueOrThrow({ where: { id } })).status;
const publicPage = async (id: string) => {
  const { slug } = await prisma.place.findUniqueOrThrow({ where: { id } });
  return (await d.api.request('GET', `/public/places/${slug}`)).status;
};

test('edit form, status button and bulk action all refuse an unverified import', async () => {
  const a = await place();
  const b = await place();
  const c = await place();

  const form = await d.call('PATCH', `/cc/r/places/${a.id}`, editor, { values: { status: 'PUBLISHED' } });
  assert.equal(form.status, 422);
  assert.equal(form.body.error.code, 'validation_error');
  assert.match(form.body.error.fields.infoSource, /Verified by Enhakkore/);

  const button = await d.call('POST', `/cc/r/places/${b.id}/status`, editor, { status: 'PUBLISHED', confirm: true });
  assert.equal(button.status, 422, JSON.stringify(button.body));
  assert.equal(button.body.error.code, 'validation_error');
  assert.match(button.body.error.message, /imported from the map/);

  const bulk = await d.call('POST', '/cc/r/places/bulk', editor, { action: 'publish', ids: [c.id] });
  assert.equal(bulk.status, 200);
  assert.equal(bulk.body.done, 0);
  assert.equal(bulk.body.skipped.length, 1);
  assert.equal(bulk.body.skipped[0].id, c.id);
  assert.match(bulk.body.skipped[0].reason, /imported from the map/);

  for (const p of [a, b, c]) {
    assert.equal(await statusOf(p.id), 'DRAFT');
    assert.equal(await publicPage(p.id), 404);
  }
});

test('bulk publishes the eligible places and lists only the unverified import', async () => {
  const bad = await place();
  const verified = await place({ source: 'VERIFIED' });
  const byHand = await place({ imported: false });
  const bulk = await d.call('POST', '/cc/r/places/bulk', editor, { action: 'publish', ids: [bad.id, verified.id, byHand.id] });
  assert.equal(bulk.status, 200);
  assert.equal(bulk.body.done, 2);
  assert.deepEqual(bulk.body.skipped.map((s: { id: string }) => s.id), [bad.id]);
  assert.equal(await statusOf(bad.id), 'DRAFT');
  assert.equal(await statusOf(verified.id), 'PUBLISHED');
  assert.equal(await statusOf(byHand.id), 'PUBLISHED');
  assert.equal(await publicPage(verified.id), 200);
});

test('a verified import still publishes through the form and the status button', async () => {
  const viaButton = await place({ source: 'VERIFIED' });
  const button = await d.call('POST', `/cc/r/places/${viaButton.id}/status`, editor, { status: 'PUBLISHED', confirm: true });
  assert.equal(button.status, 200, JSON.stringify(button.body));
  assert.equal(await statusOf(viaButton.id), 'PUBLISHED');

  // Choosing "Verified by Enhakkore" in the same save as publishing is allowed, as before.
  const viaForm = await place();
  const form = await d.call('PATCH', `/cc/r/places/${viaForm.id}`, editor, { values: { status: 'PUBLISHED', infoSource: 'VERIFIED' } });
  assert.equal(form.status, 200, JSON.stringify(form.body));
  assert.equal(await statusOf(viaForm.id), 'PUBLISHED');
});

test('"verify and publish" still works for an unverified import', async () => {
  const p = await place();
  const res = await d.call('POST', `/cc/places/${p.id}/verify-publish`, editor, { detailsConfirmed: true });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const now = await prisma.place.findUniqueOrThrow({ where: { id: p.id } });
  assert.equal(now.status, 'PUBLISHED');
  assert.equal(now.infoSource, 'VERIFIED');
});

test('a place added by hand publishes from the status button', async () => {
  const p = await place({ imported: false });
  const res = await d.call('POST', `/cc/r/places/${p.id}/status`, editor, { status: 'PUBLISHED', confirm: true });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(await statusOf(p.id), 'PUBLISHED');
});

test('an unverified import that is already live can still be taken down or archived', async () => {
  const live = await place({ status: 'PUBLISHED' });
  const down = await d.call('POST', `/cc/r/places/${live.id}/status`, editor, { status: 'DRAFT', confirm: true });
  assert.equal(down.status, 200, JSON.stringify(down.body));
  assert.equal(await statusOf(live.id), 'DRAFT');

  const live2 = await place({ status: 'PUBLISHED' });
  const archive = await d.call('POST', '/cc/r/places/bulk', editor, { action: 'archive', ids: [live2.id] });
  assert.equal(archive.status, 200);
  assert.equal(archive.body.done, 1);
  assert.equal(archive.body.skipped.length, 0);
});
