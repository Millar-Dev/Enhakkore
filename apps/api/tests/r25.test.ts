import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { TOP_CLUBS } from '@enhakkore/shared';
import sharp from 'sharp';
import { readLink, setHostCheck, setLinkFetch } from '../src/services/linkReader';
import { processImage } from '../src/services/storage/db';
import { ensureTopClubs, fillTopClubLogos, setClubsFetch } from '../src/services/worldClubs';
import { prisma, startApi, type Api } from './helpers';

/** R25: one worldwide community per big club; badges fetched and stored. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
let api: Api;

before(async () => {
  api = await startApi();
  setClubsFetch(async (url) => {
    if (url.includes('searchteams.php')) {
      const name = decodeURIComponent(url.split('t=')[1] ?? '');
      return new Response(JSON.stringify({ teams: [{ idTeam: `t-${name}`, strTeam: name, strSport: 'Soccer', strBadge: `https://img.test/${encodeURIComponent(name)}.png`, intFormedYear: '1902', strStadium: 'Home Ground' }] }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (url.startsWith('https://img.test/')) return new Response(PNG, { headers: { 'Content-Type': 'image/png' } });
    return new Response('{}', { status: 404 });
  });
});
after(async () => { setClubsFetch(null); await api.close(); });

describe('R25 big clubs', () => {
  test('every big club gets exactly one worldwide community, and running again adds none', async () => {
    await ensureTopClubs();
    const again = await ensureTopClubs();
    assert.equal(again.communities, 0);
    const clubs = await prisma.club.findMany({ where: { topRank: { not: null } }, select: { id: true, name: true, topRank: true } });
    assert.equal(clubs.length, TOP_CLUBS.length);
    for (const c of clubs.filter((x) => ['Real Madrid', 'Simba SC', 'Los Angeles Lakers'].includes(x.name))) {
      const comms = await prisma.community.findMany({ where: { clubId: c.id } });
      assert.equal(comms.filter((x) => x.scope === 'GLOBAL').length, 1, c.name);
      assert.equal(comms.filter((x) => x.scope !== 'GLOBAL').length, 0, `${c.name} has no country communities`);
    }
  });

  test('big clubs come first in club lists, and club=all lists their worldwide communities', async () => {
    const list = await api.request('GET', '/public/xp/clubs');
    assert.equal(list.status, 200);
    assert.equal(list.body.items[0].name, TOP_CLUBS[0].name);
    const all = await api.request('GET', '/public/xp/communities?club=all&pageSize=24');
    assert.equal(all.status, 200);
    assert.ok(all.body.items.length > 0);
    assert.equal(all.body.items[0].name, `${TOP_CLUBS[0].name} Fans Worldwide`);
    assert.ok(all.body.items.every((c: { name: string }) => c.name.endsWith('Fans Worldwide')));
  });

  test('badges are fetched, stored with us and used as community covers', async () => {
    const filled = await fillTopClubLogos(3);
    assert.ok(filled >= 1);
    const first = await prisma.club.findFirst({ where: { topRank: 1 }, include: { communities: true } });
    assert.match(first!.logoUrl ?? '', /\/uploads\/enhakkore\/club-logos\//);
    assert.equal(first!.communities[0].coverImage, first!.logoUrl);
  });
});

function bmp(w: number, h: number) {
  const row = Math.ceil((w * 3) / 4) * 4;
  const b = Buffer.alloc(54 + row * h);
  b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = 54 + y * row + x * 3; b[o] = 0; b[o + 1] = 0; b[o + 2] = 255; }
  return b;
}

describe('R25 every picture format', () => {
  test('JPG, PNG, TIFF, AVIF, GIF, SVG, BMP and ICO all become WebP', async () => {
    const base = sharp({ create: { width: 40, height: 30, channels: 3, background: '#ff0000' } });
    const png = await base.clone().png().toBuffer();
    const icoHead = Buffer.alloc(22);
    icoHead.writeUInt16LE(1, 2); icoHead.writeUInt16LE(1, 4); icoHead[6] = 40; icoHead[7] = 30; icoHead.writeUInt32LE(png.length, 14); icoHead.writeUInt32LE(22, 18);
    const files: [string, Buffer][] = [
      ['image/jpeg', await base.clone().jpeg().toBuffer()], ['image/png', png], ['image/tiff', await base.clone().tiff().toBuffer()], ['image/avif', await base.clone().avif().toBuffer()],
      ['image/gif', await base.clone().gif().toBuffer()], ['image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="red"/><script>alert(1)</script></svg>')],
      ['image/bmp', bmp(40, 30)], ['image/x-icon', Buffer.concat([icoHead, png])], ['application/octet-stream', bmp(8, 8)],
    ];
    for (const [type, bytes] of files) {
      const out = await processImage(bytes, type);
      assert.equal(out.contentType, 'image/webp', type);
      const { data, info } = await sharp(out.bytes).raw().toBuffer({ resolveWithObject: true });
      assert.ok(info.width > 0);
      assert.ok(data[0]! > 200 && data[1]! < 60, `${type} keeps its colours`);
    }
  });
});

describe('R25 location from a phone’s Google Maps link', () => {
  test('a maps.app.goo.gl short link is followed to the pin and name', async () => {
    setHostCheck(async () => undefined);
    setLinkFetch((async (input: string | URL) => {
      const u = String(input);
      if (u.includes('maps.app.goo.gl')) return new Response(null, { status: 302, headers: { location: 'https://www.google.com/maps/place/Kilimanjaro+View+Lodge/@-3.3869,36.683,17z/data=!3d-3.38691!4d36.68302' } });
      return new Response('no', { status: 404 });
    }) as typeof fetch);
    try {
      const r = await readLink('https://maps.app.goo.gl/AbCdEf123');
      assert.equal(r.kind, 'GOOGLE_MAPS');
      assert.equal(r.name, 'Kilimanjaro View Lodge');
      assert.equal(r.latitude, -3.38691);
      assert.equal(r.longitude, 36.68302);
    } finally { setLinkFetch(null); setHostCheck(null); }
  });

  test('Booking.com and Airbnb pages are never read', async () => {
    await assert.rejects(readLink('https://www.booking.com/hotel/tz/example.html'), /not read/);
    await assert.rejects(readLink('https://www.airbnb.com/rooms/123'), /not read/);
  });
});
