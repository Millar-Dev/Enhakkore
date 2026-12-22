import sharp from 'sharp';

/**
 * Real file bytes for upload tests. The local upload route reads a file's own
 * first bytes to decide what it is, so tests send genuine (tiny) files rather
 * than a string with a picture's label on it.
 *
 * `marker` makes two samples of the same type differ, where a test needs that.
 */
export async function sampleFile(contentType: string, marker = ''): Promise<Buffer> {
  const tail = Buffer.from(marker);
  if (contentType.startsWith('image/')) {
    const seed = [...marker].reduce((sum, ch) => (sum + ch.charCodeAt(0)) % 255, 40);
    const picture = sharp({ create: { width: 8, height: 8, channels: 3, background: { r: seed, g: 120, b: 60 } } });
    if (contentType === 'image/jpeg') return picture.jpeg().toBuffer();
    if (contentType === 'image/webp') return picture.webp().toBuffer();
    if (contentType === 'image/gif') return picture.gif().toBuffer();
    if (contentType === 'image/tiff') return picture.tiff().toBuffer();
    if (contentType === 'image/avif') return picture.avif().toBuffer();
    if (contentType === 'image/bmp') return bmp(8, 8, seed);
    if (contentType === 'image/x-icon') {
      // An icon file holding one PNG picture.
      const png = await picture.png().toBuffer();
      const head = Buffer.alloc(22);
      head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head[6] = 8; head[7] = 8; head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
      return Buffer.concat([head, png]);
    }
    if (contentType === 'image/svg+xml') {
      return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="rgb(${seed},120,60)"/></svg>`);
    }
    if (contentType === 'image/heic') {
      // Only the start of an iPhone photo (its `ftyp` box with the heic brand): enough for
      // the format check. This image library cannot write HEIC, so it is not a whole picture.
      return Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.from([0, 0, 0, 0]), Buffer.from('mif1heic'), Buffer.alloc(32), tail]);
    }
    return picture.png().toBuffer();
  }
  if (contentType === 'application/pdf') return Buffer.concat([Buffer.from('%PDF-1.4\n%sample\n'), tail]);
  if (contentType === 'video/mp4' || contentType === 'video/quicktime' || contentType === 'audio/mp4') {
    // An ISO media file: a `ftyp` box naming its brand, then (empty) data.
    const brand = contentType === 'video/quicktime' ? 'qt  ' : contentType === 'audio/mp4' ? 'M4A ' : 'isom';
    const ftyp = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from(`ftyp${brand}`), Buffer.from([0, 0, 2, 0]), Buffer.from(`${brand}mp41`)]);
    return Buffer.concat([ftyp, Buffer.from([0, 0, 0, 8]), Buffer.from('mdat'), tail]);
  }
  if (contentType === 'video/webm' || contentType === 'audio/webm') {
    // An EBML header whose doctype is "webm".
    return Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84]), Buffer.from('webm'), Buffer.alloc(16), tail]);
  }
  if (contentType === 'audio/ogg') return Buffer.concat([Buffer.from('OggS'), Buffer.alloc(24), tail]);
  if (contentType === 'audio/mpeg') return Buffer.concat([Buffer.from('ID3'), Buffer.from([3, 0, 0, 0, 0, 0, 0]), tail]);
  throw new Error(`No sample for ${contentType}`);
}

/** A small 24-bit Windows bitmap. */
function bmp(w: number, h: number, red: number): Buffer {
  const row = Math.ceil((w * 3) / 4) * 4;
  const b = Buffer.alloc(54 + row * h);
  b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = 54 + y * row + x * 3; b[o] = 60; b[o + 1] = 120; b[o + 2] = red; }
  return b;
}

/** The headers a local upload sends: the account's sign-in and the ticket's own headers. */
export function localUploadHeaders(token: string, ticket: { headers?: Record<string, string> }): Record<string, string> {
  return { Authorization: `Bearer ${token}`, ...(ticket.headers ?? {}) };
}
