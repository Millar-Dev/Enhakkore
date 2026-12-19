import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import sharp from 'sharp';
import { env } from '../src/env';
import type { SafeFetchInit } from '../src/lib/urlGuard';
import { checkPhotos, readVerdict, setClaudeCall, setImageCheckTimeout, setImageClassifier, setPhotoFetch, uploadedFile } from '../src/services/safety';

/**
 * The chat and recap photo check must never call a photo "clean" unless the
 * whole picture was read and the classifier answered NO for it. Anything it
 * could not look at in full is "unchecked", and callers refuse to deliver it
 * (see photo-check-callers.test.ts for the routes).
 *
 * Own uploads are written to public storage and addressed on a host that
 * never resolves (`.invalid`), so they can only have been read from storage.
 * Remote photos (Cloudinary) go through a stand-in for the network fetch.
 */
const OWN = 'photos.invalid';
const folder = `photo-check-fail-closed-${crypto.randomUUID()}`;
const dir = path.join(env.storage.localDir, 'public', folder);
const savedKey = process.env.ANTHROPIC_API_KEY;
const savedModel = process.env.SAFETY_MODEL;

function stored(name: string, bytes: Buffer): string {
  fs.writeFileSync(path.join(dir, name), bytes);
  return `http://${OWN}/uploads/${folder}/${name}`;
}

/** A photo with real detail (noise), so a cut-off copy is clearly missing data. */
async function photo(format: 'jpeg' | 'png', colour = '#3a7'): Promise<Buffer> {
  const noise = crypto.randomBytes(256 * 256 * 3);
  const base = sharp(noise, { raw: { width: 256, height: 256, channels: 3 } }).composite([{ input: { create: { width: 64, height: 64, channels: 3, background: colour } } }]);
  return format === 'jpeg' ? base.jpeg({ quality: 90 }).toBuffer() : base.png().toBuffer();
}
const plain = (colour: string) => sharp({ create: { width: 48, height: 48, channels: 3, background: colour } }).png().toBuffer();

/** Records what the classifier was shown; flags pictures that are mostly red. */
let shown = 0;
async function flagsRed(image: { data: string }): Promise<boolean> {
  shown += 1;
  const { channels } = await sharp(Buffer.from(image.data, 'base64')).stats();
  return channels[0]!.mean > 200 && channels[1]!.mean < 60;
}

type Stub = { status?: number; type?: string; body?: Buffer; reject?: Error };
let requests: { url: string; init: SafeFetchInit }[] = [];
function remote(stub: Stub) {
  setPhotoFetch(async (url, init) => {
    requests.push({ url: url.href, init });
    if (stub.reject) throw stub.reject;
    const headers = new Headers();
    if (stub.type) headers.set('content-type', stub.type);
    return new Response(stub.body ?? null, { status: stub.status ?? 200, headers });
  });
}
const CLOUD = 'https://res.cloudinary.com/demo/image/upload/sample.jpg';

before(() => {
  delete process.env.ANTHROPIC_API_KEY;
  fs.mkdirSync(dir, { recursive: true });
});
after(() => {
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
  setImageClassifier(null);
  setPhotoFetch(null);
  setImageCheckTimeout(null);
  setClaudeCall(null);
  if (savedModel === undefined) delete process.env.SAFETY_MODEL;
  else process.env.SAFETY_MODEL = savedModel;
  fs.rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  shown = 0;
  requests = [];
  setImageClassifier(flagsRed);
  setPhotoFetch(async () => {
    throw new Error('no network in this test');
  });
});
afterEach(() => setImageCheckTimeout(null));

async function verdictOf(urls: string[]) {
  return (await checkPhotos(urls, OWN)).verdict;
}
/** Why the set was unchecked, so each test pins the guard it is about. */
async function reasonOf(urls: string[]) {
  const result = await checkPhotos(urls, OWN);
  return result.verdict === 'unchecked' ? result.reason : result.verdict;
}

