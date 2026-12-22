import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../src/env';
import { CONTENT_MODERATION_KEY, clearContentModerationCache } from '../src/services/contentModerationSettings';
import { clearWordFilterCache } from '../src/services/moderationTerms';
import { HOLD_AUDIT_ENTITY, holdPost } from '../src/services/contentScreening';
import { fileInUse, filesOfHeldPost, ownUploadOf } from '../src/services/heldPostFiles';
import { DELETED_ACCOUNT_RETENTION_DAYS, REMOVED_PAYLOAD, applyDeletedAccountRetention, cleanUpHeldPostFiles, heldContentRemoved } from '../src/services/heldPostRetention';
import { fileStorage, resetFileStorage, type FileStorage } from '../src/services/storage';
import { localStorage } from '../src/services/storage/local';
import { ACCOUNTS, DEMO_PASSWORD, type Api, prisma, startApi } from './helpers';
import { localUploadHeaders, sampleFile } from './uploadSample';

/**
 * M15 — uploaded photos and videos of held posts from deleted accounts.
 *
 * At the end of the 90-day retention, a deleted member's held post loses its
 * text (M13) and the files it carried are deleted from storage, but only when
 * each file is certainly that member's own upload in a member-upload folder,
 * stored by Enhakkore, and used by nothing else. External links, staff media,
 * other members' uploads and files used by published content, chats or other
 * held posts are never deleted. A storage failure leaves the file listed on
 * the held row (identifiers only) for a later run, while the text is removed
 * on time. Audit lines carry counts only. Repeated and simultaneous runs are
 * safe.
 *
 * Real uploads go through the local storage adapter (disk + database copy).
 * Cloudinary is exercised with its delete call stubbed. Only a made-up test
 * word is used (never the starter list), and the switch ends OFF.
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const stamp = Date.now().toString(36).slice(-6);
let n = 0;

const WORD = 'brindlewomp'; // INSULTS
const BASE = '/cc/content-moderation';
const PASSWORD = 'TestPass-123';
const DAY = 86_400_000;
const RETENTION = DELETED_ACCOUNT_RETENTION_DAYS * DAY;
const LATER = () => new Date(Date.now() + RETENTION + DAY);

const settings = async () => (await api.request('GET', `${BASE}/settings`, { token: owner })).body;
async function setSwitch(enabled: boolean) {
  const s = await settings();
  const r = await api.request('PUT', `${BASE}/switch`, { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { enabled, reason: 'M15 file cleanup test', version: s.version } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

type Person = { id: string; token: string };
const person = (prefix: string): Promise<Person> => api.register(`${prefix}${++n}`);
type Uploaded = { assetId: string; format: string; url: string };

/** A real upload through the ticket → store → confirm flow (local adapter). */
async function upload(token: string, kind: string, contentType = 'image/png'): Promise<Uploaded> {
  const body = await sampleFile(contentType, `sample-${stamp}-${++n}`);
  const ticket = await api.request('POST', '/uploads/ticket', { token, body: { kind, contentType, bytes: body.length } });
  assert.equal(ticket.status, 200, JSON.stringify(ticket.body));
  const form = new FormData();
  for (const [name, value] of Object.entries(ticket.body.fields as Record<string, string>)) form.append(name, value);
  form.append('file', new Blob([new Uint8Array(body)], { type: contentType }), 'file.bin');
  const sent = await fetch(ticket.body.uploadUrl, { method: 'POST', body: form, headers: localUploadHeaders(token, ticket.body) });
  const stored = (await sent.json()) as Record<string, string | number>;
  assert.equal(sent.status, 201, JSON.stringify(stored));
  const claim = { kind, assetId: String(stored.public_id), version: String(stored.version), signature: String(stored.signature), format: String(stored.format), bytes: Number(stored.bytes) };
  const confirmed = await api.request('POST', '/uploads/confirm', { token, body: claim });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  return { assetId: claim.assetId, format: claim.format, url: String(confirmed.body.url) };
}
const diskFile = (f: Uploaded) => path.join(env.storage.localDir, 'public', `${f.assetId}.${f.format}`);
const dbCopy = (f: Uploaded) => prisma.storedFile.findUnique({ where: { key: `public/${f.assetId}.${f.format}` }, select: { id: true } });
async function exists(f: Uploaded): Promise<boolean> {
  const disk = fs.existsSync(diskFile(f));
  const db = !!(await dbCopy(f));
  assert.equal(disk, db, 'the disk copy and the database copy go together');
  return disk;
}

