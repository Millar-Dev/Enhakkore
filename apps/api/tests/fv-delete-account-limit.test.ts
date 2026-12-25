/**
 * Final verification, auth L1: "Delete my account" checks the password but was covered
 * only by the general limit (300 requests a minute per member, about 18,000 guesses an
 * hour). It now uses the sign-in guess limit (15-minute window; 20 on the live site).
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';

let api: Api;
before(async () => { api = await startApi(); });
after(async () => api.close());

describe('delete my account: password guesses are limited', () => {
  test('a wrong password is counted against the 15-minute credential limit; the account stays', async () => {
    const member = await api.register('fvdel');
    const response = await fetch(`${api.base}/me/delete-account`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
      body: JSON.stringify({ password: 'Wrong-guess', confirm: 'DELETE' }),
    });
    assert.equal(response.status, 400);
    const policy = response.headers.get('ratelimit-policy') ?? '';
    assert.match(policy, /w=900/, `limit applied: ${policy}`);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: member.id } });
    assert.notEqual(row.status, 'DELETED');
  });
});
