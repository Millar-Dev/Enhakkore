/**
 * Final verification, notifications A-1: the member record (GET /cc/people/members/:id) listed
 * every report about the member with the reporter's id and what they wrote, to anyone
 * with members.view (Customer Support, Travel Manager). The reports list already hides
 * the reporter unless the viewer can act on reports (reviews.edit); the record now does too.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma } from './helpers';
import { openAccessDesk, roleNamed, type Desk } from './acDesk';

let d: Desk;
before(async () => { d = await openAccessDesk(); });
after(async () => { await d.api.close(); });

describe('the member record keeps reporters private', () => {
  test('Customer Support sees the report but not who sent it or what they wrote; a moderator does', async () => {
    const reported = await d.api.register('fv-reported');
    const reporter = await d.api.register('fv-reporter');
    await prisma.report.create({ data: { reporterId: reporter.id, targetType: 'USER', targetId: reported.id, reason: 'Harassment', details: 'Private words from the reporter' } });

    const cs = await d.withRole('fv-cs', roleNamed('Customer Support').permissions);
    const seen = await d.call('GET', `/cc/people/members/${reported.id}`, cs);
    assert.equal(seen.status, 200, JSON.stringify(seen.body));
    assert.equal(seen.body.reports.length, 1);
    assert.equal(seen.body.reports[0].reason, 'Harassment');
    assert.equal(seen.body.reports[0].reporterId, null);
    assert.equal(seen.body.reports[0].details, null);
    assert.doesNotMatch(JSON.stringify(seen.body), new RegExp(reporter.id));

    const moderator = await d.withRole('fv-rev', ['members.view', 'reviews.view', 'reviews.edit']);
    const full = await d.call('GET', `/cc/people/members/${reported.id}`, moderator);
    assert.equal(full.status, 200, JSON.stringify(full.body));
    assert.equal(full.body.reports[0].reporterId, reporter.id);
    assert.equal(full.body.reports[0].details, 'Private words from the reporter');
  });
});
