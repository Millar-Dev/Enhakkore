import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import sharp from 'sharp';
import { env } from '../src/env';
import { setImageClassifier } from '../src/services/safety';
import { prisma, startApi, type Api } from './helpers';

/**
 * A chat or recap photo that the safety check could not fully check is never
 * delivered as if it were clean: the sender is told to try again, nothing is
 * stored, and no strike is recorded (it was not caught, only not checked).
 * With photo checking switched off (no classifier and no Anthropic key) no
 * photo can be checked, so none is delivered: the same retry message, no strike.
 */

let api: Api;
const stamp = Date.now().toString(36).slice(-5);
const folder = `photo-check-callers-${crypto.randomUUID()}`;
const savedKey = process.env.ANTHROPIC_API_KEY;
let counter = 0;
let calls = 0;

before(async () => {
  delete process.env.ANTHROPIC_API_KEY;
  api = await startApi();
});
after(async () => {
  setImageClassifier(null);
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
  fs.rmSync(path.join(env.storage.localDir, 'public', folder), { recursive: true, force: true });
  await api.close();
});

/** Writes bytes straight into public storage, as a stored upload, and returns its address on this API. */
function stored(name: string, bytes: Buffer) {
  const rel = `${folder}/${crypto.randomUUID()}-${name}`;
  const onDisk = path.join(env.storage.localDir, 'public', rel);
  fs.mkdirSync(path.dirname(onDisk), { recursive: true });
  fs.writeFileSync(onDisk, bytes);
  return `${new URL(api.base).origin}/uploads/${rel}`;
}

/** A photo with real detail (noise over a colour), so a cut-off copy is clearly missing data. */
const photo = (colour: string) =>
  sharp(crypto.randomBytes(320 * 320 * 3), { raw: { width: 320, height: 320, channels: 3 } })
    .composite([{ input: { create: { width: 120, height: 120, channels: 3, background: colour } } }])
    .jpeg({ quality: 92 })
    .toBuffer();
/** A classifier that says "not sexual" to everything, so only the check's own completeness decides. */
const allClean = () => setImageClassifier(async () => {
  calls += 1;
  return false;
});

async function member(prefix: string) {
  counter += 1;
  const username = `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20);
  const res = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email: `${prefix}-${stamp}-${counter}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10', username },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { token: res.body.token as string, id: res.body.user.id as string };
}

