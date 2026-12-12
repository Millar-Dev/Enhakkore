import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import sharp from 'sharp';
import { env } from '../src/env';
import { ByteCache, sizedWidth } from '../src/services/storage/sized';
import { startApi, type Api } from './helpers';

/** Smaller copies of public photos for cards (`/uploads/…?w=`). */
describe('sized images', () => {
  test('only offered widths, only for photos', () => {
    assert.equal(sizedWidth('640', 'a/b.webp'), 640);
    assert.equal(sizedWidth('500', 'a/b.jpg'), 640);
    assert.equal(sizedWidth('100', 'a/b.png'), 160);
    assert.equal(sizedWidth('99999', 'a/b.webp'), 1280);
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
    after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));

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
  });
});
