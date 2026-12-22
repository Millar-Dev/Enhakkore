import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { env } from '../src/env';
import { encryptText } from '../src/lib/crypto';
import { ApiError } from '../src/lib/http';
import { CONTENT_MODERATION_KEY, clearContentModerationCache } from '../src/services/contentModerationSettings';
import { clearWordFilterCache } from '../src/services/moderationTerms';
import { fileInUse } from '../src/services/heldPostFiles';
import { FILE_UNAVAILABLE_CODE, FILE_UNAVAILABLE_MESSAGE } from '../src/services/fileReferenceGuard';
import { DELETED_ACCOUNT_RETENTION_DAYS, REMOVED_PAYLOAD, applyDeletedAccountRetention } from '../src/services/heldPostRetention';
import { fileStorage, type FileStorage } from '../src/services/storage';
import { ACCOUNTS, DEMO_PASSWORD, type Api, prisma, startApi } from './helpers';
import { localUploadHeaders, sampleFile } from './uploadSample';

/**
 * M17 — no new uses of files waiting to be deleted.
 *
 * A deleted member's held-post files are deleted 90 days after the deletion
 * unless something uses them (M15). From the deletion on, the app refuses any
 * database write that adds a new use of one of those files (a new record, or
 * an update putting it where it was not), so by the time the files are
 * checked every use is long saved and seen. Records that already mention a
 * file stay usable; other files, and other members' chats and uploads, are
 * untouched. Private messages are encrypted at rest: the guard and the
 * cleanup's use check read them decrypted, in memory only.
 *
 * Only a made-up test word is used (never the starter list), and the switch
 * ends OFF.
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const stamp = Date.now().toString(36).slice(-6);
let n = 0;

const WORD = 'quorblesnatch'; // INSULTS
const BASE = '/cc/content-moderation';
const PASSWORD = 'TestPass-123';
const DAY = 86_400_000;
const LATER = () => new Date(Date.now() + DELETED_ACCOUNT_RETENTION_DAYS * DAY + DAY);

const settings = async () => (await api.request('GET', `${BASE}/settings`, { token: owner })).body;
async function setSwitch(enabled: boolean) {
  const s = await settings();
  const r = await api.request('PUT', `${BASE}/switch`, { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { enabled, reason: 'M17 file guard test', version: s.version } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

type Person = { id: string; token: string };
const person = (prefix: string): Promise<Person> => api.register(`${prefix}${++n}`);
type Uploaded = { assetId: string; format: string; url: string };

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
const exists = (f: Uploaded) => fs.existsSync(path.join(env.storage.localDir, 'public', `${f.assetId}.${f.format}`));

let activityId = '';
async function heldRecap(p: Person, label: string, urls: string[]): Promise<string> {
  await prisma.activityParticipant.create({ data: { activityId, userId: p.id, status: 'APPROVED' } });
  const media = urls.map((url) => ({ url, kind: 'IMAGE' as const }));
  const r = await api.request('POST', '/recaps', { token: p.token, body: { activityId, caption: `${label} ${stamp} what a ${WORD}`, media, clientKey: `m17${stamp}${label}` } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  return r.body.holdId;
}
const deleteAccount = async (p: Person) => {
  const r = await api.request('POST', '/me/delete-account', { token: p.token, body: { password: PASSWORD, confirm: 'DELETE' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
};

/** A deleted member whose held post carries a photo, plus a chat that existed before. */
async function deletedWithHeldPhoto(label: string) {
  const author = await person(`m17${label}`);
  const photo = await upload(author.token, 'RECAP_MEDIA');
  const holdId = await heldRecap(author, label, [photo.url]);
  return { author, photo, holdId };
}

async function groupChat(label: string) {
  return prisma.conversation.create({ data: { title: `M17 ${label} ${stamp}`, kind: 'GROUP' } });
}
async function directChat(a: Person, b: Person) {
  return prisma.conversation.create({
    data: { title: 'Direct', kind: 'DIRECT', directKey: [a.id, b.id].sort().join(':'), requestStatus: 'ACCEPTED', requestedById: a.id, members: { create: [{ userId: a.id }, { userId: b.id }] } },
  });
}
const sendDirect = (from: Person, conversationId: string, attachments: string[], kind = 'IMAGE') =>
  api.request('POST', `/messages/${conversationId}/messages`, { token: from.token, body: { kind, body: 'Photo', attachments } });