/** See the AVIF test: a real two-colour animation whose main brand says "still picture". */
const DISGUISED_ANIMATED_AVIF =
  'AAAALGZ0eXBtaWYxAAAAAGF2aXNhdmlmbXNmMWlzbzhtaWYxbWlhZk1BMUIAAAD5bWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAA/gAAAAhAAAAKGlpbmYAAAAAAAEAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAAGppcHJwAAAAS2lwY28AAAAUaXNwZQAAAAAAAAAgAAAAIAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EADAAAAAATY29scm5jbHgAAgACAAIAAAAAF2lwbWEAAAAAAAAAAQABBAECgwQAAALLbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAAlgAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAld0cmFrAAAAaHRraGQBAAADAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAf/////////8AAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAACAAAAAgAAAAAAAkZWR0cwAAABxlbHN0AAAAAQAAAAEAAAJYAAAAAAABAAAAAAHDbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAGABVxAAAAAAAL2hkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAABQaWN0dXJlSGFuZGxlcgAAAAFsbWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABLHN0YmwAAACcc3RzZAAAAAAAAAABAAAAjGF2MDEAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAIAAgAEgAAABIAAAAAAAAAAEYTGF2YzYwLjMxLjEwMiBsaWJhb20tYXYxAAAAAAAAAAAY//8AAAAMYXYxQ4EADAAAAAAKZmllbAEAAAAAEHBhc3AAAAABAAAAAQAAABBjY3N0AAAAAHwAAAAAAAAYc3R0cwAAAAAAAAABAAAABgAABAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAABgAAAAEAAAAsc3RzegAAAAAAAAAAAAAABgAAACEAAAAUAAAAFAAAABQAAAAZAAAAFAAAABRzdGNvAAAAAAAAAAEAAAP4AAAAkm1kYXQKCgAAAAIn/n/8wCAyExAAuQAAAkAAAAEtlxKJcFuXAuQyEjADwIAAAEa/gAACQAAAgACMcDISMAQBBAAABr+AAAJAAACAAIlAMhIwBgIIgAAGv4AAAkAAAIAAhoAyFzAJxA0QAAbAAAACgAAAgACIv0YIalSAMhIwCggNGAAGwAAAAoAAAIAAjYA=';

