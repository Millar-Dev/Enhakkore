/**
 * Final verification, auth F1: local sports competitions may only be changed by
 * staff who can EDIT communities or activities. Any view-only right in those
 * sections (Customer Support has activities.view) used to count as "staff" and
 * let the holder hide, feature, rename or rescore competitions.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma } from './helpers';
import { openAccessDesk, roleNamed, uniq, type Desk, type Staff } from './acDesk';

let d: Desk;
let viewer: Staff;
let editor: Staff;
let slug: string;
before(async () => {
  d = await openAccessDesk();
  viewer = await d.withRole('sports-view', ['activities.view', 'communities.view', 'bookings.view']);
  editor = await d.withRole('sports-edit', ['communities.edit']);
  const owner = await d.api.register('sports-owner');
  slug = `fv-cup-${uniq()}`.toLowerCase();
  await prisma.sportsCompetition.create({ data: { slug, name: `FV Cup ${uniq()}`, kind: 'COMMUNITY', createdById: owner.id } });
});
after(async () => { await d.api.close(); });

describe('local sports competitions need an edit right', () => {
  test('Customer Support (view-only) cannot moderate or change a competition', async () => {
    const cs = await d.withRole('sports-cs', roleNamed('Customer Support').permissions);
    for (const who of [viewer, cs]) {
      const moderate = await d.call('POST', `/cc/sports/competitions/${slug}/moderate`, who, { status: 'HIDDEN', featured: true });
      assert.equal(moderate.status, 403, JSON.stringify(moderate.body));
      const edit = await d.call('PATCH', `/community/sports/competitions/${slug}`, who, { name: 'Taken over' });
      assert.equal(edit.status, 403, JSON.stringify(edit.body));
    }
    const row = await prisma.sportsCompetition.findUniqueOrThrow({ where: { slug } });
    assert.equal(row.status, 'PUBLISHED');
    assert.equal(row.featured, false);
    assert.notEqual(row.name, 'Taken over');
  });

  test('staff who can edit communities still moderate it', async () => {
    const moderate = await d.call('POST', `/cc/sports/competitions/${slug}/moderate`, editor, { featured: true });
    assert.equal(moderate.status, 200, JSON.stringify(moderate.body));
    assert.equal((await prisma.sportsCompetition.findUniqueOrThrow({ where: { slug } })).featured, true);
  });
});
