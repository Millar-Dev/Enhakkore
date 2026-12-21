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

/** The headers a local upload sends: the account's sign-in and the ticket's own headers. */
export function localUploadHeaders(token: string, ticket: { headers?: Record<string, string> }): Record<string, string> {
  return { Authorization: `Bearer ${token}`, ...(ticket.headers ?? {}) };
}
