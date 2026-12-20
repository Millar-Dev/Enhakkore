import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { CONTENT_MODERATION_KEY, clearContentModerationCache } from '../src/services/contentModerationSettings';
import { clearWordFilterCache } from '../src/services/moderationTerms';
import { HOLD_AUDIT_ENTITY } from '../src/services/contentScreening';
import { DELETED_ACCOUNT_RETENTION_DAYS, applyDeletedAccountRetention } from '../src/services/heldPostRetention';
import { COPIED_TEXT_MARKER, EMAIL_MARKER, LINK_MARKER, PHONE_MARKER, cleanModeratorNote } from '../src/services/moderatorNotes';
import { ACCOUNTS, DEMO_PASSWORD, type Api, prisma, startApi } from './helpers';

/**
 * M18 — audit-data minimisation and moderator-note privacy.
 *
 *  - New audit lines for members' own actions keep the member's id but no
 *    email address and no IP address. Team members' lines are unchanged.
 *  - Removing a chat message no longer copies its text into the audit line.
 *  - Held-post decisions no longer copy the moderator's note into the audit line.
 *  - The security centre and its CSV export show a deleted member as
 *    "Deleted member", with no email or IP address. Stored records are not changed.
 *  - Moderation history hides notes copied into older audit lines once the
 *    post's content has been removed.
 *  - At the 90-day step, a deleted member's held-post notes lose copied post
 *    text, email addresses, phone numbers and links; the moderator's own words
 *    stay. Notes on active members' posts are never touched.
 *
 * Only a made-up test word is used (never the starter list), and the switch ends OFF.
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const stamp = Date.now().toString(36).slice(-6);
let n = 0;

const WORD = 'snorbleflink'; // INSULTS
const BASE = '/cc/content-moderation';
const PASSWORD = 'TestPass-123';
const DAY = 86_400_000;
const RETENTION = DELETED_ACCOUNT_RETENTION_DAYS * DAY;

const settings = async () => (await api.request('GET', `${BASE}/settings`, { token: owner })).body;
async function setSwitch(enabled: boolean) {
  const s = await settings();
  const r = await api.request('PUT', `${BASE}/switch`, { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { enabled, reason: 'M18 privacy test', version: s.version } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

type Person = { id: string; token: string; email: string };
const person = (prefix: string): Promise<Person> => api.register(`${prefix}${++n}`);
const deleteAccount = (p: Person) => api.request('POST', '/me/delete-account', { token: p.token, body: { password: PASSWORD, confirm: 'DELETE' } });
const deletionTime = async (userId: string) =>
  (await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'User', entityId: userId, action: 'ACCOUNT_DELETED' } })).createdAt.getTime();

let activityId = '';
let recapId = '';

async function heldComment(p: Person, text: string): Promise<string> {
  await prisma.activityParticipant.create({ data: { activityId, userId: p.id, status: 'APPROVED' } });
  const r = await api.request('POST', `/recaps/${recapId}/comments`, { token: p.token, body: { body: text } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  return r.body.holdId;
}
const reject = (id: string, note: string) => api.request('POST', `${BASE}/holds/${id}/reject`, { token: owner, body: { reason: 'ABUSIVE', note } });

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  ownerReauth = step.body.reauthToken;
  await prisma.platformSetting.deleteMany({ where: { key: CONTENT_MODERATION_KEY } });
  await prisma.moderationHold.deleteMany({});
  await prisma.moderationTerm.deleteMany({});
  clearContentModerationCache();
  clearWordFilterCache();
  const t = await api.request('POST', `${BASE}/terms`, { token: owner, body: { term: WORD, category: 'INSULTS' } });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  await setSwitch(true);

  const org = await person('m18org');
  const act = await prisma.activity.create({ data: { slug: `m18-act-${stamp}`, title: `M18 activity ${stamp}`, description: 'A real activity.', organiserName: 'Org', organiserUserId: org.id, status: 'COMPLETED', startsAt: new Date(Date.now() - DAY) } });
  activityId = act.id;
  const poster = await person('m18post');
  await prisma.activityParticipant.create({ data: { activityId, userId: poster.id, status: 'APPROVED' } });
  const clean = await api.request('POST', '/recaps', { token: poster.token, body: { activityId, caption: 'Lovely walk today!', media: [{ url: `https://res.cloudinary.com/demo/image/upload/v1/enhakkore/recaps/m18${stamp}.jpg`, kind: 'IMAGE' }] } });
  assert.equal(clean.status, 201, JSON.stringify(clean.body));
  recapId = clean.body.id;
});

after(async () => {
  await setSwitch(false);
  assert.equal((await settings()).enabled, false, 'the switch is left OFF');
  await prisma.moderationHold.deleteMany({});
  await prisma.moderationTerm.deleteMany({});
  await prisma.platformSetting.deleteMany({ where: { key: CONTENT_MODERATION_KEY } });
  clearContentModerationCache();
  clearWordFilterCache();
  await api.close();
});

/* ------------------------------------------------------------------ */