const isRefusal = (e: unknown) => e instanceof ApiError && e.status === 422 && e.code === FILE_UNAVAILABLE_CODE && e.message === FILE_UNAVAILABLE_MESSAGE;
/** Records anywhere (plain text columns) that mention the file, excluding the audit trail and stored copies. */
const messagesMentioning = (assetId: string) => prisma.message.count({ where: { OR: [{ attachments: { contains: assetId } }, { body: { contains: assetId } }] } });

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
  const org = await person('m17org');
  const act = await prisma.activity.create({ data: { slug: `m17-act-${stamp}`, title: `M17 activity ${stamp}`, description: 'A real activity.', organiserName: 'Org', organiserUserId: org.id, status: 'COMPLETED', startsAt: new Date(Date.now() - DAY) } });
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

describe('new uses are refused', () => {
  test('a new record mentioning a deleted member’s held-post file is refused, in any link form', async () => {
    const { author, photo } = await deletedWithHeldPhoto('new');
    await deleteAccount(author);
    const conv = await groupChat('new');
    const poster = await person('m17poster');
    for (const attachments of [JSON.stringify([photo.url]), `see https://res.cloudinary.com/x/image/upload/v1/${photo.assetId}.png`]) {
      await assert.rejects(prisma.message.create({ data: { conversationId: conv.id, userId: poster.id, body: 'reposted', attachments } }), isRefusal);
    }
    // Other tables too: a group resource and a profile photo.
    await assert.rejects(prisma.user.update({ where: { id: poster.id }, data: { avatarUrl: photo.url } }), isRefusal);
    assert.equal(await messagesMentioning(photo.assetId), 0, 'nothing was saved');
  });

  test('the cleanup’s own waiting list and the audit trail are not refused', async () => {
    const { author, photo, holdId } = await deletedWithHeldPhoto('own');
    await deleteAccount(author);
    await withRemove(async () => {
      throw new Error('storage unavailable');
    }, () => applyDeletedAccountRetention(LATER()));
    const row = await prisma.moderationHold.findUniqueOrThrow({ where: { id: holdId } });
    assert.ok(row.payload.includes(photo.assetId), 'the file is listed as waiting');
    await applyDeletedAccountRetention(LATER());
    assert.equal((await prisma.moderationHold.findUniqueOrThrow({ where: { id: holdId } })).payload, REMOVED_PAYLOAD);
    assert.equal(exists(photo), false, 'deleted on the retry');
  });

  test('a new held post (someone else’s submission) mentioning the file is refused', async () => {
    const { author, photo } = await deletedWithHeldPhoto('reheld');
    await deleteAccount(author);
    const other = await person('m17reheld');
    await prisma.activityParticipant.create({ data: { activityId, userId: other.id, status: 'APPROVED' } });
    const r = await api.request('POST', '/recaps', { token: other.token, body: { activityId, caption: `again ${WORD}`, media: [{ url: photo.url, kind: 'IMAGE' }], clientKey: `m17${stamp}reheld2` } });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(r.body.error.code, FILE_UNAVAILABLE_CODE);
    assert.equal(r.body.error.message, FILE_UNAVAILABLE_MESSAGE);
  });
});

