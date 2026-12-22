import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, beforeEach, describe, test } from 'node:test';
import { env } from '../src/env';
import { reserveUploadMemory, resetLocalUploadState } from '../src/routes/uploads';
import { UPLOAD_RULES } from '../src/services/storage';
import { contentTypeFor, sniffContentType } from '../src/services/storage/sniff';
import { ACCOUNTS, type Api, startApi } from './helpers';
import { localUploadHeaders, sampleFile } from './uploadSample';

/**
 * B5: the local upload route must decide whether a file may be sent before it
 * reads any of it.
 *
 * The proof used throughout: a request announces a large body, sends only its
 * headers and a sliver of the body, and never finishes. A server that waited to
 * read the body first could never answer it. Every refusal below arrives while
 * the body is still unsent, with `Connection: close` so the rest is never taken.
 */

type Ticket = { provider: string; uploadUrl: string; fields: Record<string, string>; headers?: Record<string, string>; assetId: string };

let api: Api;
before(async () => {
  api = await startApi();
});
after(async () => {
  await api.close();
});
beforeEach(() => resetLocalUploadState());

async function ticketFor(token: string, kind: string, contentType = 'image/png', bytes = 1000): Promise<Ticket> {
  const r = await api.request('POST', '/uploads/ticket', { token, body: { kind, contentType, bytes } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as Ticket;
}

/**
 * Sends the headers and `sent` bytes of a body announced as `announced` bytes
 * long, never finishing it, and resolves with the answer (or 'no answer' after
 * `waitMs` — which is what a server that reads the body first would give).
 */
function partialUpload(
  url: string,
  headers: Record<string, string>,
  { announced = 50 * 1024 * 1024, sent = 1024, waitMs = 4000, chunked = false } = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: any } | 'no answer'> {
  return new Promise((resolve, reject) => {
    const boundary = '----b5boundary';
    const request = http.request(url, {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        ...(chunked ? {} : { 'Content-Length': String(announced) }),
        ...headers,
      },
    });
    const timer = setTimeout(() => {
      request.destroy();
      resolve('no answer');
    }, waitMs);
    request.on('response', (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => (text += chunk));
      response.on('end', () => {
        clearTimeout(timer);
        request.destroy();
        let body: unknown = text;
        try {
          body = JSON.parse(text);
        } catch {
          // Plain text answer.
        }
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body });
      });
    });
    request.on('error', (error) => {
      // The server closing an unwanted upload can surface as a reset once the answer is in.
      if ((error as NodeJS.ErrnoException).code === 'ECONNRESET' || (error as NodeJS.ErrnoException).code === 'EPIPE') return;
      clearTimeout(timer);
      reject(error);
    });
    request.write(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.png"\r\nContent-Type: image/png\r\n\r\n`);
    request.write(Buffer.alloc(sent, 0x41));
    // Deliberately never ended.
  });
}

/** A complete upload the way the website sends one. */
async function fullUpload(ticket: Ticket, headers: Record<string, string>, bytes: Buffer, label: string, name = 'file.bin') {
  const form = new FormData();
  for (const [k, v] of Object.entries(ticket.fields)) form.append(k, v);
  form.append('file', new Blob([new Uint8Array(bytes)], { type: label }), name);
  const sent = await fetch(ticket.uploadUrl, { method: 'POST', body: form, headers });
  return { status: sent.status, body: (await sent.json()) as any };
}

/** Signs a ticket the way the API does, for tickets the API would never issue (expired, wrong purpose). */
function forgeTicket(payload: Record<string, string | number>) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', env.jwtSecret).update(body).digest('base64url')}`;
}

function refusedBeforeBody(answer: Awaited<ReturnType<typeof partialUpload>>, status: number, code?: string) {
  assert.notEqual(answer, 'no answer', 'the server waited for the body instead of refusing first');
  if (answer === 'no answer') return;
  assert.equal(answer.status, status, JSON.stringify(answer.body));
  if (code) assert.equal(answer.body?.error?.code, code);
  assert.equal(answer.headers.connection, 'close', 'the rest of the upload is not taken in');
}