describe('new audit lines', () => {
  test('a member’s own action keeps their id, but no email and no IP address; a team member’s keeps both', async () => {
    const m = await person('m18self');
    const login = await api.request('POST', '/auth/login', { body: { email: m.email, password: PASSWORD } }); // a second session to sign out
    assert.equal(login.status, 200);
    const reauth = await api.request('POST', '/auth/reauth', { token: m.token, body: { password: PASSWORD } });
    assert.equal(reauth.status, 200);
    const r = await api.request('POST', '/me/sessions/others/revoke', { token: m.token, headers: { 'X-Reauth': reauth.body.reauthToken, 'x-forwarded-for': '198.51.100.21' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const line = await prisma.auditLog.findFirstOrThrow({ where: { actorId: m.id, summary: { startsWith: 'Signed out' } }, orderBy: { createdAt: 'desc' } });
    assert.equal(line.actorName, `Test m18self${n}`, 'the member’s name, without the email');
    assert.ok(!line.actorName!.includes('@'));
    assert.equal(line.ip, null, 'no IP address on a member’s own action');

    // A team member's action is unchanged: name with email, and the IP address.
    const target = await person('m18target');
    const opened = await api.request('GET', `/cc/people/members/${target.id}`, { token: owner });
    assert.equal(opened.status, 200);
    const staffLine = await prisma.auditLog.findFirstOrThrow({ where: { entityId: target.id, summary: { startsWith: 'Opened the record' } }, orderBy: { createdAt: 'desc' } });
    assert.match(staffLine.actorName!, /\(admin@enhakkore\.com\)$/);
    assert.ok(staffLine.ip, 'team members’ lines keep the IP address');
  });

  test('removing a chat message records who wrote it and who removed it, never what it said', async () => {
    const group = await prisma.conversation.findFirstOrThrow({ where: { departure: { isNot: null }, members: { some: { user: { email: ACCOUNTS.michael }, leftAt: null, bannedAt: null } } } });
    const michaelId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.michael } })).id;
    const michael = await api.login(ACCOUNTS.michael);
    const secret = `meet me at the bus stand ${stamp}, call 0712 345 678`;
    // The messages are put in place directly (the seeded trip may be over, which closes posting); removing them goes through the API.
    const posted = { body: await prisma.message.create({ data: { conversationId: group.id, userId: michaelId, body: secret } }) };
    const posted2 = { body: await prisma.message.create({ data: { conversationId: group.id, userId: michaelId, body: `${secret} again` } }) };
    const own = await api.request('DELETE', `/conversations/${group.id}/messages/${posted.body.id}`, { token: michael });
    assert.equal(own.status, 200, JSON.stringify(own.body));
    const byTeam = await api.request('DELETE', `/conversations/${group.id}/messages/${posted2.body.id}`, { token: owner });
    assert.equal(byTeam.status, 200, JSON.stringify(byTeam.body));
    const lines = await prisma.auditLog.findMany({ where: { entityType: 'messages', entityId: { in: [posted.body.id, posted2.body.id] } } });
    assert.equal(lines.length, 2);
    for (const line of lines) {
      assert.ok(!JSON.stringify(line).includes('bus stand'), 'the message text is not in the audit line');
      assert.ok(!JSON.stringify(line).includes('0712'), 'nor anything from it');
      assert.ok((line.before ?? '').includes('"userId"'), 'who wrote it is kept');
    }
    const memberLine = lines.find((l) => l.entityId === posted.body.id)!;
    assert.ok(!memberLine.actorName!.includes('@') && memberLine.ip === null, 'the member removing their own message: no email, no IP');
  });

  test('deleting an account writes a line without the member’s name, email or IP address', async () => {
    const m = await person('m18gone');
    assert.equal((await deleteAccount(m)).status, 200);
    const line = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'User', entityId: m.id, action: 'ACCOUNT_DELETED' } });
    assert.equal(line.actorId, m.id);
    assert.equal(line.actorName, 'Deleted member');
    assert.equal(line.ip, null);
  });
});