describe('chats', () => {
  test('forwarding the file into a private chat is refused with a clear message (Option 1)', async () => {
    const { author, photo } = await deletedWithHeldPhoto('fwd');
    const a = await person('m17fwda');
    const b = await person('m17fwdb');
    const dm = await directChat(a, b);
    await deleteAccount(author);
    const r = await sendDirect(a, dm.id, [photo.url]);
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.deepEqual({ code: r.body.error.code, message: r.body.error.message }, { code: FILE_UNAVAILABLE_CODE, message: FILE_UNAVAILABLE_MESSAGE });
    assert.equal(await prisma.message.count({ where: { conversationId: dm.id } }), 0, 'nothing was sent');
  });

  test('ordinary chat attachments, texts and a deleted member’s other files still work', async () => {
    const a = await person('m17chata');
    const b = await person('m17chatb');
    const dm = await directChat(a, b);
    const mine = await upload(a.token, 'CHAT_MEDIA');
    assert.equal((await sendDirect(a, dm.id, [mine.url])).status, 201, 'own photo');
    assert.equal((await api.request('POST', `/messages/${dm.id}/messages`, { token: b.token, body: { kind: 'TEXT', body: 'hello there' } })).status, 201, 'text');
    // A deleted member's file that was never in a held post is not restricted.
    const gone = await person('m17chatgone');
    const notHeld = await upload(gone.token, 'CHAT_MEDIA');
    await deleteAccount(gone);
    assert.equal((await sendDirect(b, dm.id, [notHeld.url])).status, 201, 'not a held-post file');
    // Group chats: a member's own file.
    const conv = await groupChat('ordinary');
    await prisma.message.create({ data: { conversationId: conv.id, userId: a.id, body: 'pic', attachments: JSON.stringify([mine.url]) } });
  });

  test('a private message from before the deletion keeps the file (encrypted messages are checked)', async () => {
    const { author, photo } = await deletedWithHeldPhoto('dmkeep');
    const a = await person('m17dmkeepa');
    const b = await person('m17dmkeepb');
    const dm = await directChat(a, b);
    assert.equal((await sendDirect(a, dm.id, [photo.url])).status, 201, 'shared before the deletion');
    const stored = await prisma.message.findFirstOrThrow({ where: { conversationId: dm.id } });
    assert.equal(stored.attachments.includes(photo.assetId), false, 'stored encrypted: a database search cannot see it');
    await deleteAccount(author);
    await applyDeletedAccountRetention(LATER());
    assert.equal(exists(photo), true, 'kept: a private message uses it');
  });

  test('an unreadable private message means no file is deleted (kept waiting)', async () => {
    const { author, photo, holdId } = await deletedWithHeldPhoto('unreadable');
    const a = await person('m17unra');
    const b = await person('m17unrb');
    const dm = await directChat(a, b);
    const parts = encryptText('hello').split(':');
    parts[2] = 'A'.repeat(parts[2]!.length); // right format, wrong tag
    const broken = parts.join(':');
    const id = `m17broken${stamp}`;
    await prisma.$executeRaw`INSERT INTO "Message" ("id", "conversationId", "userId", "body", "attachments", "encrypted") VALUES (${id}, ${dm.id}, ${a.id}, ${broken}, ${'[]'}, ${true})`;
    await deleteAccount(author);
    try {
      await applyDeletedAccountRetention(LATER());
      assert.equal(exists(photo), true, 'not deleted while use is unknown');
      assert.ok((await prisma.moderationHold.findUniqueOrThrow({ where: { id: holdId } })).payload.includes(photo.assetId), 'still waiting');
    } finally {
      await prisma.message.delete({ where: { id } });
    }
    await applyDeletedAccountRetention(LATER());
    assert.equal(exists(photo), false, 'deleted once every message can be read');
  });
});

