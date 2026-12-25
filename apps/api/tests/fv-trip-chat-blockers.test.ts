/**
 * Final verification, B-1: a message in a trip group notified every member, including a
 * member who had blocked the sender. Community and group chats already skip blockers;
 * trip groups now do the same.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { type Api, openDeparture, prisma, startApi } from './helpers';

let api: Api;
before(async () => { api = await startApi(); });
after(async () => api.close());

async function book(token: string, tripDateId: string) {
  return api.request('POST', '/bookings', { token, body: { tripDateId, travellers: 1, travellerDetails: [{ fullName: 'Test Traveller' }], paymentMethod: 'MOBILE_MONEY' } });
}

describe('trip group notices skip people who blocked the sender', () => {
  test('the blocker hears nothing; another member is told', async () => {
    const departure = await openDeparture('mikumi-adventure');
    const [sender, blocker, other] = await Promise.all([api.register('fvtb-s'), api.register('fvtb-b'), api.register('fvtb-o')]);
    const first = await book(sender.token, departure.id);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    for (const person of [blocker, other]) assert.equal((await book(person.token, departure.id)).status, 201);
    const conversationId = first.body.booking.conversationId as string;
    await prisma.block.create({ data: { blockerId: blocker.id, blockedId: sender.id } });
    const link = `/account/groups/${conversationId}`;
    const sent = await api.request('POST', `/conversations/${conversationId}/messages`, { token: sender.token, body: { body: 'Hello group', kind: 'TEXT' } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const count = (userId: string) => prisma.notification.count({ where: { userId, link, type: 'CHAT_MESSAGE' } });
    for (let i = 0; i < 120 && (await count(other.id)) === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(await count(other.id), 1, 'the other member is told');
    // Give the background notice the same time to reach the blocker, had it been sent.
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(await count(blocker.id), 0, 'the blocker is not told');
  });
});