let activityId = '';
async function joinActivity(p: Person) {
  await prisma.activityParticipant.create({ data: { activityId, userId: p.id, status: 'APPROVED' } });
}
async function heldRecap(p: Person, label: string, media: Array<{ url: string; kind: 'IMAGE' | 'VIDEO' }>): Promise<string> {
  const r = await api.request('POST', '/recaps', { token: p.token, body: { activityId, caption: `${label} ${stamp} what a ${WORD}`, media, clientKey: `m15${stamp}${label}` } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  return r.body.holdId;
}
const deleteAccount = async (p: Person) => {
  const r = await api.request('POST', '/me/delete-account', { token: p.token, body: { password: PASSWORD, confirm: 'DELETE' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
};
const holdRow = (id: string) => prisma.moderationHold.findUniqueOrThrow({ where: { id } });
const auditFor = (ids: string[]) => prisma.auditLog.findMany({ where: { entityType: HOLD_AUDIT_ENTITY, entityId: { in: ids } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
const pendingOf = (payload: string) => (JSON.parse(payload) as { pendingFiles?: Array<{ assetId: string; kind: string; resourceType?: string }> }).pendingFiles ?? [];

/** Replaces the storage delete for one test, restoring it afterwards. */
async function withRemove<T>(fake: FileStorage['remove'], run: () => Promise<T>): Promise<T> {
  const storage = fileStorage();
  const real = storage.remove;
  storage.remove = fake;
  try {
    return await run();
  } finally {
    storage.remove = real;
  }
}

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  ownerReauth = step.body.reauthToken;
  assert.equal(env.storage.provider, 'local', 'these tests use the local storage adapter');
  await prisma.platformSetting.deleteMany({ where: { key: CONTENT_MODERATION_KEY } });
  await prisma.moderationHold.deleteMany({});
  await prisma.moderationTerm.deleteMany({});
  clearContentModerationCache();
  clearWordFilterCache();
  const t = await api.request('POST', `${BASE}/terms`, { token: owner, body: { term: WORD, category: 'INSULTS' } });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  await setSwitch(true);

  const org = await person('m15org');
  const act = await prisma.activity.create({ data: { slug: `m15-act-${stamp}`, title: `M15 activity ${stamp}`, description: 'A real activity.', organiserName: 'Org', organiserUserId: org.id, status: 'COMPLETED', startsAt: new Date(Date.now() - DAY) } });
  activityId = act.id;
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

describe('which files count as the deleted member\'s own upload', () => {
  const uid = 'cmemberid0001';
  const hex = 'a1b2c3d4e5f60718293a4b5c';
  test('own storage, member folder, matching uploader → eligible; everything else → left alone', () => {
    assert.deepEqual(ownUploadOf(`http://127.0.0.1:4000/uploads/enhakkore/recaps/${uid}/${hex}.webp`, uid), { kind: 'RECAP_MEDIA', assetId: `enhakkore/recaps/${uid}/${hex}` });
    assert.deepEqual(ownUploadOf(`https://theenhakkore.com/api/uploads/enhakkore/chat-media/${uid}/${hex}.m4a`, uid), { kind: 'CHAT_MEDIA', assetId: `enhakkore/chat-media/${uid}/${hex}` });
    assert.equal(ownUploadOf(`http://127.0.0.1:4000/uploads/enhakkore/recaps/someoneelse01/${hex}.webp`, uid), null, "another member's upload");
    assert.equal(ownUploadOf(`http://127.0.0.1:4000/uploads/enhakkore/media/${uid}/${hex}.webp`, uid), null, 'staff media library');
    assert.equal(ownUploadOf(`http://127.0.0.1:4000/uploads/enhakkore/trips/${uid}/${hex}.webp`, uid), null, 'trip images');
    assert.equal(ownUploadOf(`http://127.0.0.1:4000/uploads/enhakkore/avatars/${uid}/${hex}.webp`, uid), null, 'avatars');
    assert.equal(ownUploadOf(`https://example.com/uploads/enhakkore/recaps/${uid}/${hex}.webp`, uid), null, 'another site, same path');
    assert.equal(ownUploadOf(`https://evil.onrender.com/uploads/enhakkore/recaps/${uid}/${hex}.webp`, uid), null, 'someone else\u2019s hosting');
    assert.equal(ownUploadOf(`http://127.0.0.1:4000/uploads/enhakkore/recaps/${uid}/${hex}.webp?x=1`, uid), null, 'odd links are left alone');
    assert.equal(ownUploadOf(`http://127.0.0.1:4000/uploads/enhakkore/recaps/${uid}/../${hex}.webp`, uid), null);
    assert.equal(ownUploadOf(`http://127.0.0.1:4000/uploads/enhakkore/recaps/${uid}/nothex.webp`, uid), null);
    assert.equal(ownUploadOf('not a link', uid), null);
    assert.equal(ownUploadOf(`https://res.cloudinary.com/demo/image/upload/v1/enhakkore/recaps/${uid}/${hex}.jpg`, uid), null, 'Cloudinary not configured: never ours');
  });
  test('every string in the submitted content is looked at, duplicates once', () => {
    const own = `http://127.0.0.1:4000/uploads/enhakkore/recaps/${uid}/${hex}.webp`;
    const payload = JSON.stringify({ caption: own, media: [{ url: own, kind: 'IMAGE' }, { url: 'https://example.com/x.jpg', kind: 'IMAGE' }], nested: { deep: [own] } });
    assert.deepEqual(filesOfHeldPost(payload, uid), [{ kind: 'RECAP_MEDIA', assetId: `enhakkore/recaps/${uid}/${hex}` }]);
    assert.deepEqual(filesOfHeldPost('not json', uid), []);
  });
});

describe('a deleted member\'s held recap with a mix of files', () => {
  let member: Person;
  let other: Person;
  let holdId = '';
  let otherHoldId = '';
  let publishedRecapId = '';
  let messageId = '';
  const f: Record<string, Uploaded> = {};
  const EXTERNAL = 'https://example.com/m15-outside.jpg';

  before(async () => {
    member = await person('m15del');
    other = await person('m15oth');
    await joinActivity(member);
    await joinActivity(other);

    f.ownImage = await upload(member.token, 'RECAP_MEDIA', 'image/png');
    f.ownVideo = await upload(member.token, 'RECAP_MEDIA', 'video/mp4');
    f.publishedShared = await upload(member.token, 'RECAP_MEDIA', 'image/png');
    f.chatShared = await upload(member.token, 'RECAP_MEDIA', 'image/png');
    f.otherHoldShared = await upload(member.token, 'RECAP_MEDIA', 'image/png');
    f.othersUpload = await upload(other.token, 'RECAP_MEDIA', 'image/png');
    f.staffMedia = await upload(owner, 'MEDIA_IMAGE', 'image/png');
    assert.equal(path.extname(diskFile(f.ownVideo)), '.mp4', 'the video is stored as a video');

    // A published recap of the member that uses one of the files.
    const pub = await api.request('POST', '/recaps', { token: member.token, body: { activityId, caption: `Lovely morning ${stamp}`, media: [{ url: f.publishedShared.url, kind: 'IMAGE' }] } });
    assert.equal(pub.status, 201, JSON.stringify(pub.body));
    publishedRecapId = pub.body.id;
    // A chat message of the member that carries another.
    const conv = await prisma.conversation.create({ data: { title: `M15 chat ${stamp}`, kind: 'GROUP' } });
    messageId = (await prisma.message.create({ data: { conversationId: conv.id, userId: member.id, body: 'look', kind: 'IMAGE', attachments: JSON.stringify([f.chatShared.url]) } })).id;

    holdId = await heldRecap(member, 'mix', [
      { url: f.ownImage.url, kind: 'IMAGE' },
      { url: f.ownVideo.url, kind: 'VIDEO' },
      { url: f.publishedShared.url, kind: 'IMAGE' },
      { url: f.chatShared.url, kind: 'IMAGE' },
      { url: f.otherHoldShared.url, kind: 'IMAGE' },
      { url: f.othersUpload.url, kind: 'IMAGE' },
      { url: f.staffMedia.url, kind: 'IMAGE' },
    ]);
    // An outside link in the same held post (recaps refuse those today; older or other posts may hold them).
    const row = await holdRow(holdId);
    const payload = JSON.parse(row.payload);
    payload.media.push({ url: EXTERNAL, kind: 'IMAGE' });
    await prisma.moderationHold.update({ where: { id: holdId }, data: { payload: JSON.stringify(payload) } });
    // An active member's held post that uses one of the member's files.
    otherHoldId = await heldRecap(other, 'reuse', [{ url: f.otherHoldShared.url, kind: 'IMAGE' }]);

    for (const file of Object.values(f)) assert.equal(await exists(file), true);
    await deleteAccount(member);
  });

  test('before 90 days nothing is deleted', async () => {
    await applyDeletedAccountRetention(new Date(Date.now() + RETENTION - DAY));
    for (const file of Object.values(f)) assert.equal(await exists(file), true);
    assert.equal(heldContentRemoved((await holdRow(holdId)).payload), false);
  });

  test('after 90 days: only the member\'s own unused photo and video are deleted', async () => {
    const recapBefore = await prisma.activityRecap.findUniqueOrThrow({ where: { id: publishedRecapId } });
    const messageBefore = await prisma.message.findUniqueOrThrow({ where: { id: messageId } });

    const result = await applyDeletedAccountRetention(LATER());
    assert.equal(result.removed, 1);

    assert.equal(await exists(f.ownImage), false, 'own photo deleted (disk and database copy)');
    assert.equal(await exists(f.ownVideo), false, 'own video deleted (disk and database copy)');
    const served = await fetch(f.ownImage.url);
    assert.equal(served.status, 404, 'no longer served');

    assert.equal(await exists(f.publishedShared), true, 'used by a published recap: kept');
    assert.equal(await exists(f.chatShared), true, 'used in a chat message: kept');
    assert.equal(await exists(f.otherHoldShared), true, "used by another member's held post: kept");
    assert.equal(await exists(f.othersUpload), true, "another member's upload: kept");
    assert.equal(await exists(f.staffMedia), true, 'staff media: kept');

    // Published content of the deleted member is untouched.
    assert.deepEqual(await prisma.activityRecap.findUniqueOrThrow({ where: { id: publishedRecapId } }), recapBefore);
    assert.deepEqual(await prisma.message.findUniqueOrThrow({ where: { id: messageId } }), messageBefore);
    // The other member's held post is untouched.
    assert.ok((await holdRow(otherHoldId)).payload.includes(f.otherHoldShared.url));

    const h = await holdRow(holdId);
    assert.equal(h.payload, REMOVED_PAYLOAD, 'text removed and nothing left waiting');
  });

  test('audit lines hold counts only: no file names, addresses or content', async () => {
    const lines = await auditFor([holdId]);
    const redact = lines.filter((l) => l.action === 'redact');
    const files = lines.filter((l) => l.action === 'redact_files');
    assert.equal(redact.length, 1);
    assert.equal(files.length, 1);
    assert.equal(JSON.parse(redact[0]!.after ?? '{}').filesToDelete, 5, 'five of the eight links were the member\u2019s own uploads');
    assert.deepEqual(JSON.parse(files[0]!.after ?? '{}'), { filesDeleted: 2, filesKeptInUse: 3, filesWaiting: 0 });
    assert.equal(files[0]!.actorName, 'System');
    const text = JSON.stringify(lines);
    for (const file of Object.values(f)) {
      assert.equal(text.includes(file.assetId.split('/').pop()!), false, 'no file name in the audit');
    }
    assert.equal(text.includes('example.com'), false);
    assert.equal(text.includes(member.id), false, 'no uploader id in the audit');
    assert.equal(text.includes(`mix ${stamp}`), false, 'no submitted text in the audit');
    assert.equal(text.includes(WORD), false, 'no matched word in the audit');
  });

  test('running again changes nothing', async () => {
    const before = await holdRow(holdId);
    const lines = await auditFor([holdId]);
    await applyDeletedAccountRetention(LATER());
    await applyDeletedAccountRetention(new Date(Date.now() + 1000 * DAY));
    assert.deepEqual(await holdRow(holdId), before);
    assert.deepEqual(await auditFor([holdId]), lines);
    for (const k of ['publishedShared', 'chatShared', 'otherHoldShared', 'othersUpload', 'staffMedia']) assert.equal(await exists(f[k]!), true, k);
  });
});

describe('storage failures', () => {
  test('text is removed on day 90 even when storage is down; the file waits and is deleted on a later run', async () => {
    const m = await person('m15fail');
    await joinActivity(m);
    const photo = await upload(m.token, 'RECAP_MEDIA', 'image/png');
    const clip = await upload(m.token, 'RECAP_MEDIA', 'video/webm');
    const id = await heldRecap(m, 'fail', [{ url: photo.url, kind: 'IMAGE' }, { url: clip.url, kind: 'VIDEO' }]);
    await deleteAccount(m);

    let attempts = 0;
    const down: FileStorage['remove'] = async () => {
      attempts += 1;
      throw new Error('storage unavailable');
    };
    await withRemove(down, () => applyDeletedAccountRetention(LATER()));
    assert.ok(attempts >= 2);
    let h = await holdRow(id);
    assert.equal(heldContentRemoved(h.payload), true, 'text removed on time');
    assert.equal(h.payload.includes('fail'), false, 'no submitted text left');
    assert.equal(h.payload.includes('http'), false, 'no addresses left');
    assert.deepEqual(pendingOf(h.payload).map((p) => p.assetId).sort(), [photo.assetId, clip.assetId].sort(), 'identifiers kept for retry');
    assert.equal(await exists(photo), true);
    assert.equal(await exists(clip), true);
    let lines = await auditFor([id]);
    assert.equal(lines.filter((l) => l.action === 'redact').length, 1);
    assert.equal(lines.filter((l) => l.action === 'redact_files').length, 0, 'nothing done yet, nothing claimed');

    // Still down: nothing changes, no new audit line.
    const waiting = h.payload;
    await withRemove(down, () => applyDeletedAccountRetention(LATER()));
    assert.equal((await holdRow(id)).payload, waiting);
    assert.equal((await auditFor([id])).length, lines.length);

    // One of the two fails, the other works.
    const partly: FileStorage['remove'] = async (kind, assetId, hint) => {
      if (assetId === clip.assetId) throw new Error('storage unavailable');
      return localStorage().remove(kind, assetId, hint);
    };
    await withRemove(partly, () => applyDeletedAccountRetention(LATER()));
    h = await holdRow(id);
    assert.deepEqual(pendingOf(h.payload).map((p) => p.assetId), [clip.assetId]);
    assert.equal(await exists(photo), false);
    assert.equal(await exists(clip), true);
    lines = await auditFor([id]);
    assert.deepEqual(JSON.parse(lines.at(-1)!.after ?? '{}'), { filesDeleted: 1, filesKeptInUse: 0, filesWaiting: 1 });

    // Storage back: the last one goes; local video formats (webm) are found.
    await applyDeletedAccountRetention(LATER());
    assert.equal(await exists(clip), false);
    assert.equal((await holdRow(id)).payload, REMOVED_PAYLOAD);
    lines = await auditFor([id]);
    assert.deepEqual(JSON.parse(lines.at(-1)!.after ?? '{}'), { filesDeleted: 1, filesKeptInUse: 0, filesWaiting: 0 });
    assert.equal(lines.filter((l) => l.action === 'redact_files').length, 2);
  });

  test('a file already gone counts as done', async () => {
    const m = await person('m15gone');
    await joinActivity(m);
    const photo = await upload(m.token, 'RECAP_MEDIA', 'image/png');
    const id = await heldRecap(m, 'gone', [{ url: photo.url, kind: 'IMAGE' }]);
    await deleteAccount(m);
    fs.rmSync(diskFile(photo));
    await prisma.storedFile.deleteMany({ where: { key: `public/${photo.assetId}.${photo.format}` } });
    await applyDeletedAccountRetention(LATER());
    assert.equal((await holdRow(id)).payload, REMOVED_PAYLOAD);
    const last = (await auditFor([id])).at(-1)!;
    assert.deepEqual(JSON.parse(last.after ?? '{}'), { filesDeleted: 1, filesKeptInUse: 0, filesWaiting: 0 });
  });

  test('a file that comes into use while waiting is kept, not deleted', async () => {
    const m = await person('m15use');
    await joinActivity(m);
    const photo = await upload(m.token, 'RECAP_MEDIA', 'image/png');
    const id = await heldRecap(m, 'use', [{ url: photo.url, kind: 'IMAGE' }]);
    await deleteAccount(m);
    await withRemove(async () => {
      throw new Error('storage unavailable');
    }, () => applyDeletedAccountRetention(LATER()));
    assert.equal(pendingOf((await holdRow(id)).payload).length, 1);
    // Meanwhile another record mentions the same file. Since M17 the app refuses
    // such a new use (fileReferenceGuard); a record written outside it (for
    // example before that protection existed) must still keep the file.
    const conv = await prisma.conversation.create({ data: { title: `M15 later ${stamp}`, kind: 'GROUP' } });
    const poster = await person('m15poster');
    await assert.rejects(
      prisma.message.create({ data: { conversationId: conv.id, userId: poster.id, body: 'reposted', attachments: JSON.stringify([photo.url]) } }),
      (e: { status?: number; code?: string }) => e.status === 422 && e.code === 'file_unavailable',
    );
    const messageId = `m15msg${stamp}`;
    const attachments = JSON.stringify([photo.url]);
    await prisma.$executeRaw`INSERT INTO "Message" ("id", "conversationId", "userId", "body", "attachments") VALUES (${messageId}, ${conv.id}, ${poster.id}, ${'reposted'}, ${attachments})`;
    await applyDeletedAccountRetention(LATER());
    assert.equal(await exists(photo), true, 'in use: kept');
    assert.equal((await holdRow(id)).payload, REMOVED_PAYLOAD, 'no longer waiting');
    assert.deepEqual(JSON.parse((await auditFor([id])).at(-1)!.after ?? '{}'), { filesDeleted: 0, filesKeptInUse: 1, filesWaiting: 0 });
  });

  test('a tampered waiting list never deletes another member\'s file', async () => {
    const m = await person('m15tamper');
    const victim = await person('m15victim');
    const theirs = await upload(victim.token, 'RECAP_MEDIA', 'image/png');
    const staff = await upload(owner, 'MEDIA_IMAGE', 'image/png');
    // A trip review held with an outside photo link (reviews accept any link).
    const id = (await holdPost({ surface: 'TRIP_REVIEW', contextId: `m15trip${stamp}`, authorId: m.id, payload: { rating: 4, title: null, body: 'tamper', photos: ['https://example.com/a.jpg'] }, matches: [] })).id;
    await deleteAccount(m);
    await applyDeletedAccountRetention(LATER());
    assert.equal((await holdRow(id)).payload, REMOVED_PAYLOAD);
    await prisma.moderationHold.update({
      where: { id },
      data: { payload: JSON.stringify({ removed: 'account_deleted', pendingFiles: [{ kind: 'RECAP_MEDIA', assetId: theirs.assetId }, { kind: 'MEDIA_IMAGE', assetId: staff.assetId }, { kind: 'RECAP_MEDIA', assetId: `enhakkore/recaps/${m.id}/../../x` }] }) },
    });
    let calls = 0;
    await withRemove(async () => {
      calls += 1;
      return 'deleted';
    }, () => applyDeletedAccountRetention(LATER()));
    assert.equal(calls, 0, 'nothing that is not the member\u2019s own upload is ever sent to storage');
    assert.equal(await exists(theirs), true);
    assert.equal(await exists(staff), true);
    assert.equal((await holdRow(id)).payload, REMOVED_PAYLOAD);
  });
});

describe('repeated and concurrent processing', () => {
  test('two runs at once: each file deleted, each post handled once', async () => {
    const m = await person('m15conc');
    await joinActivity(m);
    const a = await upload(m.token, 'RECAP_MEDIA', 'image/png');
    const b = await upload(m.token, 'RECAP_MEDIA', 'video/mp4');
    const shared = await upload(m.token, 'RECAP_MEDIA', 'image/png');
    const h1 = await heldRecap(m, 'conc1', [{ url: a.url, kind: 'IMAGE' }, { url: shared.url, kind: 'IMAGE' }]);
    const h2 = await heldRecap(m, 'conc2', [{ url: b.url, kind: 'VIDEO' }, { url: shared.url, kind: 'IMAGE' }]);
    await deleteAccount(m);
    const at = LATER();
    const results = await Promise.all([applyDeletedAccountRetention(at), applyDeletedAccountRetention(at), applyDeletedAccountRetention(at)]);
    assert.equal(results.reduce((s, r) => s + r.removed, 0), 2, 'each post\u2019s text removed once');
    for (const file of [a, b, shared]) assert.equal(await exists(file), false);
    for (const id of [h1, h2]) {
      assert.equal((await holdRow(id)).payload, REMOVED_PAYLOAD);
      const lines = await auditFor([id]);
      assert.equal(lines.filter((l) => l.action === 'redact').length, 1);
      assert.equal(lines.filter((l) => l.action === 'redact_files').length, 1, 'one counts line per post, by whichever run changed it');
    }
  });

  test('two clean-ups of the same post at once', async () => {
    const m = await person('m15conc2');
    await joinActivity(m);
    const a = await upload(m.token, 'RECAP_MEDIA', 'image/png');
    const id = await heldRecap(m, 'conc3', [{ url: a.url, kind: 'IMAGE' }]);
    await deleteAccount(m);
    await withRemove(async () => {
      throw new Error('storage unavailable');
    }, () => applyDeletedAccountRetention(LATER()));
    const both = await Promise.all([cleanUpHeldPostFiles(id), cleanUpHeldPostFiles(id)]);
    assert.ok(both.some((r) => r && r.removed === 1));
    assert.equal(await exists(a), false);
    assert.equal((await holdRow(id)).payload, REMOVED_PAYLOAD);
    assert.equal((await auditFor([id])).filter((l) => l.action === 'redact_files').length, 1);
  });

  test('active members\u2019 files are never touched', async () => {
    const active = await person('m15active');
    await joinActivity(active);
    const photo = await upload(active.token, 'RECAP_MEDIA', 'image/png');
    const id = await heldRecap(active, 'active', [{ url: photo.url, kind: 'IMAGE' }]);
    await applyDeletedAccountRetention(new Date(Date.now() + 1000 * DAY));
    assert.equal(await exists(photo), true);
    assert.equal(heldContentRemoved((await holdRow(id)).payload), false);
  });
});

describe('reference check', () => {
  test('finds a file mentioned anywhere else, ignoring audit lines, sign-ins, the stored copy and removed held posts', async () => {
    const m = await person('m15ref');
    const photo = await upload(m.token, 'RECAP_MEDIA', 'image/png');
    assert.equal(await fileInUse(photo.assetId), false, 'only its own stored copy mentions it');
    await prisma.auditLog.create({ data: { actorName: 'System', action: 'test', entityType: 'm15', summary: photo.url } });
    assert.equal(await fileInUse(photo.assetId), false, 'an audit line is not a use');
    const hold = await holdPost({ surface: 'TRIP_REVIEW', contextId: `m15ctx${stamp}`, authorId: m.id, payload: { rating: 5, title: null, body: 'x', photos: [photo.url] }, matches: [] });
    assert.equal(await fileInUse(photo.assetId), true, 'a held post with content is a use');
    await prisma.moderationHold.update({ where: { id: hold.id }, data: { payload: JSON.stringify({ removed: 'account_deleted', pendingFiles: [{ kind: 'RECAP_MEDIA', assetId: photo.assetId }] }) } });
    assert.equal(await fileInUse(photo.assetId), false, 'a removed held post\u2019s waiting list is not a use');
    await prisma.user.update({ where: { id: m.id }, data: { bio: `see ${photo.url}` } });
    assert.equal(await fileInUse(photo.assetId), true, 'any other text column is a use');
    await prisma.auditLog.deleteMany({ where: { entityType: 'm15' } });
  });
});

/* ------------------------------------------------------------------ */

describe('storage delete', () => {
  test('local: every format is found (pictures, videos, voice notes); nothing there → missing', async () => {
    const assetId = `enhakkore/recaps/m15local${stamp}/0123456789abcdef01234567`;
    const dir = path.join(env.storage.localDir, 'public', path.dirname(assetId));
    fs.mkdirSync(dir, { recursive: true });
    const base = path.basename(assetId);
    for (const ext of ['webp', 'mp4', 'webm', 'mov', 'm4a']) fs.writeFileSync(path.join(dir, `${base}.${ext}`), 'x');
    const neighbour = path.join(dir, '0123456789abcdef01234568.webp');
    fs.writeFileSync(neighbour, 'x');
    await prisma.storedFile.create({ data: { key: `public/${assetId}.mp4`, data: new Uint8Array([1]), size: 1, contentType: 'video/mp4' } });
    assert.equal(await localStorage().remove('RECAP_MEDIA', assetId), 'deleted');
    for (const ext of ['webp', 'mp4', 'webm', 'mov', 'm4a']) assert.equal(fs.existsSync(path.join(dir, `${base}.${ext}`)), false, ext);
    assert.equal(await prisma.storedFile.count({ where: { key: { startsWith: `public/${assetId}.` } } }), 0);
    assert.equal(fs.existsSync(neighbour), true, 'a different file in the same folder stays');
    assert.equal(await localStorage().remove('RECAP_MEDIA', assetId), 'missing');
    assert.equal(await localStorage().remove('RECAP_MEDIA', `enhakkore/recaps/nobody${stamp}/0123456789abcdef01234567`), 'missing', 'no folder at all');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  describe('cloudinary (delete call stubbed)', () => {
    const saved = { provider: env.storage.provider, cloudinary: env.storage.cloudinary };
    const realDestroy = cloudinary.uploader.destroy;
    let calls: Array<{ id: string; resource_type: string; type: string }> = [];
    let answer: (id: string, type: string) => unknown = () => ({ result: 'ok' });
    const CLOUD = 'm15cloud';
    const storageEnv = env.storage as unknown as { provider: string; cloudinary: unknown };

    before(() => {
      storageEnv.cloudinary = { cloudName: CLOUD, apiKey: 'test-key', apiSecret: 'test-secret' };
      storageEnv.provider = 'cloudinary';
      resetFileStorage();
      (cloudinary.uploader as unknown as { destroy: unknown }).destroy = async (id: string, options: { resource_type: string; type: string }) => {
        calls.push({ id, resource_type: options.resource_type, type: options.type });
        const a = answer(id, options.resource_type);
        if (a instanceof Error) throw a;
        return a;
      };
    });
    after(() => {
      (cloudinary.uploader as unknown as { destroy: unknown }).destroy = realDestroy;
      storageEnv.provider = saved.provider;
      storageEnv.cloudinary = saved.cloudinary;
      resetFileStorage();
      assert.equal(fileStorage().name, 'local');
    });

    const id = 'enhakkore/recaps/m15cloudmember/0123456789abcdef01234567';
    test('picture and video are told apart; ok → deleted, not found everywhere → missing', async () => {
      const storage = fileStorage();
      assert.equal(storage.name, 'cloudinary');
      calls = [];
      answer = () => ({ result: 'ok' });
      assert.equal(await storage.remove('RECAP_MEDIA', id, { resourceType: 'video' }), 'deleted');
      assert.deepEqual(calls, [{ id, resource_type: 'video', type: 'upload' }]);

      calls = [];
      answer = (_id, type) => ({ result: type === 'video' ? 'ok' : 'not found' });
      assert.equal(await storage.remove('RECAP_MEDIA', id), 'deleted', 'type unknown: picture, then video');
      assert.deepEqual(calls.map((c) => c.resource_type), ['image', 'video']);

      calls = [];
      answer = () => ({ result: 'not found' });
      assert.equal(await storage.remove('RECAP_MEDIA', id, { resourceType: 'image' }), 'missing');
      assert.deepEqual(calls.map((c) => c.resource_type), ['image', 'video', 'raw']);

      calls = [];
      answer = () => ({ result: 'ok' });
      await storage.remove('MEDIA_VIDEO', 'enhakkore/video/x/0123456789abcdef01234567');
      assert.deepEqual(calls.map((c) => c.resource_type), ['video'], 'library videos are videos');
      calls = [];
      await storage.remove('TRIP_IMAGE', 'enhakkore/trips/x/0123456789abcdef01234567');
      assert.deepEqual(calls.map((c) => c.resource_type), ['image']);
    });

    test('any other answer, or a failed call, is an error', async () => {
      const storage = fileStorage();
      answer = () => ({ result: 'error' });
      await assert.rejects(storage.remove('RECAP_MEDIA', id, { resourceType: 'image' }));
      answer = () => undefined;
      await assert.rejects(storage.remove('RECAP_MEDIA', id, { resourceType: 'image' }));
      answer = () => new Error('network down');
      await assert.rejects(storage.remove('RECAP_MEDIA', id, { resourceType: 'image' }));
    });

    test('Cloudinary addresses: our account, member folder and uploader only', () => {
      const uid = 'cloudowner01';
      const hex = '0123456789abcdef01234567';
      assert.deepEqual(ownUploadOf(`https://res.cloudinary.com/${CLOUD}/image/upload/c_limit,f_auto,q_auto,w_1600/v1712/enhakkore/recaps/${uid}/${hex}`, uid), { kind: 'RECAP_MEDIA', assetId: `enhakkore/recaps/${uid}/${hex}`, resourceType: 'image' });
      assert.deepEqual(ownUploadOf(`https://res.cloudinary.com/${CLOUD}/video/upload/c_limit,q_auto,w_1280/v1712/enhakkore/recaps/${uid}/${hex}.mp4`, uid), { kind: 'RECAP_MEDIA', assetId: `enhakkore/recaps/${uid}/${hex}`, resourceType: 'video' });
      assert.deepEqual(ownUploadOf(`https://res.cloudinary.com/${CLOUD}/video/upload/v1712/enhakkore/chat-media/${uid}/${hex}.m4a`, uid), { kind: 'CHAT_MEDIA', assetId: `enhakkore/chat-media/${uid}/${hex}`, resourceType: 'video' });
      assert.equal(ownUploadOf(`https://res.cloudinary.com/othercloud/image/upload/v1/enhakkore/recaps/${uid}/${hex}`, uid), null, 'another Cloudinary account');
      assert.equal(ownUploadOf(`https://res.cloudinary.com/${CLOUD}/image/upload/v1/enhakkore/recaps/someone/${hex}`, uid), null, 'another uploader');
      assert.equal(ownUploadOf(`https://res.cloudinary.com/${CLOUD}/image/upload/v1/enhakkore/media/${uid}/${hex}`, uid), null, 'staff media');
      assert.equal(ownUploadOf(`https://res.cloudinary.com/${CLOUD}/image/authenticated/v1/enhakkore/recaps/${uid}/${hex}`, uid), null, 'not a public upload');
    });

    test('end to end: a deleted member\u2019s Cloudinary photo and video are deleted with the right type; failures retry', async () => {
      const m = await person('m15cld');
      await joinActivity(m);
      const hexA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
      const hexB = 'bbbbbbbbbbbbbbbbbbbbbbbb';
      const photo = `https://res.cloudinary.com/${CLOUD}/image/upload/c_limit,f_auto,q_auto,w_1600/v1712/enhakkore/recaps/${m.id}/${hexA}`;
      const video = `https://res.cloudinary.com/${CLOUD}/video/upload/c_limit,q_auto,w_1280/v1712/enhakkore/recaps/${m.id}/${hexB}.mp4`;
      const foreign = `https://res.cloudinary.com/othercloud/image/upload/v1/enhakkore/recaps/${m.id}/${hexA}`;
      const id = await heldRecap(m, 'cld', [{ url: photo, kind: 'IMAGE' }, { url: video, kind: 'VIDEO' }, { url: foreign, kind: 'IMAGE' }]);
      await deleteAccount(m);

      calls = [];
      answer = () => new Error('Cloudinary unavailable');
      await applyDeletedAccountRetention(LATER());
      const h = await holdRow(id);
      assert.equal(heldContentRemoved(h.payload), true, 'text removed on time');
      assert.deepEqual(pendingOf(h.payload), [
        { kind: 'RECAP_MEDIA', assetId: `enhakkore/recaps/${m.id}/${hexA}`, resourceType: 'image' },
        { kind: 'RECAP_MEDIA', assetId: `enhakkore/recaps/${m.id}/${hexB}`, resourceType: 'video' },
      ]);

      calls = [];
      answer = () => ({ result: 'ok' });
      await applyDeletedAccountRetention(LATER());
      assert.deepEqual(calls, [
        { id: `enhakkore/recaps/${m.id}/${hexA}`, resource_type: 'image', type: 'upload' },
        { id: `enhakkore/recaps/${m.id}/${hexB}`, resource_type: 'video', type: 'upload' },
      ]);
      assert.equal((await holdRow(id)).payload, REMOVED_PAYLOAD);
      assert.deepEqual(JSON.parse((await auditFor([id])).at(-1)!.after ?? '{}'), { filesDeleted: 2, filesKeptInUse: 0, filesWaiting: 0 });
    });
  });
});