describe('existing uses', () => {
  test('records that already mention the file stay usable; adding it elsewhere is refused', async () => {
    const { author, photo } = await deletedWithHeldPhoto('existing');
    const conv = await groupChat('existing');
    const poster = await person('m17existing');
    const old = await prisma.message.create({ data: { conversationId: conv.id, userId: poster.id, body: 'before', attachments: JSON.stringify([photo.url]) } });
    const plain = await prisma.message.create({ data: { conversationId: conv.id, userId: poster.id, body: 'no file' } });
    await deleteAccount(author);

    await prisma.message.update({ where: { id: old.id }, data: { pinned: true } });
    await prisma.message.update({ where: { id: old.id }, data: { attachments: JSON.stringify([photo.url]), body: 'edited' } });
    await prisma.message.updateMany({ where: { id: old.id }, data: { attachments: JSON.stringify([photo.url, photo.url]) } });
    await prisma.message.upsert({ where: { id: old.id }, create: { conversationId: conv.id, userId: poster.id, body: 'x' }, update: { attachments: JSON.stringify([photo.url]) } });
    await prisma.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: new Date() } });

    await assert.rejects(prisma.message.update({ where: { id: plain.id }, data: { attachments: JSON.stringify([photo.url]) } }), isRefusal);
    await assert.rejects(prisma.message.updateMany({ where: { conversationId: conv.id }, data: { attachments: JSON.stringify([photo.url]) } }), isRefusal, 'one of the records does not mention it');
    await assert.rejects(prisma.message.upsert({ where: { id: `m17none${stamp}` }, create: { conversationId: conv.id, userId: poster.id, body: 'new', attachments: JSON.stringify([photo.url]) }, update: {} }), isRefusal);
    // Nested create through an update of the conversation: a new record.
    await assert.rejects(prisma.conversation.update({ where: { id: conv.id }, data: { messages: { create: { userId: poster.id, body: 'nested', attachments: JSON.stringify([photo.url]) } } } }), isRefusal);
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: plain.id } })).attachments, '[]');
    assert.equal(await messagesMentioning(photo.assetId), 1, 'only the record from before');
  });

  test('a use created before the account was deleted protects the file at cleanup', async () => {
    const { author, photo } = await deletedWithHeldPhoto('before');
    const conv = await groupChat('before');
    const poster = await person('m17before');
    await prisma.message.create({ data: { conversationId: conv.id, userId: poster.id, body: 'shared', attachments: JSON.stringify([photo.url]) } });
    await deleteAccount(author);
    await applyDeletedAccountRetention(LATER());
    assert.equal(exists(photo), true, 'kept');
  });
});

describe('the cleanup/reference race', () => {
  test('a new use attempted between the check and the deletion is refused; nothing points at the deleted file', async () => {
    const { author, photo } = await deletedWithHeldPhoto('gap');
    const conv = await groupChat('gap');
    const poster = await person('m17gap');
    await deleteAccount(author);
    let attempted = 0;
    const storage = fileStorage();
    const real = storage.remove.bind(storage);
    await withRemove(async (kind, assetId, hint) => {
      // fileInUse has just answered "unused"; this is the gap before the delete.
      attempted += 1;
      await assert.rejects(prisma.message.create({ data: { conversationId: conv.id, userId: poster.id, body: 'in the gap', attachments: JSON.stringify([photo.url]) } }), isRefusal);
      return real(kind, assetId, hint);
    }, () => applyDeletedAccountRetention(LATER()));
    assert.equal(attempted, 1);
    assert.equal(exists(photo), false, 'deleted');
    assert.equal(await messagesMentioning(photo.assetId), 0, 'no record refers to the deleted file');
  });

  test('writes racing the whole cleanup run: no record mentions the file at any point up to its deletion', async () => {
    const { author, photo } = await deletedWithHeldPhoto('race');
    const conv = await groupChat('race');
    const poster = await person('m17race');
    await deleteAccount(author);
    let stop = false;
    let refusedCount = 0;
    const writer = (async () => {
      while (!stop) {
        try {
          await prisma.message.create({ data: { conversationId: conv.id, userId: poster.id, body: 'race', attachments: JSON.stringify([photo.url]) } });
        } catch (e) {
          if (!isRefusal(e)) throw e;
          refusedCount += 1;
        }
        await new Promise((r) => setImmediate(r));
      }
    })();
    const storage = fileStorage();
    const real = storage.remove.bind(storage);
    const seen: number[] = [];
    try {
      await withRemove(async (kind, assetId, hint) => {
        seen.push(await messagesMentioning(photo.assetId)); // the moment of deletion
        const result = await real(kind, assetId, hint);
        seen.push(await messagesMentioning(photo.assetId)); // the file is gone; still listed on the held row
        stop = true; // from here the file no longer exists: a later link to it cannot cause a deletion
        return result;
      }, () => applyDeletedAccountRetention(LATER()));
    } finally {
      stop = true;
      await writer;
    }
    assert.ok(refusedCount > 0, 'writes really ran during the cleanup');
    assert.deepEqual(seen, [0, 0], 'no record mentioned the file before, during or right after its deletion');
    assert.equal(exists(photo), false);
  });

  test('control: a record written around the app in that gap would be missed (what the guard prevents)', async () => {
    const { author, photo } = await deletedWithHeldPhoto('control');
    const conv = await groupChat('control');
    const poster = await person('m17control');
    await deleteAccount(author);
    const storage = fileStorage();
    const real = storage.remove.bind(storage);
    const id = `m17ctl${stamp}`;
    const attachments = JSON.stringify([photo.url]);
    await withRemove(async (kind, assetId, hint) => {
      await prisma.$executeRaw`INSERT INTO "Message" ("id", "conversationId", "userId", "body", "attachments") VALUES (${id}, ${conv.id}, ${poster.id}, ${'raw'}, ${attachments})`;
      return real(kind, assetId, hint);
    }, () => applyDeletedAccountRetention(LATER()));
    assert.equal(exists(photo), false, 'deleted under a record the check could not see');
    assert.equal(await messagesMentioning(photo.assetId), 1);
  });
});