/** An animated PNG: the default picture is green, the frame browsers actually show is red. */
async function hiddenFrameApng(): Promise<Buffer> {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([head, body, crc]);
  };
  const parts = (png: Buffer) => {
    const out: { type: string; data: Buffer }[] = [];
    for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) out.push({ type: png.toString('latin1', at + 4, at + 8), data: png.subarray(at + 8, at + 8 + png.readUInt32BE(at)) });
    return out;
  };
  const green = parts(await plain('#2a6'));
  const red = parts(await plain('#f00'));
  const idat = (p: typeof green) => Buffer.concat(p.filter((c) => c.type === 'IDAT').map((c) => c.data));
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(1, 0);
  const fctl = Buffer.alloc(26);
  fctl.writeUInt32BE(48, 4);
  fctl.writeUInt32BE(48, 8);
  fctl.writeUInt16BE(1, 20);
  fctl.writeUInt16BE(1, 22);
  const seq = Buffer.alloc(4);
  seq.writeUInt32BE(1);
  return Buffer.concat([
    (await plain('#2a6')).subarray(0, 8),
    chunk('IHDR', green.find((c) => c.type === 'IHDR')!.data),
    chunk('acTL', actl),
    chunk('IDAT', idat(green)),
    chunk('fcTL', fctl),
    chunk('fdAT', Buffer.concat([seq, idat(red)])),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('own uploads that cannot be read whole are "unchecked", never "clean"', () => {
  test('a complete photo is checked and clean (control)', async () => {
    assert.equal(await verdictOf([stored('ok.jpg', await photo('jpeg'))]), 'clean');
    assert.equal(await verdictOf([stored('ok.png', await photo('png'))]), 'clean');
    assert.equal(shown, 2);
  });

  test('a missing file', async () => {
    assert.equal(await verdictOf([`http://${OWN}/uploads/${folder}/never-uploaded.jpg`]), 'unchecked');
    assert.equal(shown, 0);
  });

  test('an empty file', async () => {
    assert.equal(await verdictOf([stored('empty.jpg', Buffer.alloc(0))]), 'unchecked');
    assert.equal(shown, 0);
  });

  test('a JPEG cut off part-way (was decoded and called clean before)', async () => {
    const full = await photo('jpeg');
    for (const keep of [0.3, 0.6, 0.95]) {
      const url = stored(`cut-${keep}.jpg`, full.subarray(0, Math.floor(full.length * keep)));
      assert.equal(await verdictOf([url]), 'unchecked', `${keep * 100}% of the file`);
    }
    assert.equal(shown, 0, 'a part of a picture is never sent to the classifier as the whole');
  });

  test('a PNG cut off part-way', async () => {
    const full = await photo('png');
    assert.equal(await verdictOf([stored('cut.png', full.subarray(0, Math.floor(full.length * 0.6)))]), 'unchecked');
    assert.equal(shown, 0);
  });

  test('bytes that are not a picture at all, saved as a photo', async () => {
    assert.equal(await verdictOf([stored('noise.jpg', crypto.randomBytes(4096))]), 'unchecked');
  });

  test('a header that claims an enormous picture', async () => {
    // A real 1×1 PNG whose header is rewritten to 60000×60000 (CRC fixed so it parses).
    const png = Buffer.from(await plain('#fff'));
    png.writeUInt32BE(60000, 16);
    png.writeUInt32BE(60000, 20);
    png.writeUInt32BE(zlib.crc32(png.subarray(12, 29)) >>> 0, 29);
    assert.equal(await verdictOf([stored('huge.png', png)]), 'unchecked');
    assert.equal(shown, 0);
  });

  test('a file over the size limit', async () => {
    // A real photo with padding after its end: readable, but more than the check will read.
    const padded = Buffer.concat([await photo('jpeg'), Buffer.alloc(26 * 1024 * 1024)]);
    assert.equal(await verdictOf([stored('big.jpg', padded)]), 'unchecked');
    assert.equal(shown, 0);
  });

  test('an animated picture (only its first frame could be looked at)', async () => {
    const gif = await sharp([await plain('#3a7'), await plain('#f00')], { join: { animated: true } }).gif().toBuffer();
    assert.equal(await verdictOf([stored('moving.gif', gif)]), 'unchecked');
    const webp = await sharp([await plain('#3a7'), await plain('#f00')], { join: { animated: true } }).webp().toBuffer();
    assert.equal(await verdictOf([stored('moving.webp', webp)]), 'unchecked');
    assert.equal(shown, 0);
  });

  test('an SVG drawing', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#3a7"/></svg>');
    assert.equal(await verdictOf([stored('drawing.svg', svg)]), 'unchecked');
  });

  test('an animated PNG (the image library sees only its default picture, browsers play its frames)', async () => {
    const apng = await hiddenFrameApng();
    assert.equal((await sharp(apng).metadata()).pages ?? 1, 1, 'the library itself reports one page');
    assert.equal(await reasonOf([stored('hidden.png', apng)]), 'animated');
    remote({ type: 'image/png', body: apng });
    assert.equal(await reasonOf([CLOUD]), 'animated');
    assert.equal(shown, 0);
  });

  test('an AVIF that carries an animation, whatever its main brand says', async () => {
    const still = await sharp(await plain('#2a6')).avif().toBuffer();
    assert.equal(await verdictOf([stored('still.avif', still)]), 'clean', 'a still AVIF is checked as normal (control)');
    // A real animated AVIF (green frames, then red; made with ffmpeg/libaom) whose
    // main brand was changed from "avis" to the still-picture brand "mif1": the
    // library reads only its green cover picture, while browsers play the frames.
    const disguised = Buffer.from(DISGUISED_ANIMATED_AVIF, 'base64');
    assert.equal((await sharp(disguised).metadata()).pages ?? 1, 1, 'the library itself reports one page');
    assert.equal(await reasonOf([stored('disguised.avif', disguised)]), 'animated');
    // A file that lists an image-sequence brand counts as animated, even where the library reads it as one still.
    const ftypSize = still.readUInt32BE(0);
    const listed = Buffer.concat([still.subarray(0, ftypSize), Buffer.from('avis', 'latin1'), still.subarray(ftypSize)]);
    listed.writeUInt32BE(ftypSize + 4, 0);
    assert.equal((await sharp(listed).metadata()).pages ?? 1, 1);
    assert.equal(await reasonOf([stored('listed.avif', listed)]), 'animated');
    // A movie box (the animation track) next to the still picture.
    const moov = Buffer.alloc(16);
    moov.writeUInt32BE(16, 0);
    moov.write('moov', 4, 'latin1');
    moov.writeUInt32BE(8, 8);
    moov.write('free', 12, 'latin1');
    const withTrack = Buffer.concat([still, moov]);
    assert.equal((await sharp(withTrack).metadata()).pages ?? 1, 1);
    assert.equal(await reasonOf([stored('track.avif', withTrack)]), 'animated');
    assert.equal(shown, 1, 'only the still control reached the classifier');
  });

  test('a see-through picture is checked on a light and on a dark background', async () => {
    // Black pixels, opaque on the left, clear on the right: on a white chat
    // bubble that is a black-and-white picture; flattened on black it vanishes.
    const raw = Buffer.alloc(64 * 64 * 4);
    for (let y = 0; y < 64; y += 1) for (let x = 0; x < 32; x += 1) raw[(y * 64 + x) * 4 + 3] = 255;
    const hidden = await sharp(raw, { raw: { width: 64, height: 64, channels: 4 } }).png().toBuffer();
    let views = 0;
    // Stands in for a classifier that flags any visible shape.
    setImageClassifier(async (image) => {
      views += 1;
      const { channels } = await sharp(Buffer.from(image.data, 'base64')).stats();
      return channels[0]!.stdev > 40;
    });
    assert.equal(await verdictOf([stored('see-through.png', hidden)]), 'sexual');
    // An ordinary see-through picture with nothing in it is still clean, after both looks.
    views = 0;
    const empty = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    assert.equal(await verdictOf([stored('clear.png', empty)]), 'clean');
    assert.equal(views, 2);
  });

  test('a see-through picture counts as unchecked if either look gets no answer', async () => {
    let call = 0;
    setImageClassifier(async () => (call++ === 0 ? false : null));
    const empty = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    assert.equal(await reasonOf([stored('clear2.png', empty)]), 'no answer from the classifier');
  });

  test('a still GIF is checked as normal (control)', async () => {
    assert.equal(await verdictOf([stored('still.gif', await sharp(await plain('#3a7')).gif().toBuffer())]), 'clean');
    assert.equal(shown, 1);
  });

  test('one unreadable photo among good ones makes the whole set unchecked', async () => {
    const good = stored('good.jpg', await photo('jpeg'));
    assert.equal(await verdictOf([good, stored('bad.jpg', Buffer.alloc(0)), good]), 'unchecked');
  });

  test('a sexual photo after an unreadable one is still caught (so the strike still happens)', async () => {
    assert.equal(await verdictOf([stored('bad2.jpg', Buffer.alloc(0)), stored('red.png', await plain('#f00'))]), 'sexual');
  });
});

describe('a photo’s place holds a still picture: names and labels change nothing', () => {
  test('a video, voice note or document in a photo’s place is not passed as clean', async () => {
    // The apps show whatever is in a photo message as a picture, whatever its name.
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), crypto.randomBytes(2048)]);
    assert.equal(await reasonOf([stored('clip.mp4', mp4)]), 'not a picture the check can read');
    assert.equal(await verdictOf([stored('voice.m4a', crypto.randomBytes(2048))]), 'unchecked');
    assert.equal(await verdictOf([stored('doc.pdf', Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\n%%EOF'))]), 'unchecked');
    assert.equal(shown, 0);
  });

  test('a photo saved under a video or document name is still checked', async () => {
    assert.equal(await verdictOf([stored('red-photo.mp4', await plain('#f00'))]), 'sexual');
    assert.equal(await verdictOf([stored('red-photo.pdf', await plain('#f00'))]), 'sexual');
  });

  test('"#.mp4" or "?x=.pdf" after a photo address does not skip the check', async () => {
    const red = stored('red-trick.png', await plain('#f00'));
    assert.equal(await verdictOf([`${red}#.mp4`]), 'sexual');
    assert.equal(await verdictOf([`${red}?x=.pdf`]), 'sexual');
  });

  test('an address that is not a URL at all', async () => {
    assert.equal(await reasonOf(['not a url']), 'not a valid address');
  });
});

describe('remote photos (Cloudinary)', () => {
  test('a complete photo is clean (control), and the download is capped and refused when too big', async () => {
    remote({ type: 'image/jpeg', body: await photo('jpeg') });
    assert.equal(await verdictOf([CLOUD]), 'clean');
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.init.maxBytes, 26 * 1024 * 1024);
    assert.equal(requests[0]!.init.onTooBig, 'error', 'too big is an error, never a cut-off body');
  });

  test('a failed download', async () => {
    remote({ status: 404, type: 'text/html', body: Buffer.from('<h1>Not found</h1>') });
    assert.equal(await verdictOf([CLOUD]), 'unchecked');
  });

  test('a download that stops part-way or is too big (the fetch rejects)', async () => {
    remote({ reject: Object.assign(new Error('Response body larger than 27262976 bytes'), { name: 'AbortError' }) });
    assert.equal(await verdictOf([CLOUD]), 'unchecked');
    remote({ reject: new Error('terminated') });
    assert.equal(await verdictOf([CLOUD]), 'unchecked');
  });

  test('an empty body, whatever it is labelled', async () => {
    for (const type of ['image/jpeg', 'text/plain', 'application/pdf']) {
      remote({ type, body: Buffer.alloc(0) });
      assert.equal(await reasonOf([CLOUD]), 'empty file', `content-type "${type}"`);
    }
  });

  test('a body cut off part-way', async () => {
    const full = await photo('jpeg');
    remote({ type: 'image/jpeg', body: full.subarray(0, full.length >> 1) });
    assert.equal(await verdictOf([CLOUD]), 'unchecked');
  });

  test('a photo labelled as something else is still checked', async () => {
    for (const type of ['text/plain', 'application/pdf', 'IMAGE/PNG', '']) {
      shown = 0;
      remote({ type, body: await plain('#f00') });
      assert.equal(await verdictOf([CLOUD]), 'sexual', `content-type "${type}"`);
      assert.equal(shown, 1);
    }
  });

  test('a document, even labelled as one, is not passed as clean in a photo’s place', async () => {
    remote({ type: 'application/pdf', body: Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\n%%EOF') });
    assert.equal(await verdictOf([CLOUD]), 'unchecked');
    assert.equal(shown, 0);
  });

  test('unreadable bytes, whatever they are labelled', async () => {
    for (const type of ['image/jpeg', 'IMAGE/JPEG', 'application/octet-stream', 'application/x-foo', 'text/plain', '']) {
      remote({ type, body: crypto.randomBytes(2048) });
      assert.equal(await verdictOf([CLOUD]), 'unchecked', `content-type "${type}"`);
    }
  });
});

describe('the classifier must answer for every photo', () => {
  let good = '';
  before(async () => {
    good = stored('classifier-ok.jpg', await photo('jpeg'));
  });

  test('no answer', async () => {
    setImageClassifier(async () => null);
    assert.equal(await reasonOf([good]), 'no answer from the classifier');
  });

  test('an error', async () => {
    setImageClassifier(async () => {
      throw new Error('overloaded');
    });
    assert.equal(await reasonOf([good]), 'no answer from the classifier');
  });

  test('too slow', async () => {
    setImageCheckTimeout(50);
    setImageClassifier(() => new Promise(() => {}));
    const started = Date.now();
    assert.equal(await verdictOf([good]), 'unchecked');
    assert.ok(Date.now() - started < 2000);
  });

  test('only a plain YES or NO counts', () => {
    assert.equal(readVerdict('YES'), true);
    assert.equal(readVerdict(' yes.\n'), true);
    assert.equal(readVerdict('NO'), false);
    assert.equal(readVerdict('No.'), false);
    assert.equal(readVerdict('NOT SURE'), null, 'was read as NO (clean) before');
    assert.equal(readVerdict('NOPE'), null);
    assert.equal(readVerdict('YESTERDAY'), null);
    assert.equal(readVerdict(''), null);
  });
});

describe('the Claude classifier', () => {
  type Body = Parameters<Parameters<typeof setClaudeCall>[0] & object>[0];
  let sent: Body[] = [];
  let good = '';
  before(async () => {
    good = stored('claude-ok.jpg', await photo('jpeg'));
  });
  beforeEach(() => {
    sent = [];
    setImageClassifier(null);
    process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
    delete process.env.SAFETY_MODEL;
  });
  afterEach(() => {
    setClaudeCall(null);
    delete process.env.ANTHROPIC_API_KEY;
  });
  const replying = (content: unknown[], stop_reason = 'end_turn') =>
    setClaudeCall(async (body) => {
      sent.push(body);
      return { content, stop_reason } as never;
    });

  test('asks with thinking off, so the few answer tokens are not used up by thinking', async () => {
    replying([{ type: 'text', text: 'NO' }]);
    assert.equal(await verdictOf([good]), 'clean');
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.model, 'claude-haiku-5-5');
    assert.deepEqual(sent[0]!.thinking, { type: 'disabled' });
    const image = (sent[0]!.messages[0]!.content as { type: string; source?: { media_type: string } }[])[0]!;
    assert.equal(image.type, 'image');
    assert.equal(image.source?.media_type, 'image/jpeg');
  });

  test('a SAFETY_MODEL other than Haiku keeps thinking and gets room for it', async () => {
    // Some models refuse "thinking off" outright; sending it would turn every photo away.
    process.env.SAFETY_MODEL = 'claude-opus-5-5';
    replying([{ type: 'text', text: 'NO' }]);
    assert.equal(await verdictOf([good]), 'clean');
    assert.equal(sent[0]!.model, 'claude-opus-5-5');
    assert.equal(sent[0]!.thinking, undefined);
    assert.ok(sent[0]!.max_tokens >= 1024);
  });

  test('YES is sexual', async () => {
    replying([{ type: 'text', text: 'YES' }]);
    assert.equal(await verdictOf([good]), 'sexual');
  });

  test('"NOT SURE" is no answer (it was read as NO, clean, before)', async () => {
    replying([{ type: 'text', text: 'NOT SURE' }]);
    assert.equal(await reasonOf([good]), 'no answer from the classifier');
  });

  test('a reply cut off before any text, or refused, is no answer', async () => {
    replying([{ type: 'thinking', thinking: '', signature: 'x' }], 'max_tokens');
    assert.equal(await verdictOf([good]), 'unchecked');
    replying([], 'refusal');
    assert.equal(await verdictOf([good]), 'unchecked');
  });

  test('an API error is no answer', async () => {
    setClaudeCall(async () => {
      throw new Error('529 overloaded');
    });
    assert.equal(await verdictOf([good]), 'unchecked');
  });
});

describe('only this API’s own uploads are read from storage', () => {
  test('another Render service is not "this site"', () => {
    assert.equal(uploadedFile('https://someone-else.onrender.com/uploads/a.webp', 'api.local:4000'), false);
    assert.equal(uploadedFile(`${env.apiUrl}/uploads/a.webp`, 'api.local:4000'), true, "this API's own address");
  });

  test('a look-alike address is checked as what it serves, never as our stored copy', async () => {
    // Our stored copy is clean; the other host would serve something else. The
    // check must look at what that address serves, not at our file of the same name.
    const name = 'lookalike.jpg';
    stored(name, await photo('jpeg'));
    remote({ type: 'image/png', body: await plain('#f00') });
    assert.equal((await checkPhotos([`https://someone-else.onrender.com/uploads/${folder}/${name}`], 'api.local:4000')).verdict, 'sexual');
    assert.equal(requests.length, 1);
  });
});

describe('every photo is checked', () => {
  test('a recap\'s 7th photo is checked (only the first 6 were before)', async () => {
    const ok = stored('many-ok.jpg', await photo('jpeg'));
    const red = stored('many-red.png', await plain('#f00'));
    assert.equal(await verdictOf([ok, ok, ok, ok, ok, ok, red]), 'sexual');
    assert.equal(shown, 7);
  });

  test('a full recap of 10 clean photos is clean (control for the limit)', async () => {
    const ok = stored('ten.jpg', await photo('jpeg'));
    assert.equal(await verdictOf(Array.from({ length: 10 }, () => ok)), 'clean');
    assert.equal(shown, 10);
  });

  test('more photos than any message or recap allows are not checked as clean', async () => {
    const ok = stored('eleven.jpg', await photo('jpeg'));
    assert.equal(await verdictOf(Array.from({ length: 11 }, () => ok)), 'unchecked');
    assert.equal(shown, 0);
  });
});

describe('photo checking switched off', () => {
  test('no classifier and no key: "unchecked", never "clean", and nothing is read', async () => {
    setImageClassifier(null);
    remote({ type: 'image/jpeg', body: await photo('jpeg') });
    const good = stored('off-good.jpg', await photo('jpeg'));
    assert.equal(await verdictOf([good]), 'unchecked', 'even a perfect photo');
    assert.equal(await reasonOf([good]), 'photo checking is not set up');
    assert.equal(await verdictOf([CLOUD, `http://${OWN}/uploads/${folder}/never-uploaded.jpg`]), 'unchecked');
    assert.equal(requests.length, 0);
  });

  test('no photos at all is "clean" whether or not checking is set up (there is nothing to check)', async () => {
    setImageClassifier(null);
    assert.equal(await verdictOf([]), 'clean');
    setImageClassifier(flagsRed);
    assert.equal(await verdictOf([]), 'clean');
  });
});