describe('B5 — local uploads are checked before the body is read', () => {
  test('a local ticket carries the ticket in a header, not in the form', async () => {
    const m = await api.register('b5shape');
    const t = await ticketFor(m.token, 'AVATAR');
    assert.equal(t.provider, 'local');
    assert.deepEqual(t.fields, {}, 'nothing secret travels in the form body');
    assert.ok(t.headers?.['X-Upload-Ticket'], 'the ticket is sent as a header');
  });

  test('no sign-in: refused before the body, even with a genuine ticket', async () => {
    const m = await api.register('b5anon');
    const t = await ticketFor(m.token, 'AVATAR');
    refusedBeforeBody(await partialUpload(t.uploadUrl, { ...t.headers }), 401, 'unauthorized');
  });

  test('a made-up sign-in: refused before the body', async () => {
    const m = await api.register('b5fake');
    const t = await ticketFor(m.token, 'AVATAR');
    refusedBeforeBody(await partialUpload(t.uploadUrl, { ...t.headers, Authorization: 'Bearer not-a-real-token' }), 401);
  });

  test('no ticket, a garbled ticket or a tampered ticket: refused before the body', async () => {
    const m = await api.register('b5bad');
    const t = await ticketFor(m.token, 'AVATAR');
    const auth = { Authorization: `Bearer ${m.token}` };
    refusedBeforeBody(await partialUpload(t.uploadUrl, auth), 422, 'upload_token');
    refusedBeforeBody(await partialUpload(t.uploadUrl, { ...auth, 'X-Upload-Ticket': 'garbage' }), 422, 'upload_token');
    const [body, sig] = t.headers!['X-Upload-Ticket']!.split('.');
    const swapped = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body!, 'base64url').toString()), kind: 'MEDIA_VIDEO' })).toString('base64url');
    refusedBeforeBody(await partialUpload(t.uploadUrl, { ...auth, 'X-Upload-Ticket': `${swapped}.${sig}` }), 422, 'upload_token');
  });

  test('an expired ticket: refused before the body', async () => {
    const m = await api.register('b5old');
    const t = await ticketFor(m.token, 'AVATAR');
    const expired = forgeTicket({ p: 'upload', kind: 'AVATAR', assetId: t.assetId, exp: Date.now() - 1000 });
    refusedBeforeBody(await partialUpload(t.uploadUrl, { Authorization: `Bearer ${m.token}`, 'X-Upload-Ticket': expired }), 422, 'upload_expired');
  });

  test('a signed private-file link cannot be used as an upload ticket', async () => {
    const m = await api.register('b5link');
    const t = await ticketFor(m.token, 'AVATAR');
    // Same signer, same fields as a private-file link, but no upload purpose.
    const link = forgeTicket({ kind: 'AVATAR', assetId: t.assetId, format: 'webp', exp: Date.now() + 60_000 });
    refusedBeforeBody(await partialUpload(t.uploadUrl, { Authorization: `Bearer ${m.token}`, 'X-Upload-Ticket': link }), 422, 'upload_token');
  });

  test('another account’s ticket: refused before the body', async () => {
    const owner = await api.register('b5owner');
    const thief = await api.register('b5thief');
    const t = await ticketFor(owner.token, 'AVATAR');
    refusedBeforeBody(await partialUpload(t.uploadUrl, localUploadHeaders(thief.token, t)), 403, 'forbidden');
  });

  test('a used ticket: refused before the body, also after a restart', async () => {
    const m = await api.register('b5reuse');
    const t = await ticketFor(m.token, 'AVATAR');
    const png = await sampleFile('image/png');
    const first = await fullUpload(t, localUploadHeaders(m.token, t), png, 'image/png', 'a.png');
    assert.equal(first.status, 201, JSON.stringify(first.body));

    const withinLimit = { announced: 2 * 1024 * 1024 };
    refusedBeforeBody(await partialUpload(t.uploadUrl, localUploadHeaders(m.token, t), withinLimit), 409, 'upload_used');
    resetLocalUploadState(); // what a restart forgets; the stored file still shows the ticket was used
    refusedBeforeBody(await partialUpload(t.uploadUrl, localUploadHeaders(m.token, t), withinLimit), 409, 'upload_used');
  });

  test('a ticket is spent when accepted, so two requests cannot share it', async () => {
    const m = await api.register('b5twice');
    const t = await ticketFor(m.token, 'TRIP_IMAGE');
    // The first request is admitted and left hanging mid-body…
    const hanging = partialUpload(t.uploadUrl, localUploadHeaders(m.token, t), { announced: 2 * 1024 * 1024, sent: 1024, waitMs: 3000 });
    await new Promise((r) => setTimeout(r, 800));
    // …so the same ticket is already spent for anyone else.
    refusedBeforeBody(await partialUpload(t.uploadUrl, localUploadHeaders(m.token, t), { announced: 2 * 1024 * 1024 }), 409, 'upload_used');
    assert.equal(await hanging, 'no answer', 'the admitted upload was waiting for its body, as it should');
  });

  test('a size over the ticket’s own kind limit: refused before the body (not one 100MB limit)', async () => {
    const m = await api.register('b5size');
    const avatar = await ticketFor(m.token, 'AVATAR');
    // 5MB is far under the old single 100MB limit, but over the 4MB avatar limit.
    refusedBeforeBody(await partialUpload(avatar.uploadUrl, localUploadHeaders(m.token, avatar), { announced: 5 * 1024 * 1024 }), 413, 'file_too_large');

    // The same 5MB is within a trip photo's 8MB, so that ticket is admitted and waits for the body.
    const trip = await ticketFor(m.token, 'TRIP_IMAGE');
    assert.equal(await partialUpload(trip.uploadUrl, localUploadHeaders(m.token, trip), { announced: 5 * 1024 * 1024, waitMs: 1200 }), 'no answer');
  });

  test('an oversize body with no declared length is cut off at the kind’s limit', async () => {
    const m = await api.register('b5chunk');
    const t = await ticketFor(m.token, 'AVATAR');
    // Streams more than the 4MB avatar limit without announcing a length.
    const answer = await new Promise<{ status: number; connection?: string; body: any }>((resolve, reject) => {
      const boundary = '----b5chunked';
      const request = http.request(t.uploadUrl, { method: 'POST', headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Transfer-Encoding': 'chunked', ...localUploadHeaders(m.token, t) } });
      request.on('response', (response) => {
        let text = '';
        response.on('data', (c) => (text += c));
        response.on('end', () => {
          request.destroy();
          resolve({ status: response.statusCode ?? 0, connection: response.headers.connection, body: JSON.parse(text) });
        });
      });
      request.on('error', (error) => ((error as NodeJS.ErrnoException).code === 'ECONNRESET' || (error as NodeJS.ErrnoException).code === 'EPIPE' ? undefined : reject(error)));
      request.write(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.png"\r\nContent-Type: image/png\r\n\r\n`);
      const chunk = Buffer.alloc(256 * 1024, 0x42);
      let sent = 0;
      const pump = () => {
        while (sent < 6 * 1024 * 1024) {
          sent += chunk.length;
          if (!request.write(chunk)) return void request.once('drain', pump);
        }
        request.end(`\r\n--${boundary}--\r\n`);
      };
      pump();
    });
    assert.equal(answer.status, 413, JSON.stringify(answer.body));
    assert.equal(answer.body.error.code, 'file_too_large');
    assert.equal(answer.connection, 'close');
  });

  test('a body that is not a form upload: refused before it is read', async () => {
    const m = await api.register('b5json');
    const t = await ticketFor(m.token, 'AVATAR');
    const r = await fetch(t.uploadUrl, { method: 'POST', headers: { ...localUploadHeaders(m.token, t), 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(1024) });
    assert.equal(r.status, 415);
    assert.equal(r.headers.get('connection'), 'close');
  });

  test('when Cloudinary is the provider, the local route refuses before the body', async () => {
    const m = await api.register('b5cloud');
    const t = await ticketFor(m.token, 'AVATAR');
    const storage = env.storage as { provider: string };
    const saved = storage.provider;
    storage.provider = 'cloudinary';
    try {
      refusedBeforeBody(await partialUpload(t.uploadUrl, localUploadHeaders(m.token, t)), 404, 'not_found');
      // Even with no sign-in at all: nothing about the request is read.
      refusedBeforeBody(await partialUpload(t.uploadUrl, {}), 404, 'not_found');
    } finally {
      storage.provider = saved;
    }
  });

  test('repeated attempts from one account are limited', async () => {
    const m = await api.register('b5flood');
    const t = await ticketFor(m.token, 'AVATAR');
    const headers = { Authorization: `Bearer ${m.token}`, 'X-Upload-Ticket': 'garbage', 'Content-Type': 'multipart/form-data; boundary=x' };
    let last = { status: 0, body: {} as any };
    let attempts = 0;
    while (attempts < 200) {
      attempts += 1;
      const r = await fetch(t.uploadUrl, { method: 'POST', headers, body: '--x--\r\n' });
      last = { status: r.status, body: await r.json() };
      if (r.status === 429) break;
    }
    assert.equal(last.status, 429, 'refused attempts count too, so guessing tickets is slow');
    assert.equal(attempts, 121, 'the upload limit (120 in ten minutes outside production), not the general one');
    assert.match(last.body.error.message, /Too many uploads/);
    // The limit is per account: a different member is not affected.
    const other = await api.register('b5calm');
    const ok = await ticketFor(other.token, 'AVATAR');
    const sent = await fullUpload(ok, localUploadHeaders(other.token, ok), await sampleFile('image/png'), 'image/png');
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
  });

  test('memory held by uploads in flight is capped, per account and overall', () => {
    resetLocalUploadState();
    const releases = [reserveUploadMemory('a', 1), reserveUploadMemory('a', 1), reserveUploadMemory('a', 1)];
    assert.ok(releases.every(Boolean));
    assert.equal(reserveUploadMemory('a', 1), null, 'a fourth upload from one account waits');
    releases[0]!();
    releases[0]!(); // releasing twice does not free twice
    assert.ok(reserveUploadMemory('a', 1), 'room again once one finishes');
    const video = UPLOAD_RULES.MEDIA_VIDEO.maxBytes;
    assert.ok(reserveUploadMemory('b', video));
    assert.equal(reserveUploadMemory('c', video), null, 'two 100MB videos at once would not fit');
    resetLocalUploadState();
  });
});

describe('B5 — the file’s own bytes decide what it is', () => {
  async function send(kind: string, label: string, bytes: Buffer, token?: string) {
    const who = token ?? (await api.register('b5type')).token;
    const t = await ticketFor(who, kind, label, bytes.length);
    return fullUpload(t, localUploadHeaders(who, t), bytes, label);
  }

  test('a PDF labelled as a photo is refused where only photos are accepted', async () => {
    const r = await send('AVATAR', 'image/png', await sampleFile('application/pdf'));
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'file_type');
  });

  test('a web page or a program labelled as a photo or a video is refused', async () => {
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]);
    const operator = await api.login(ACCOUNTS.pendingOrganizer);
    for (const [kind, label, bytes] of [['AVATAR', 'image/jpeg', html], ['RECAP_MEDIA', 'video/mp4', exe], ['CHAT_MEDIA', 'audio/mpeg', html], ['VERIFICATION_DOCUMENT', 'application/pdf', exe]] as const) {
      const r = await send(kind, label, bytes, kind === 'VERIFICATION_DOCUMENT' ? operator : undefined);
      assert.equal(r.status, 422, `${kind} ${label}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error.code, 'file_type');
    }
  });

  test('a video labelled as a photo is refused where only photos are accepted', async () => {
    const r = await send('AVATAR', 'image/png', await sampleFile('video/mp4'));
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'file_type');
  });

  test('a photo header with nothing readable behind it is refused, not stored as-is', async () => {
    const broken = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('not really a picture')]);
    const r = await send('AVATAR', 'image/png', broken);
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'file_unreadable');
  });

  test('a real PDF with a wrong label is stored as the PDF it is', async () => {
    const token = await api.login(ACCOUNTS.pendingOrganizer);
    const r = await send('VERIFICATION_DOCUMENT', 'image/png', await sampleFile('application/pdf'), token);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.format, 'pdf');
  });

  test('genuine files of every accepted family still upload', async () => {
    const cases: [string, string, string][] = [
      ['AVATAR', 'image/jpeg', 'webp'],
      ['TRIP_IMAGE', 'image/png', 'webp'],
      ['EXPERIENCE_PHOTO', 'image/webp', 'webp'],
      ['RECAP_MEDIA', 'video/mp4', 'mp4'],
      ['RECAP_MEDIA', 'video/quicktime', 'mov'],
      ['RECAP_MEDIA', 'video/webm', 'webm'],
      ['CHAT_MEDIA', 'audio/webm', 'webm'],
      ['CHAT_MEDIA', 'audio/mp4', 'mp4'],
      ['CHAT_MEDIA', 'audio/ogg', 'ogg'],
      ['CHAT_MEDIA', 'audio/mpeg', 'mp3'],
      ['CHAT_MEDIA', 'application/pdf', 'pdf'],
    ];
    for (const [kind, label, format] of cases) {
      const member = await api.register('b5ok');
      const r = await send(kind, label, await sampleFile(label), member.token);
      assert.equal(r.status, 201, `${kind} ${label}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.format, format, `${kind} ${label}`);
      const confirmed = await api.request('POST', '/uploads/confirm', {
        token: member.token,
        body: { kind, assetId: r.body.public_id, version: String(r.body.version), signature: r.body.signature, format: r.body.format, bytes: r.body.bytes },
      });
      assert.equal(confirmed.status, 200, `${kind} ${label} confirm: ${JSON.stringify(confirmed.body)}`);
    }
  });

  test('the sniffer recognises every picture format by its bytes alone', async () => {
    for (const type of PICTURE_FORMATS) assert.equal(sniffContentType(await sampleFile(type)), type, type);
  });

  test('the sniffer recognises each format by its bytes alone', async () => {
    assert.equal(sniffContentType(await sampleFile('image/jpeg')), 'image/jpeg');
    assert.equal(sniffContentType(await sampleFile('image/png')), 'image/png');
    assert.equal(sniffContentType(await sampleFile('image/gif')), 'image/gif');
    assert.equal(sniffContentType(await sampleFile('image/webp')), 'image/webp');
    assert.equal(sniffContentType(await sampleFile('application/pdf')), 'application/pdf');
    assert.equal(sniffContentType(await sampleFile('video/mp4')), 'video/mp4');
    assert.equal(sniffContentType(await sampleFile('video/quicktime')), 'video/quicktime');
    assert.equal(sniffContentType(await sampleFile('audio/mp4')), 'audio/mp4');
    assert.equal(sniffContentType(await sampleFile('video/webm')), 'video/webm');
    assert.equal(sniffContentType(await sampleFile('audio/ogg')), 'audio/ogg');
    assert.equal(sniffContentType(await sampleFile('audio/mpeg')), 'audio/mpeg');
    assert.equal(sniffContentType(Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>')), 'image/svg+xml');
    assert.equal(sniffContentType(Buffer.from('<html><body>hi</body></html>')), null);
    assert.equal(sniffContentType(Buffer.from('MZ\x90\x00\x03\x00\x00\x00')), null);
    assert.equal(sniffContentType(Buffer.from('#!/bin/sh\necho hi')), null);
    // The label never overrides the bytes.
    assert.equal(contentTypeFor('AVATAR', await sampleFile('application/pdf'), 'image/png'), null);
    assert.equal(contentTypeFor('CHAT_MEDIA', await sampleFile('video/mp4'), 'audio/mp4'), 'audio/mp4', 'same container, the label is kept');
    assert.equal(contentTypeFor('CHAT_MEDIA', await sampleFile('application/pdf'), 'audio/mp4'), 'application/pdf', 'different container, the bytes win');
  });
});

/** Every picture format the sniffer recognises. */
const PICTURE_FORMATS = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/tiff', 'image/bmp', 'image/x-icon', 'image/svg+xml', 'image/heic'] as const;

/**
 * The picture formats each kind takes, written out by hand rather than read
 * from the rules, so a change to the rules that widens a kind fails here.
 * Only the listing form's media library and the predictions picker take the
 * converted formats (HEIC, TIFF…), because only their uploaders offer them.
 */
const BASIC = ['image/jpeg', 'image/png', 'image/webp'];
const PICTURES_BY_KIND: Record<keyof typeof UPLOAD_RULES, readonly string[]> = {
  TRIP_IMAGE: [...BASIC, 'image/avif'],
  AVATAR: [...BASIC, 'image/avif'],
  PREDICTION_IMAGE: [...BASIC, 'image/avif', 'image/heic'],
  MEDIA_IMAGE: [...BASIC, 'image/avif', 'image/gif', 'image/tiff', 'image/bmp', 'image/x-icon', 'image/svg+xml', 'image/heic'],
  MEDIA_VIDEO: [],
  VERIFICATION_DOCUMENT: BASIC,
  RECEIPT: BASIC,
  CHAT_FILE: BASIC,
  PAYMENT_RECEIPT: BASIC,
  CHAT_MEDIA: BASIC,
  ESPORTS_DOCUMENT: BASIC,
  GAMING_CARD: BASIC,
  GAMING_EVIDENCE: BASIC,
  EXPERIENCE_PHOTO: BASIC,
  RECAP_MEDIA: BASIC,
};

describe('B5 — each kind takes only its own picture formats', () => {
  async function send(kind: string, ticketLabel: string, bytes: Buffer, token: string) {
    const t = await ticketFor(token, kind, ticketLabel, bytes.length);
    return fullUpload(t, localUploadHeaders(token, t), bytes, ticketLabel);
  }

  test('for every kind, a picture is accepted only in that kind’s own formats', async () => {
    const samples = await Promise.all(PICTURE_FORMATS.map(async (type) => [type, await sampleFile(type)] as const));
    for (const kind of Object.keys(UPLOAD_RULES) as (keyof typeof UPLOAD_RULES)[]) {
      for (const [type, bytes] of samples) {
        const expected = PICTURES_BY_KIND[kind].includes(type) ? type : null;
        // Whatever the browser calls it — the kind's own first type, or its true name.
        assert.equal(contentTypeFor(kind, bytes, UPLOAD_RULES[kind].accept[0]!), expected, `${kind} ← ${type}`);
        assert.equal(contentTypeFor(kind, bytes, type), expected, `${kind} ← ${type} (labelled truthfully)`);
      }
    }
  });

  test('HEIF counts as HEIC: a kind listing either takes the other', () => {
    assert.ok(UPLOAD_RULES.MEDIA_IMAGE.convert?.includes('image/heif'));
    const heif = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmif1'), Buffer.from([0, 0, 0, 0]), Buffer.from('mif1heic'), Buffer.alloc(32)]);
    assert.equal(sniffContentType(heif), 'image/heic');
    assert.equal(contentTypeFor('MEDIA_IMAGE', heif, 'image/heif'), 'image/heic');
    assert.equal(contentTypeFor('AVATAR', heif, 'image/heif'), null);
  });

  test('a legitimately issued ticket does not widen its kind: other picture formats are refused', async () => {
    const member = await api.register('b5narrow');
    const admin = await api.login(ACCOUNTS.admin);
    const operator = await api.login(ACCOUNTS.pendingOrganizer);
    const cases: [string, string, string, string][] = [
      // kind, the type the ticket was issued for, the file's real format, who uploads
      ['AVATAR', 'image/png', 'image/tiff', member.token],
      ['AVATAR', 'image/tiff', 'image/tiff', member.token], // the ticket even names TIFF: still refused
      ['AVATAR', 'image/jpeg', 'image/gif', member.token],
      ['AVATAR', 'image/jpeg', 'image/heic', member.token],
      ['AVATAR', 'image/png', 'image/svg+xml', member.token],
      ['TRIP_IMAGE', 'image/jpeg', 'image/gif', member.token],
      ['TRIP_IMAGE', 'image/jpeg', 'image/bmp', member.token],
      ['TRIP_IMAGE', 'image/png', 'image/x-icon', member.token],
      ['TRIP_IMAGE', 'image/png', 'image/svg+xml', member.token],
      ['CHAT_MEDIA', 'image/jpeg', 'image/gif', member.token],
      ['CHAT_MEDIA', 'image/jpeg', 'image/avif', member.token],
      ['CHAT_MEDIA', 'image/png', 'image/tiff', member.token],
      ['PREDICTION_IMAGE', 'image/png', 'image/tiff', admin],
      ['PREDICTION_IMAGE', 'image/png', 'image/svg+xml', admin],
      ['PREDICTION_IMAGE', 'image/png', 'image/gif', admin],
      ['VERIFICATION_DOCUMENT', 'image/png', 'image/avif', operator],
      ['VERIFICATION_DOCUMENT', 'image/png', 'image/tiff', operator],
    ];
    for (const [kind, ticketLabel, real, token] of cases) {
      const r = await send(kind, ticketLabel, await sampleFile(real), token);
      assert.equal(r.status, 422, `${kind} (ticket for ${ticketLabel}) ← ${real}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error.code, 'file_type', `${kind} ← ${real}`);
    }
  });

  test('the formats a kind does take still upload, are converted and confirm', async () => {
    const member = await api.register('b5wide');
    const admin = await api.login(ACCOUNTS.admin);
    const cases: [string, string, string, string][] = [
      // kind, the file's format, the stored format, who uploads
      ...['image/jpeg', 'image/png', 'image/webp', 'image/avif'].flatMap((t) => [['AVATAR', t, 'webp', member.token], ['TRIP_IMAGE', t, 'webp', member.token]] as [string, string, string, string][]),
      ...['image/jpeg', 'image/png', 'image/webp'].map((t) => ['CHAT_MEDIA', t, 'webp', member.token] as [string, string, string, string]),
      ...['image/jpeg', 'image/png', 'image/webp', 'image/avif'].map((t) => ['PREDICTION_IMAGE', t, 'webp', admin] as [string, string, string, string]),
      // The listing form's every-format promise: HEIC aside (below), each one becomes WebP (a GIF, animated WebP).
      ...['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/tiff', 'image/bmp', 'image/x-icon', 'image/svg+xml'].map((t) => ['MEDIA_IMAGE', t, 'webp', admin] as [string, string, string, string]),
    ];
    for (const [kind, type, format, token] of cases) {
      const r = await send(kind, type, await sampleFile(type, `${kind}-${type}`), token);
      assert.equal(r.status, 201, `${kind} ← ${type}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.format, format, `${kind} ← ${type}`);
      const confirmed = await api.request('POST', '/uploads/confirm', {
        token,
        body: { kind, assetId: r.body.public_id, version: String(r.body.version), signature: r.body.signature, format: r.body.format, bytes: r.body.bytes },
      });
      assert.equal(confirmed.status, 200, `${kind} ← ${type} confirm: ${JSON.stringify(confirmed.body)}`);
    }
  });

  test('HEIC passes the format check where it is taken, and is refused by format elsewhere', async () => {
    // The sample is only the start of an iPhone photo (this image library cannot write HEIC):
    // where HEIC is taken it gets past the format check and then fails to decode
    // (file_unreadable); where it is not taken it never gets that far (file_type).
    const admin = await api.login(ACCOUNTS.admin);
    const member = await api.register('b5heic');
    const heic = await sampleFile('image/heic');
    for (const kind of ['MEDIA_IMAGE', 'PREDICTION_IMAGE']) {
      const r = await send(kind, 'image/heic', heic, admin);
      assert.equal(r.status, 422, `${kind}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error.code, 'file_unreadable', `${kind} takes HEIC, so the format check let it through`);
    }
    const refused = await send('AVATAR', 'image/heic', heic, member.token);
    assert.equal(refused.status, 422);
    assert.equal(refused.body.error.code, 'file_type', 'an avatar does not take HEIC');
  });
});
