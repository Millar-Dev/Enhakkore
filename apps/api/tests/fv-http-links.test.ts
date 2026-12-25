/**
 * Final verification, app security F7: link fields checked with z.string().url() also
 * accepted javascript: and data: addresses. Only http and https are kept now.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startApi, type Api } from './helpers';

let api: Api;
before(async () => { api = await startApi(); });
after(async () => api.close());

const stamp = Date.now().toString(36).slice(-5);
const group = (name: string) => ({ kind: 'COMMUNITY', name, description: 'A friendly group for people who like the same things.', country: 'Tanzania', city: 'Dar es Salaam', contactName: 'Owner Person', contactPhone: '+255700000999' });

describe('links must be web addresses', () => {
  test('a group session link: javascript: and data: are refused, https is kept', async () => {
    const creator = await api.register('fvlink');
    const created = await api.request('POST', '/community/groups', { token: creator.token, body: group(`FV Link Group ${stamp}`) });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const session = (link: string) => api.request('POST', `/community/groups/${created.body.slug}/sessions`, { token: creator.token, body: { title: 'Weekly meet-up', startsAt: new Date(Date.now() + 86400_000).toISOString(), mode: 'ONLINE', link } });
    for (const bad of ['javascript:alert(document.cookie)', 'data:text/html,<script>alert(1)</script>']) {
      const refused = await session(bad);
      assert.ok(refused.status === 400 || refused.status === 422, `${bad} → ${refused.status} ${JSON.stringify(refused.body)}`);
    }
    const kept = await session('https://meet.example.com/weekly');
    assert.equal(kept.status, 201, JSON.stringify(kept.body));
  });
});
