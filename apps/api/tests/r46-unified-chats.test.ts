import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Unified chats: one conversation per activity and per event, opened from the
 * page or from Chats; access decided on the server from the listing every time.
 */

let api: Api;
let adminToken: string;
const stamp = Date.now().toString(36).slice(-5);
let n = 0;

async function member(prefix: string) {
  n += 1;
  const r = await api.request('POST', '/auth/register', { body: { name: `${prefix} Person`, email: `${prefix}-${stamp}-${n}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1994-04-04', username: `${prefix.slice(0, 8)}_${stamp}${n}`.slice(0, 20) } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token as string, id: r.body.user.id as string };
}

async function activity(organiserId: string, extra: Record<string, unknown> = {}) {
  n += 1;
  return prisma.activity.create({ data: { slug: `u-act-${stamp}-${n}`, title: `Unified activity ${stamp} ${n}`, description: 'A walk.', organiserName: 'Host', organiserUserId: organiserId, status: 'PUBLISHED', chatEnabled: true, startsAt: new Date(Date.now() + 3 * 86_400_000), ...extra } });
}

async function event(managerId: string, price: number, extra: Record<string, unknown> = {}) {
  n += 1;
  const row = await prisma.event.create({ data: { slug: `u-evt-${stamp}-${n}`, title: `Unified event ${stamp} ${n}`, description: 'A concert.', startsAt: new Date(Date.now() + 5 * 86_400_000), status: 'PUBLISHED', chatEnabled: true, managerId, registrationMode: 'ENHAKKORE', ...extra } });
  const ticket = await prisma.eventTicket.create({ data: { eventId: row.id, name: price ? 'Paid' : 'Free', price, currency: 'TZS', active: true } });
  return { ...row, ticketId: ticket.id };
}

const open = (token: string, subjectType: string, subjectId: string) => api.request('POST', '/experience-chats/open', { token, body: { subjectType, subjectId } });
const page = (token: string, type: string, id: string) => api.request('GET', `/experience-chats/subject?type=${type}&id=${id}`, { token });
const post = (token: string, id: string, body: string, kind = 'TEXT') => api.request('POST', `/experience-chats/${id}/messages`, { token, body: { body, kind } });
const register = (token: string, slug: string, ticketId: string) => api.request('POST', `/community/events/${slug}/register`, { token, body: { ticketId, quantity: 1, name: 'Test Person', phone: '+255712345678' } });

before(async () => {
  api = await startApi();
  adminToken = await api.login(ACCOUNTS.admin);
});
after(async () => {
  await api.close();
});

describe('unified activity and event chats', () => {
  test('1. joining an open activity gives chat access, and the page and Chats share one conversation', async () => {
    const host = await member('host');
    const guest = await member('guest');
    const a = await activity(host.id);
    const joined = await api.request('POST', `/community/activities/${a.slug}/join`, { token: guest.token, body: {} });
    assert.equal(joined.status, 201, JSON.stringify(joined.body));
    assert.ok(joined.body.chatId);
    const fromPage = await page(guest.token, 'ACTIVITY', a.id);
    assert.equal(fromPage.body.canOpen, true);
    assert.equal(fromPage.body.conversationId, joined.body.chatId);
    const opened = await open(guest.token, 'ACTIVITY', a.id);
    assert.equal(opened.body.id, joined.body.chatId);
    const inbox = await api.request('GET', '/experience-chats', { token: guest.token });
    const rows = inbox.body.items.filter((r: { subjectId: string }) => r.subjectId === a.id);
    assert.equal(rows.length, 1, 'one row, never two');
    assert.equal(rows[0].id, joined.body.chatId);
    assert.equal(rows[0].category, 'ACTIVITY');
    assert.equal(rows[0].lifecycle, 'UPCOMING');
    assert.equal(await prisma.conversation.count({ where: { subjectType: 'ACTIVITY', subjectId: a.id } }), 1);
  });

  test('2–3. an approval activity opens the chat only after the organiser approves', async () => {
    const host = await member('host');
    const guest = await member('guest');
    const a = await activity(host.id, { joinMode: 'APPROVAL' });
    const asked = await api.request('POST', `/community/activities/${a.slug}/join`, { token: guest.token, body: {} });
    assert.ok([200, 201].includes(asked.status), JSON.stringify(asked.body));
    assert.equal((await page(guest.token, 'ACTIVITY', a.id)).body.canOpen, false);
    assert.equal((await open(guest.token, 'ACTIVITY', a.id)).status, 403);
    const p = await prisma.activityParticipant.findFirstOrThrow({ where: { activityId: a.id, userId: guest.id } });
    const decided = await api.request('POST', `/community/hosting/participants/${p.id}`, { token: host.token, body: { status: 'APPROVED' } });
    assert.equal(decided.status, 200, JSON.stringify(decided.body));
    const access = await page(guest.token, 'ACTIVITY', a.id);
    assert.equal(access.body.canOpen, true);
    assert.ok(access.body.conversationId);
    const told = await prisma.notification.count({ where: { userId: guest.id, link: `/account/chats/${access.body.conversationId}` } });
    assert.equal(told, 1, 'the member is told the chat is open, once');
  });

  test('4. a free event registration opens the chat at once', async () => {
    const host = await member('host');
    const guest = await member('guest');
    const e = await event(host.id, 0);
    const r = await register(guest.token, e.slug, e.ticketId);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'CONFIRMED');
    assert.ok(r.body.chatId);
    assert.equal((await page(guest.token, 'EVENT', e.id)).body.conversationId, r.body.chatId);
  });

  test('5–6. a paid event opens the chat only after the payment is confirmed', async () => {
    const host = await member('host');
    const guest = await member('guest');
    const e = await event(host.id, 20000);
    const r = await register(guest.token, e.slug, e.ticketId);
    assert.equal(r.body.status, 'PENDING_PAYMENT');
    assert.equal(r.body.chatId, null);
    assert.equal((await page(guest.token, 'EVENT', e.id)).body.canOpen, false);
    assert.equal((await open(guest.token, 'EVENT', e.id)).status, 403);
    // Even the REGISTERED policy never lets an unpaid ticket in.
    await prisma.event.update({ where: { id: e.id }, data: { chatAccess: 'REGISTERED' } });
    assert.equal((await page(guest.token, 'EVENT', e.id)).body.canOpen, false);
    const reg = await prisma.eventRegistration.findFirstOrThrow({ where: { eventId: e.id, userId: guest.id } });
    const paid = await api.request('POST', `/cc/registrations/${reg.id}/payments`, { token: adminToken, body: { amount: 20000, method: 'CASH', note: 'Paid in cash at the office desk.', confirmWhenPaid: true } });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    const access = await page(guest.token, 'EVENT', e.id);
    assert.equal(access.body.canOpen, true);
    assert.equal((await post(guest.token, access.body.conversationId, 'Hello all')).status, 201);
  });

  test('7. someone not taking part cannot read or post through the API directly', async () => {
    const host = await member('host');
    const guest = await member('guest');
    const outsider = await member('outside');
    const a = await activity(host.id);
    const chatId = (await api.request('POST', `/community/activities/${a.slug}/join`, { token: guest.token, body: {} })).body.chatId;
    assert.equal((await api.request('GET', `/experience-chats/${chatId}`, { token: outsider.token })).status, 404);
    assert.equal((await api.request('GET', `/experience-chats/${chatId}/messages`, { token: outsider.token })).status, 404);
    assert.equal((await post(outsider.token, chatId, 'let me in')).status, 404);
    assert.equal((await open(outsider.token, 'ACTIVITY', a.id)).status, 403);
    assert.equal((await api.request('GET', `/experience-chats/subject/people?type=ACTIVITY&id=${a.id}`, { token: outsider.token })).body.visible, false);
  });

  test('8. a removed member loses access at once, keeps history up to then, and cannot re-open', async () => {
    const host = await member('host');
    const guest = await member('guest');
    const a = await activity(host.id);
    const chatId = (await api.request('POST', `/community/activities/${a.slug}/join`, { token: guest.token, body: {} })).body.chatId;
    await open(host.token, 'ACTIVITY', a.id);
    await post(host.token, chatId, 'before removal');
    const removed = await api.request('POST', `/experience-chats/${chatId}/members/${guest.id}/remove`, { token: host.token, body: {} });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    await post(host.token, chatId, 'after removal');
    assert.equal((await post(guest.token, chatId, 'still here?')).status, 403);
    const history = await api.request('GET', `/experience-chats/${chatId}/messages`, { token: guest.token });
    const bodies = history.body.items.map((m: { body: string }) => m.body);
    assert.ok(bodies.includes('before removal'));
    assert.ok(!bodies.includes('after removal'), 'nothing newer than the removal');
    assert.equal((await open(guest.token, 'ACTIVITY', a.id)).body.removed, true);
    assert.equal((await page(guest.token, 'ACTIVITY', a.id)).body.reason, 'REMOVED');
    const inboxRow = (await api.request('GET', '/experience-chats', { token: guest.token })).body.items.find((r: { id: string }) => r.id === chatId);
    assert.equal(inboxRow?.archived, true);
    assert.equal(await prisma.auditLog.count({ where: { entityId: chatId, summary: { contains: 'Removed' } } }), 1, 'audited');
    // Let back in: posts again.
    await api.request('POST', `/experience-chats/${chatId}/members/${guest.id}/remove`, { token: host.token, body: { restore: true } });
    assert.equal((await post(guest.token, chatId, 'back')).status, 201);
  });

  test('9. leaving keeps read-only history and never deletes anything', async () => {
    const host = await member('host');
    const guest = await member('guest');
    const a = await activity(host.id);
    const chatId = (await api.request('POST', `/community/activities/${a.slug}/join`, { token: guest.token, body: {} })).body.chatId;
    await post(guest.token, chatId, 'my message');
    const left = await api.request('POST', `/community/activities/${a.slug}/leave`, { token: guest.token, body: {} });
    assert.equal(left.status, 200);
    const row = await prisma.conversationMember.findFirstOrThrow({ where: { conversationId: chatId, userId: guest.id } });
    assert.ok(row.leftAt, 'membership kept, marked as left');
    assert.equal(await prisma.message.count({ where: { conversationId: chatId, body: 'my message' } }), 1);
    const detail = await api.request('GET', `/experience-chats/${chatId}`, { token: guest.token });
    assert.equal(detail.status, 200);
    assert.ok(detail.body.historyUntil);
    assert.equal(detail.body.canPost, false);
    assert.equal((await post(guest.token, chatId, 'again')).status, 403);
    // Joining again: back in.
    await api.request('POST', `/community/activities/${a.slug}/join`, { token: guest.token, body: {} });
    assert.equal((await post(guest.token, chatId, 'rejoined')).status, 201);
  });

  test('10. appointed moderators can mute and remove ordinary members, not the organiser or other moderators', async () => {
    const host = await member('host');
    const mod = await member('mod');
    const guest = await member('guest');
    const other = await member('other');
    const a = await activity(host.id);
    const chatId = (await api.request('POST', `/community/activities/${a.slug}/join`, { token: mod.token, body: {} })).body.chatId;
    await api.request('POST', `/community/activities/${a.slug}/join`, { token: guest.token, body: {} });
    await api.request('POST', `/community/activities/${a.slug}/join`, { token: other.token, body: {} });
    await open(host.token, 'ACTIVITY', a.id);
    // Only the organiser appoints moderators.
    assert.equal((await api.request('POST', `/experience-chats/${chatId}/members/${mod.id}/role`, { token: guest.token, body: { role: 'MODERATOR' } })).status, 403);
    assert.equal((await api.request('POST', `/experience-chats/${chatId}/members/${mod.id}/role`, { token: host.token, body: { role: 'MODERATOR' } })).status, 200);
    const muted = await api.request('POST', `/experience-chats/${chatId}/members/${guest.id}/silence`, { token: mod.token, body: { minutes: 60 } });
    assert.equal(muted.status, 200, JSON.stringify(muted.body));
    assert.equal((await post(guest.token, chatId, 'can I talk')).status, 403);
    assert.equal((await api.request('GET', `/experience-chats/${chatId}/messages`, { token: guest.token })).status, 200, 'still reads');
    assert.equal((await api.request('POST', `/experience-chats/${chatId}/members/${host.id}/remove`, { token: mod.token, body: {} })).status, 403);
    assert.equal((await api.request('POST', `/experience-chats/${chatId}/members/${mod.id}/silence`, { token: guest.token, body: { minutes: 5 } })).status, 403);
    assert.equal((await api.request('POST', `/experience-chats/${chatId}/members/${other.id}/remove`, { token: mod.token, body: {} })).status, 200);
    // Moderators cannot close the chat; the organiser can.
    assert.equal((await api.request('POST', `/experience-chats/${chatId}/archive`, { token: mod.token, body: { archive: true } })).status, 403);
    await api.request('POST', `/experience-chats/${chatId}/members/${guest.id}/silence`, { token: host.token, body: { minutes: 0 } });
    assert.equal((await post(guest.token, chatId, 'unmuted')).status, 201);
  });

  test('11. announcements are organiser-only and show as event updates', async () => {
    const host = await member('host');
    const guest = await member('guest');
    const e = await event(host.id, 0);
    const chatId = (await register(guest.token, e.slug, e.ticketId)).body.chatId;
    await open(host.token, 'EVENT', e.id);
    assert.equal((await post(guest.token, chatId, 'I announce', 'ANNOUNCEMENT')).status, 403);
    assert.equal((await post(host.token, chatId, 'Doors open at 7', 'ANNOUNCEMENT')).status, 201);
    await post(guest.token, chatId, 'ordinary message');
    const updates = await api.request('GET', `/experience-chats/subject/updates?type=EVENT&id=${e.id}`, { token: guest.token });
    assert.deepEqual(updates.body.items.map((m: { body: string }) => m.body), ['Doors open at 7']);
  });

  test('12. cancelled listings and finished ones set to read-only take no posts but keep history', async () => {
    const host = await member('host');
    const guest = await member('guest');
    const a = await activity(host.id);
    const chatId = (await api.request('POST', `/community/activities/${a.slug}/join`, { token: guest.token, body: {} })).body.chatId;
    await post(guest.token, chatId, 'before it ended');
    await prisma.activity.update({ where: { id: a.id }, data: { startsAt: new Date(Date.now() - 2 * 86_400_000), endsAt: new Date(Date.now() - 86_400_000) } });
    // Finished, but the organiser kept the chat open (default).
    assert.equal((await post(guest.token, chatId, 'after, still open')).status, 201);
    const set = await api.request('POST', '/experience-chats/settings', { token: host.token, body: { subjectType: 'ACTIVITY', subjectId: a.id, chatAfterEnd: 'READ_ONLY' } });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal((await post(guest.token, chatId, 'blocked now')).status, 403);
    const detail = await api.request('GET', `/experience-chats/${chatId}`, { token: guest.token });
    assert.equal(detail.body.readOnly, true);
    assert.equal(detail.body.lifecycle, 'COMPLETED');
    assert.equal((await api.request('GET', `/experience-chats/${chatId}/messages`, { token: guest.token })).body.items.length >= 2, true);

    const e = await event(host.id, 0);
    const eventChat = (await register(guest.token, e.slug, e.ticketId)).body.chatId;
    await prisma.event.update({ where: { id: e.id }, data: { status: 'CANCELLED' } });
    const blocked = await post(guest.token, eventChat, 'cancelled?');
    assert.equal(blocked.status, 403);
    assert.match(blocked.body.error.message, /cancelled/i);
  });

  test('13. only the organiser changes chat settings, and every change is audited', async () => {
    const host = await member('host');
    const guest = await member('guest');
    const e = await event(host.id, 0);
    await register(guest.token, e.slug, e.ticketId);
    assert.equal((await api.request('POST', '/experience-chats/settings', { token: guest.token, body: { subjectType: 'EVENT', subjectId: e.id, chatAccess: 'REGISTERED' } })).status, 403);
    const ok = await api.request('POST', '/experience-chats/settings', { token: host.token, body: { subjectType: 'EVENT', subjectId: e.id, chatAccess: 'REGISTERED', chatAfterEnd: 'READ_ONLY' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const row = await prisma.event.findUniqueOrThrow({ where: { id: e.id } });
    assert.equal(row.chatAccess, 'REGISTERED');
    assert.equal(row.chatAfterEnd, 'READ_ONLY');
    assert.ok(await prisma.auditLog.count({ where: { entityId: e.id, summary: { contains: 'Group chat' } } }) >= 1);
    // Switched off: a member cannot open it from the page.
    await api.request('POST', '/experience-chats/settings', { token: host.token, body: { subjectType: 'EVENT', subjectId: e.id, enabled: false } });
    const access = await page(guest.token, 'EVENT', e.id);
    assert.equal(access.body.canOpen, false);
    assert.equal(access.body.reason, 'DISABLED');
  });

  test('14. the organiser sees only the listing’s chat, never members’ private chats', async () => {
    const host = await member('host');
    const a1 = await member('one');
    const a2 = await member('two');
    const a = await activity(host.id);
    await api.request('POST', `/community/activities/${a.slug}/join`, { token: a1.token, body: {} });
    await api.request('POST', `/community/activities/${a.slug}/join`, { token: a2.token, body: {} });
    const dm = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Private', directKey: [a1.id, a2.id].sort().join(':'), members: { create: [{ userId: a1.id }, { userId: a2.id }] } } });
    const hostDms = await api.request('GET', '/messages', { token: host.token });
    assert.ok(!JSON.stringify(hostDms.body).includes(dm.id));
    assert.ok([403, 404].includes((await api.request('GET', `/messages/${dm.id}`, { token: host.token })).status));
    const groupInbox = await api.request('GET', '/experience-chats', { token: host.token });
    assert.ok(!JSON.stringify(groupInbox.body).includes(dm.id));
  });

  test('15. a blocked member’s messages are hidden and participant lists show usernames only', async () => {
    const host = await member('host');
    const a1 = await member('one');
    const a2 = await member('two');
    const a = await activity(host.id);
    const chatId = (await api.request('POST', `/community/activities/${a.slug}/join`, { token: a1.token, body: {} })).body.chatId;
    await api.request('POST', `/community/activities/${a.slug}/join`, { token: a2.token, body: {} });
    await post(a2.token, chatId, 'from two');
    await prisma.block.create({ data: { blockerId: a1.id, blockedId: a2.id } });
    const msgs = await api.request('GET', `/experience-chats/${chatId}/messages`, { token: a1.token });
    assert.ok(!msgs.body.items.some((m: { body: string }) => m.body === 'from two'));
    const people = await api.request('GET', `/experience-chats/subject/people?type=ACTIVITY&id=${a.id}`, { token: a1.token });
    assert.equal(people.body.visible, true);
    assert.equal(people.body.count, 2);
    assert.ok(!people.body.items.some((p: { id: string }) => p.id === a2.id), 'blocked member left out of the list');
    assert.ok(!JSON.stringify(people.body).includes('@test.local'), 'no emails');
    // An event that hides its attendee list shows only the count to attendees.
    const e = await event(host.id, 0, { attendeesVisible: false });
    await register(a1.token, e.slug, e.ticketId);
    const hidden = await api.request('GET', `/experience-chats/subject/people?type=EVENT&id=${e.id}`, { token: a1.token });
    assert.equal(hidden.body.visible, false);
    assert.equal(hidden.body.count, 1);
    assert.equal((await api.request('GET', `/experience-chats/subject/people?type=EVENT&id=${e.id}`, { token: host.token })).body.visible, true);
  });

  test('16. a new message notifies each member once, and not those who muted the chat', async () => {
    const host = await member('host');
    const a1 = await member('one');
    const a2 = await member('two');
    const a = await activity(host.id);
    const chatId = (await api.request('POST', `/community/activities/${a.slug}/join`, { token: a1.token, body: {} })).body.chatId;
    await api.request('POST', `/community/activities/${a.slug}/join`, { token: a2.token, body: {} });
    await api.request('POST', `/experience-chats/${chatId}/mute`, { token: a2.token, body: { muted: true } });
    await post(host.token, chatId, 'first');
    await post(host.token, chatId, 'second');
    const link = `/account/chats/${chatId}`;
    const waitFor = async (check: () => Promise<boolean>) => { for (let i = 0; i < 40 && !(await check()); i++) await new Promise((r) => setTimeout(r, 50)); };
    await waitFor(async () => (await prisma.notification.count({ where: { userId: a1.id, link, type: 'CHAT_MESSAGE' } })) >= 1);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await prisma.notification.count({ where: { userId: a1.id, link, type: 'CHAT_MESSAGE' } }), 1, 'one unread notice, not one per message');
    assert.equal(await prisma.notification.count({ where: { userId: a2.id, link, type: 'CHAT_MESSAGE' } }), 0, 'muted: nothing');
  });
  test('the event page tells a signed-in member where their registration stands', async () => {
    const host = await member('evhost');
    const guest = await member('evguest');
    const free = await event(host.id, 0);
    const paid = await event(host.id, 15000);
    const before = await api.request('GET', `/public/events/${free.slug}`, { token: guest.token });
    assert.equal(before.status, 200);
    assert.equal(before.body.viewer.registration, null);
    assert.equal((await api.request('GET', `/public/events/${free.slug}`)).body.viewer, undefined, 'visitors get no viewer block');
    await register(guest.token, free.slug, free.ticketId);
    assert.equal((await api.request('GET', `/public/events/${free.slug}`, { token: guest.token })).body.viewer.registration.status, 'CONFIRMED');
    await register(guest.token, paid.slug, paid.ticketId);
    const pending = (await api.request('GET', `/public/events/${paid.slug}`, { token: guest.token })).body.viewer.registration;
    assert.equal(pending.status, 'PENDING_PAYMENT');
    assert.equal(pending.amountDue, 15000);
    assert.equal((await api.request('GET', `/public/events/${paid.slug}`, { token: host.token })).body.viewer.isOrganiser, true);
  });
});