describe('the security centre and its export', () => {
  test('a deleted member shows as "Deleted member" with no email or IP; stored records are unchanged; active members are shown as stored', async () => {
    const gone = await person('m18mask');
    const active = await person('m18active');
    // Records written before M18 (with the email and IP address in them).
    const oldLine = await prisma.auditLog.create({ data: { actorId: gone.id, actorName: `Old Name (${gone.email})`, action: 'security', entityType: 'users', entityId: gone.id, summary: `m18 old line ${stamp}`, ip: '203.0.113.55' } });
    const activeLine = await prisma.auditLog.create({ data: { actorId: active.id, actorName: `Active Name (${active.email})`, action: 'security', entityType: 'users', entityId: active.id, summary: `m18 active line ${stamp}`, ip: '203.0.113.66' } });
    const oldSignIn = await prisma.loginEvent.create({ data: { userId: gone.id, email: gone.email, success: true, reason: 'ok', ip: '203.0.113.55', userAgent: 'M18 phone' } });
    assert.equal((await deleteAccount(gone)).status, 200);

    const list = await api.request('GET', `/cc/people/security/audit?q=${encodeURIComponent(`m18 old line ${stamp}`)}`, { token: owner });
    assert.equal(list.status, 200);
    const shown = list.body.items.find((i: any) => i.id === oldLine.id);
    assert.equal(shown.actorName, 'Deleted member');
    assert.equal(shown.ip, null);
    assert.equal(shown.summary, `m18 old line ${stamp}`, 'what was done stays visible');
    const activeShown = (await api.request('GET', `/cc/people/security/audit?q=${encodeURIComponent(`m18 active line ${stamp}`)}`, { token: owner })).body.items.find((i: any) => i.id === activeLine.id);
    assert.equal(activeShown.actorName, `Active Name (${active.email})`);
    assert.equal(activeShown.ip, '203.0.113.66');

    const signIns = await api.request('GET', `/cc/people/security/logins?q=${encodeURIComponent(gone.email)}`, { token: owner });
    assert.equal(signIns.status, 200);
    const signIn = signIns.body.items.find((i: any) => i.id === oldSignIn.id);
    assert.equal(signIn.email, 'Deleted member');
    assert.equal(signIn.ip, null);
    assert.equal(signIn.userAgent, null);

    const csv = await fetch(`${api.base}/cc/people/export/audit.csv`, { headers: { Authorization: `Bearer ${owner}` } });
    assert.equal(csv.status, 200);
    const text = await csv.text();
    const row = text.split('\n').find((l) => l.includes(`m18 old line ${stamp}`))!;
    assert.ok(row.includes('Deleted member'));
    assert.ok(!row.includes(gone.email) && !row.includes('203.0.113.55'), 'no email or IP in the export');
    assert.ok(text.split('\n').find((l) => l.includes(`m18 active line ${stamp}`))!.includes('203.0.113.66'), 'active members unchanged in the export');

    // Nothing stored was changed.
    const storedLine = await prisma.auditLog.findUniqueOrThrow({ where: { id: oldLine.id } });
    assert.equal(storedLine.actorName, `Old Name (${gone.email})`);
    assert.equal(storedLine.ip, '203.0.113.55');
    const storedSignIn = await prisma.loginEvent.findUniqueOrThrow({ where: { id: oldSignIn.id } });
    assert.equal(storedSignIn.email, gone.email);
    assert.equal(storedSignIn.ip, '203.0.113.55');
    // Remove the sample lines this test wrote (test database only).
    await prisma.auditLog.deleteMany({ where: { id: { in: [oldLine.id, activeLine.id] } } });
  });
});