describe('transactions', () => {
  test('a refused write inside an interactive transaction rolls the whole transaction back', async () => {
    const { author, photo } = await deletedWithHeldPhoto('tx');
    const poster = await person('m17tx');
    await deleteAccount(author);
    const title = `M17 tx rollback ${stamp}`;
    await assert.rejects(
      prisma.$transaction(async (tx) => {
        const conv = await tx.conversation.create({ data: { title, kind: 'GROUP' } });
        await tx.message.create({ data: { conversationId: conv.id, userId: poster.id, body: 'x', attachments: JSON.stringify([photo.url]) } });
      }),
      isRefusal,
    );
    assert.equal(await prisma.conversation.count({ where: { title } }), 0, 'the earlier write in the transaction was not kept');
  });

  test('the guard reads through the transaction (it sees the transaction’s own uncommitted changes)', async () => {
    const live = await person('m17txlive');
    const photo = await upload(live.token, 'RECAP_MEDIA');
    await heldRecap(live, 'txlive', [photo.url]);
    const poster = await person('m17txposter');
    const conv = await groupChat('txlive');
    await assert.rejects(
      prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: live.id }, data: { status: 'DELETED' } });
        await tx.message.create({ data: { conversationId: conv.id, userId: poster.id, body: 'x', attachments: JSON.stringify([photo.url]) } });
      }),
      isRefusal,
    );
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: live.id } })).status, 'ACTIVE', 'rolled back');
    // Outside any transaction the member is active, so the same write is allowed.
    await prisma.message.create({ data: { conversationId: conv.id, userId: poster.id, body: 'x', attachments: JSON.stringify([photo.url]) } });
  });

  test('a batch transaction with a refused write saves nothing', async () => {
    const { author, photo } = await deletedWithHeldPhoto('batch');
    const poster = await person('m17batch');
    const conv = await groupChat('batch');
    await deleteAccount(author);
    const title = `M17 batch rollback ${stamp}`;
    await assert.rejects(
      prisma.$transaction([
        prisma.conversation.create({ data: { title, kind: 'GROUP' } }),
        prisma.message.create({ data: { conversationId: conv.id, userId: poster.id, body: 'x', attachments: JSON.stringify([photo.url]) } }),
      ]),
      isRefusal,
    );
    assert.equal(await prisma.conversation.count({ where: { title } }), 0);
  });

  test('ordinary writes in transactions work, including member uploads', async () => {
    const a = await person('m17txok');
    const mine = await upload(a.token, 'CHAT_MEDIA');
    const title = `M17 tx ok ${stamp}`;
    const result = await prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.create({ data: { title, kind: 'GROUP' } });
      await tx.message.create({ data: { conversationId: conv.id, userId: a.id, body: 'ok', attachments: JSON.stringify([mine.url]) } });
      await tx.message.updateMany({ where: { conversationId: conv.id }, data: { pinned: true } });
      return conv.id;
    });
    assert.equal(await prisma.message.count({ where: { conversationId: result, pinned: true } }), 1);
    const [conv] = await prisma.$transaction([prisma.conversation.findFirstOrThrow({ where: { title } })]);
    assert.equal(conv.id, result);
    assert.equal(await fileInUse(mine.assetId), true);
  });
});