describe('community chat: a photo that could not be fully checked is not delivered', () => {
  let conversationId = '';
  let sender = { token: '', id: '' };

  before(async () => {
    sender = await member('pcc');
    // Its own community, with the sender as an active member of it and of its chat (as r48-chat-removal does).
    const community = await prisma.community.create({ data: { slug: `photo-check-${stamp}`, name: `Photo check ${stamp}`, kind: 'COMMUNITY', status: 'PUBLISHED', chatEnabled: true, members: { create: { userId: sender.id, role: 'MEMBER', status: 'ACTIVE' } } } });
    const conversation = await prisma.conversation.create({ data: { subjectType: 'COMMUNITY', subjectId: community.id, title: community.name, kind: 'GROUP', members: { create: { userId: sender.id } } } });
    conversationId = conversation.id;
  });

  async function send(body: string, url: string) {
    return api.request('POST', `/experience-chats/${conversationId}/messages`, { token: sender.token, body: { body, kind: 'IMAGE', attachments: [url] } });
  }
  async function refusedUnchecked(label: string, url: string) {
    const res = await send(`${label} ${stamp}`, url);
    assert.equal(res.status, 422, `${label}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.error.code, 'photo_unchecked', label);
    assert.equal(await prisma.message.count({ where: { conversationId, body: `${label} ${stamp}` } }), 0, `${label}: never stored`);
  }

  test('a truncated, empty or missing photo is refused, not delivered as clean, and is not a strike', async () => {
    allClean();
    const full = await photo('#3a7');
    await refusedUnchecked('truncated jpeg', stored('cut.jpg', full.subarray(0, Math.floor(full.length / 2))));
    await refusedUnchecked('empty file', stored('empty.jpg', Buffer.alloc(0)));
    await refusedUnchecked('missing file', `${new URL(api.base).origin}/uploads/${folder}/never-uploaded.jpg`);
    assert.equal(await prisma.moderationStrike.count({ where: { userId: sender.id } }), 0, 'not checked is not caught: no strike');
    assert.equal(await prisma.message.count({ where: { conversationId, kind: 'SYSTEM', userId: sender.id } }), 0, 'no ⚠️ removal notice either');
  });

  test('a classifier that gives no answer means "not checked", never "clean"', async () => {
    setImageClassifier(async () => null);
    await refusedUnchecked('no verdict', stored('ok.jpg', await photo('#a37')));
    setImageClassifier(async () => {
      throw new Error('overloaded');
    });
    await refusedUnchecked('classifier error', stored('ok2.jpg', await photo('#37a')));
  });

  test('a complete photo the classifier calls clean is still delivered', async () => {
    allClean();
    const res = await send(`clean photo ${stamp}`, stored('fine.jpg', await photo('#77a')));
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });

  test('a photo the classifier flags is still removed with a strike, as before', async () => {
    setImageClassifier(async () => true);
    const res = await send(`flagged ${stamp}`, stored('bad.jpg', await photo('#a77')));
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'sexual_content');
    assert.equal(await prisma.moderationStrike.count({ where: { userId: sender.id, reason: 'SEXUAL_IMAGE' } }), 1);
  });

  test('with photo checking switched off (no classifier, no key) a photo is not delivered: the sender gets the retry message, no strike', async () => {
    setImageClassifier(null);
    const res = await send(`check off ${stamp}`, stored('off.jpg', await photo('#7a7')));
    assert.equal(res.status, 422, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'photo_unchecked');
    assert.match(res.body.error.message, /couldn.t check this photo, so it wasn.t sent\. Try sending it again/);
    assert.equal(await prisma.message.count({ where: { conversationId, body: `check off ${stamp}` } }), 0, 'never stored');
    assert.equal(await prisma.moderationStrike.count({ where: { userId: sender.id, reason: { not: 'SEXUAL_IMAGE' } } }), 0, 'not checked is not caught: no strike');
    assert.equal(await prisma.moderationStrike.count({ where: { userId: sender.id } }), 1, 'only the earlier flagged photo counts');
  });

  test('with photo checking switched off, a text message that carries a photo is not delivered either', async () => {
    setImageClassifier(null);
    const body = `text with photo ${stamp}`;
    const res = await api.request('POST', `/experience-chats/${conversationId}/messages`, { token: sender.token, body: { body, kind: 'TEXT', attachments: [stored('text-off.jpg', await photo('#77a'))] } });
    assert.equal(res.status, 422, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'photo_unchecked');
    assert.equal(await prisma.message.count({ where: { conversationId, body } }), 0, 'never stored');
  });

  test('with photo checking switched off, a text message without photos is still delivered', async () => {
    setImageClassifier(null);
    const res = await api.request('POST', `/experience-chats/${conversationId}/messages`, { token: sender.token, body: { body: `plain text ${stamp}`, kind: 'TEXT', attachments: [] } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });
});

describe('activity recaps: every photo is fully checked before publishing', () => {
  async function recapper() {
    const organiser = await member('pco');
    const author = await member('pca');
    counter += 1;
    const activity = await prisma.activity.create({ data: { slug: `photo-check-${stamp}-${counter}`, title: `Photo check ${counter}`, description: 'A real activity.', organiserName: 'Org', organiserUserId: organiser.id, status: 'COMPLETED', startsAt: new Date(Date.now() - 86_400_000) } });
    await prisma.activityParticipant.create({ data: { activityId: activity.id, userId: author.id, status: 'APPROVED' } });
    return { author, activity };
  }

  test('a truncated photo in a recap is refused and nothing is published', async () => {
    allClean();
    const { author, activity } = await recapper();
    const full = await photo('#3a7');
    const res = await api.request('POST', '/recaps', { token: author.token, body: { activityId: activity.id, media: [{ url: stored('r-ok.jpg', await photo('#a73')), kind: 'IMAGE' }, { url: stored('r-cut.jpg', full.subarray(0, Math.floor(full.length / 2))), kind: 'IMAGE' }] } });
    assert.equal(res.status, 422, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'photo_unchecked');
    assert.equal(await prisma.activityRecap.count({ where: { activityId: activity.id } }), 0);
  });

  test('with photo checking switched off, a recap with photos is refused and nothing is published', async () => {
    setImageClassifier(null);
    const { author, activity } = await recapper();
    const res = await api.request('POST', '/recaps', { token: author.token, body: { activityId: activity.id, media: [{ url: stored('r-off.jpg', await photo('#7a7')), kind: 'IMAGE' }] } });
    assert.equal(res.status, 422, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'photo_unchecked');
    assert.match(res.body.error.message, /couldn.t check one of these photos.*Try again/);
    assert.equal(await prisma.activityRecap.count({ where: { activityId: activity.id } }), 0);
  });

  test('photos 7 to 10 of a recap are checked too', async () => {
    // Flags only the red photo, by its colour, so the verdict depends on which photos were looked at.
    setImageClassifier(async (image) => {
      const { channels } = await sharp(Buffer.from(image.data, 'base64')).stats();
      return channels[0].mean > 200 && channels[1].mean < 60;
    });
    const { author, activity } = await recapper();
    const plain = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#2a6' } }).jpeg().toBuffer();
    const red = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#f00' } }).jpeg().toBuffer();
    const media = Array.from({ length: 9 }, (_, i) => ({ url: stored(`p${i}.jpg`, plain), kind: 'IMAGE' as const }));
    media.push({ url: stored('tenth.jpg', red), kind: 'IMAGE' });
    const res = await api.request('POST', '/recaps', { token: author.token, body: { activityId: activity.id, media } });
    assert.equal(res.status, 422, `the tenth photo is flagged: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.error.code, 'validation_error', 'refused because the 10th photo was flagged, not because it went unchecked');
    assert.equal(await prisma.activityRecap.count({ where: { activityId: activity.id } }), 0);
  });
});