describe('held-post notes', () => {
  test('a decision’s audit line says a note was added, never what it said', async () => {
    const m = await person('m18note');
    const hold = await heldComment(m, `you are such a ${WORD} ${stamp}`);
    assert.equal((await reject(hold, 'Third strike for this member')).status, 200);
    const line = await prisma.auditLog.findFirstOrThrow({ where: { entityType: HOLD_AUDIT_ENTITY, entityId: hold, action: 'reject' } });
    assert.match(line.summary, /A moderator note was added$/);
    assert.ok(!JSON.stringify(line).includes('Third strike'));
    assert.equal((await prisma.moderationHold.findUniqueOrThrow({ where: { id: hold } })).note, 'Third strike for this member', 'the note itself is kept on the held post');
  });

  test('at the 90-day step a deleted member’s note loses copied post text and contact details; the moderator’s own words stay; history hides old copies', async () => {
    const gone = await person('m18clean');
    const stays = await person('m18stays');
    const post = `honestly you are a total ${WORD} and everyone knows it ${stamp}`;
    const goneHold = await heldComment(gone, post);
    const staysHold = await heldComment(stays, `what a ${WORD} ${stamp}`);
    const note = `Wrote "you are a total ${WORD} and everyone knows it". Phone +255 712 345 678, mail them@example.com, see www.example.com/x. Repeat offender, warned twice.`;
    const staysNote = `Posted "what a ${WORD}", call 0712 345 678. First warning.`;
    assert.equal((await reject(goneHold, note)).status, 200);
    assert.equal((await reject(staysHold, staysNote)).status, 200);
    // An older audit line that still holds the note (as lines did before M18), for each post.
    const oldGone = await prisma.auditLog.create({ data: { actorId: null, actorName: 'System', action: 'reject', entityType: HOLD_AUDIT_ENTITY, entityId: goneHold, summary: `Held recap comment rejected. Reason: Abusive. Note: ${note}`.slice(0, 500), after: JSON.stringify({ status: 'REJECTED', note }) } });
    const oldStays = await prisma.auditLog.create({ data: { actorId: null, actorName: 'System', action: 'reject', entityType: HOLD_AUDIT_ENTITY, entityId: staysHold, summary: `Held recap comment rejected. Reason: Abusive. Note: ${staysNote}`, after: JSON.stringify({ status: 'REJECTED', note: staysNote }) } });

    assert.equal((await deleteAccount(gone)).status, 200);
    const deletedAtMs = await deletionTime(gone.id);

    // Before 90 days nothing changes.
    await applyDeletedAccountRetention(new Date(deletedAtMs + RETENTION - 60_000));
    assert.equal((await prisma.moderationHold.findUniqueOrThrow({ where: { id: goneHold } })).note, note);

    await applyDeletedAccountRetention(new Date(deletedAtMs + RETENTION + 60_000));
    const cleaned = (await prisma.moderationHold.findUniqueOrThrow({ where: { id: goneHold } })).note!;
    assert.ok(!cleaned.includes('everyone knows it'), 'copied post text removed');
    assert.ok(!cleaned.includes('712') && !cleaned.includes('example.com'), 'phone, email and link removed');
    assert.ok(cleaned.includes(COPIED_TEXT_MARKER) && cleaned.includes(PHONE_MARKER) && cleaned.includes(EMAIL_MARKER) && cleaned.includes(LINK_MARKER));
    assert.ok(cleaned.includes('Repeat offender, warned twice.'), 'the moderator’s own words stay');

    // The active member's note is untouched.
    assert.equal((await prisma.moderationHold.findUniqueOrThrow({ where: { id: staysHold } })).note, staysNote);

    // The removal's audit line says the note was cleaned, with no note text.
    const redact = await prisma.auditLog.findFirstOrThrow({ where: { entityType: HOLD_AUDIT_ENTITY, entityId: goneHold, action: 'redact' } });
    assert.ok((redact.after ?? '').includes('"moderatorNote":"cleaned"'));
    assert.ok(!JSON.stringify(redact).includes('Repeat offender'));

    // Running again changes nothing.
    await applyDeletedAccountRetention(new Date(deletedAtMs + RETENTION + 2 * DAY));
    assert.equal((await prisma.moderationHold.findUniqueOrThrow({ where: { id: goneHold } })).note, cleaned);
    assert.equal(await prisma.auditLog.count({ where: { entityType: HOLD_AUDIT_ENTITY, entityId: goneHold, action: 'redact' } }), 1);

    // Moderation history hides the older copy for the removed post, and keeps it for the active member's.
    const history = await api.request('GET', `${BASE}/history?limit=100`, { token: owner });
    assert.equal(history.status, 200);
    const goneItem = history.body.items.find((i: any) => i.id === oldGone.id);
    assert.ok(!goneItem.summary.includes('Repeat offender') && !goneItem.summary.includes('everyone knows'), 'note hidden in history');
    assert.match(goneItem.summary, /Note hidden: the post’s content was removed$/);
    assert.equal(goneItem.after.note, undefined);
    assert.equal(goneItem.after.noteHidden, true);
    const staysItem = history.body.items.find((i: any) => i.id === oldStays.id);
    assert.ok(staysItem.summary.includes('First warning'), 'active members’ history unchanged');
    assert.equal(staysItem.after.note, staysNote);
    // The stored audit lines themselves are never changed.
    assert.equal((await prisma.auditLog.findUniqueOrThrow({ where: { id: oldGone.id } })).after, JSON.stringify({ status: 'REJECTED', note }));

    // A line whose held post no longer exists also has its copied note hidden.
    const orphan = await prisma.auditLog.create({ data: { actorId: null, actorName: 'System', action: 'reject', entityType: HOLD_AUDIT_ENTITY, entityId: `m18-missing-${stamp}`, summary: 'Held comment rejected. Reason: Abusive. Note: Wrote orphan copied words', after: JSON.stringify({ status: 'REJECTED', note: 'Wrote orphan copied words' }) } });
    const orphanItem = (await api.request('GET', `${BASE}/history?limit=100`, { token: owner })).body.items.find((i: any) => i.id === orphan.id);
    assert.ok(!orphanItem.summary.includes('orphan copied words'));
    assert.equal(orphanItem.after.note, undefined);

    // Remove the sample lines this test wrote (test database only).
    await prisma.auditLog.deleteMany({ where: { id: { in: [oldGone.id, oldStays.id, orphan.id] } } });
  });
});

