import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import sharp from 'sharp';
import { env } from '../src/env';
import { deleteStoredFiles, putStoredFile } from '../src/services/storage/db';
import { ByteCache, resizeTo, sizedWidth } from '../src/services/storage/sized';
import { prisma, startApi, type Api } from './helpers';

/** Smaller copies of public photos for cards (`/uploads/…?w=`). */
describe('sized images', () => {
  test('only offered widths, only for photos', () => {
    assert.equal(sizedWidth('640', 'a/b.webp'), 640);
    assert.equal(sizedWidth('500', 'a/b.jpg'), 640);
    assert.equal(sizedWidth('100', 'a/b.png'), 160);
    assert.equal(sizedWidth('99999', 'a/b.webp'), 1920);
    assert.equal(sizedWidth('1500', 'a/b.webp'), 1920);
    assert.equal(sizedWidth('0', 'a/b.webp'), null);
    assert.equal(sizedWidth('abc', 'a/b.webp'), null);
    assert.equal(sizedWidth(undefined, 'a/b.webp'), null);
    assert.equal(sizedWidth('640', 'a/b.pdf'), null);
  });

  test('memory cache stays within its budget and keeps recent files', () => {
    const cache = new ByteCache(30, 20);
    const file = (n: number) => ({ bytes: Buffer.alloc(n), contentType: 'image/webp' });
    cache.set('a', file(10));
    cache.set('b', file(10));
    cache.get('a'); // a is now the most recent
    cache.set('c', file(15));
    assert.ok(cache.size <= 30);
    assert.ok(cache.get('a'));
    assert.equal(cache.get('b'), undefined);
    cache.set('big', file(25)); // larger than one entry may be: not kept
    assert.equal(cache.get('big'), undefined);
    cache.set('x/p.webp', file(5));
    cache.set('x/p.webp@320', file(5));
    cache.forget('x/p.webp');
    assert.equal(cache.get('x/p.webp'), undefined);
    assert.equal(cache.get('x/p.webp@320'), undefined);
    assert.ok(cache.get('a'));
  });

  test('a burst of resizes never queues without limit', async () => {
    const photo = await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#a33' } }).webp().toBuffer();
    const results = await Promise.all(Array.from({ length: 12 }, () => resizeTo(photo, 320)));
    const done = results.filter(Boolean).length;
    assert.ok(done >= 1 && done <= 7, `resized ${done}`); // one at a time, at most six waiting
    assert.ok(results.some((r) => r === null));
    assert.ok(await resizeTo(photo, 320)); // free again afterwards
  });

  describe('served by the API', () => {
    let api: Api;
    const rel = 'test-sized/photo.webp';
    const file = path.join(env.storage.localDir, 'public', rel);

    before(async () => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const photo = await sharp({ create: { width: 1800, height: 1200, channels: 3, background: '#3a7' } }).webp().toBuffer();
      fs.writeFileSync(file, photo);
      api = await startApi();
    });
    after(async () => {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
      await api.close();
    });

    async function get(url: string) {
      const res = await fetch(`${api.base.replace(/\/api$/, '')}${url}`);
      return { status: res.status, type: res.headers.get('content-type'), cache: res.headers.get('cache-control'), bytes: Buffer.from(await res.arrayBuffer()) };
    }

    test('?w= returns a smaller WebP copy, cached for a year', async () => {
      const full = await get(`/uploads/${rel}`);
      assert.equal(full.status, 200);
      assert.equal((await sharp(full.bytes).metadata()).width, 1800);

      const small = await get(`/uploads/${rel}?w=480`);
      assert.equal(small.status, 200);
      assert.match(small.type ?? '', /image\/webp/);
      assert.match(small.cache ?? '', /immutable/);
      assert.equal((await sharp(small.bytes).metadata()).width, 480);
      assert.ok(small.bytes.length < full.bytes.length);

      const again = await get(`/uploads/${rel}?w=480`);
      assert.deepEqual(again.bytes, small.bytes);
    });

    test('never enlarges, and missing files are still not found', async () => {
      const tiny = path.join(path.dirname(file), 'tiny.webp');
      fs.writeFileSync(tiny, await sharp({ create: { width: 200, height: 100, channels: 3, background: '#000' } }).webp().toBuffer());
      const res = await get('/uploads/test-sized/tiny.webp?w=1280');
      assert.equal((await sharp(res.bytes).metadata()).width, 200);
      assert.equal((await get('/uploads/test-sized/nope.webp?w=320')).status, 404);
    });

    test('database copies: second view from memory, replaced and deleted files never stale', async () => {
      const key = 'public/test-sized/db-only.webp';
      const red = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#f00' } }).webp().toBuffer();
      const blue = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#00f' } }).webp().toBuffer();
      await putStoredFile(key, red, 'image/webp');
      const first = await get('/uploads/test-sized/db-only.webp');
      const firstSmall = await get('/uploads/test-sized/db-only.webp?w=320');
      assert.equal(first.status, 200);
      assert.deepEqual(first.bytes, red);
      assert.equal((await sharp(firstSmall.bytes).metadata()).width, 320);

      // Remove the row behind the cache's back: both still come from memory, so no database read happened.
      await prisma.storedFile.delete({ where: { key } });
      assert.deepEqual((await get('/uploads/test-sized/db-only.webp')).bytes, red);
      assert.deepEqual((await get('/uploads/test-sized/db-only.webp?w=320')).bytes, firstSmall.bytes);

      // Writing the file again under the same name (as club logos do) replaces what is served.
      await putStoredFile(key, blue, 'image/webp');
      assert.deepEqual((await get('/uploads/test-sized/db-only.webp')).bytes, blue);
      const blueSmall = await get('/uploads/test-sized/db-only.webp?w=320');
      const { dominant } = await sharp(blueSmall.bytes).stats();
      assert.ok(dominant.b > 200 && dominant.r < 50, 'small copy is of the new photo');

      // Deleting it the normal way makes it gone at once, small copies included.
      await deleteStoredFiles(key);
      assert.equal((await get('/uploads/test-sized/db-only.webp')).status, 404);
      assert.equal((await get('/uploads/test-sized/db-only.webp?w=320')).status, 404);
    });
  });
});