describe('cleanModeratorNote', () => {
  const payload = (text: string) => JSON.stringify({ body: text });

  test('keeps a note with nothing to remove exactly as it is', () => {
    const note = 'Repeated insults towards another member; second warning. Reviewed with the community lead.';
    assert.equal(cleanModeratorNote(note, payload('you absolute clown, get lost from this group')), note);
    assert.equal(cleanModeratorNote(null, payload('x')), null);
    assert.equal(cleanModeratorNote('', payload('x')), '');
  });

  test('removes a passage of four or more words copied from the post, with its quote marks', () => {
    const out = cleanModeratorNote('Said “get lost from this group” to a new member. Warned.', payload('you absolute clown, get lost from this group'));
    assert.equal(out, `Said ${COPIED_TEXT_MARKER} to a new member. Warned.`);
  });

  test('a short post quoted whole is removed; a single shared word is not', () => {
    assert.equal(cleanModeratorNote('Wrote "total clown" twice.', payload('total clown')), `Wrote ${COPIED_TEXT_MARKER} twice.`);
    assert.equal(cleanModeratorNote('Used the word clown.', payload('clown')), 'Used the word clown.');
    assert.equal(cleanModeratorNote('Insulted the group again.', payload('you insulted the group leader badly')), 'Insulted the group again.', 'three shared words in a longer post are not a quotation');
  });

  test('matching ignores case and punctuation, and looks inside every field of the post', () => {
    const p = JSON.stringify({ caption: 'Party at Lucy’s place, Sinza block C tonight', media: [{ url: 'https://example.com/a.jpg' }] });
    assert.equal(cleanModeratorNote('Posted: PARTY AT LUCY’S PLACE. Doxxing risk.', p), `Posted: ${COPIED_TEXT_MARKER}. Doxxing risk.`);
  });

  test('removes email addresses, phone numbers and links wherever they came from; keeps dates and short numbers', () => {
    const out = cleanModeratorNote('Contact a.b+c@mail.co.tz or 0712-345-678 or (+255) 754 123 456; https://bit.ly/abc and example.org. Seen 2026-12-01, 3 times.', payload('nothing in common here at all'));
    assert.equal(out, `Contact ${EMAIL_MARKER} or ${PHONE_MARKER} or ${PHONE_MARKER}; ${LINK_MARKER} and ${LINK_MARKER}. Seen 2026-12-01, 3 times.`);
  });

  test('neighbouring markers of the same kind collapse into one', () => {
    assert.equal(cleanModeratorNote('Numbers: 0712345678, 0754123456. Spam.', payload('x y')), `Numbers: ${PHONE_MARKER}. Spam.`);
  });
});
