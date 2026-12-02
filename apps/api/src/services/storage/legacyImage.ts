/**
 * Picture formats the image library cannot open by itself — Windows BMP and
 * ICO icons — decoded here to raw pixels, so they are converted to WebP like
 * every other photo.
 */

export interface RawImage { data: Buffer; width: number; height: number; channels: 4 }

/** Decodes a BMP (or the DIB inside an ICO when `dibOnly`): 1/4/8-bit palette, 16/24/32-bit, uncompressed or bit-fields. */
export function decodeBmp(buf: Buffer, dibOnly = false): RawImage | null {
  let o = 0;
  let pixelOffset = 0;
  if (!dibOnly) {
    if (buf.length < 54 || buf.toString('latin1', 0, 2) !== 'BM') return null;
    pixelOffset = buf.readUInt32LE(10);
    o = 14;
  }
  const headerSize = buf.readUInt32LE(o);
  if (headerSize < 40) return null;
  const width = buf.readInt32LE(o + 4);
  let height = buf.readInt32LE(o + 8);
  if (dibOnly) height = height / 2; // ICO: colour rows, then the transparency mask
  const bpp = buf.readUInt16LE(o + 14);
  const compression = buf.readUInt32LE(o + 16);
  if (![0, 3, 6].includes(compression) || width <= 0 || width > 20000 || Math.abs(height) > 20000 || height === 0) return null;
  const topDown = height < 0;
  const h = Math.abs(height);
  const colours = buf.readUInt32LE(o + 32) || (bpp <= 8 ? 1 << bpp : 0);
  const paletteAt = o + headerSize + (compression === 3 && headerSize === 40 ? 12 : 0);
  if (dibOnly) pixelOffset = paletteAt + colours * 4;
  // Bit-field masks (16 and 32 bit); defaults when absent.
  const masks = compression === 3 || compression === 6
    ? [buf.readUInt32LE(o + 40), buf.readUInt32LE(o + 44), buf.readUInt32LE(o + 48), headerSize >= 56 ? buf.readUInt32LE(o + 52) : 0]
    : bpp === 16 ? [0x7c00, 0x03e0, 0x001f, 0] : [0xff0000, 0xff00, 0xff, bpp === 32 ? 0xff000000 : 0];
  const take = (v: number, m: number) => {
    if (!m) return 255;
    let shift = 0;
    while (!((m >>> shift) & 1)) shift++;
    const max = m >>> shift;
    return Math.round((((v & m) >>> shift) / max) * 255);
  };
  const stride = Math.ceil((width * bpp) / 32) * 4;
  if (pixelOffset + stride * h > buf.length) return null;
  const out = Buffer.alloc(width * h * 4);
  let anyAlpha = false;
  for (let y = 0; y < h; y++) {
    const row = pixelOffset + (topDown ? y : h - 1 - y) * stride;
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      let r = 0, g = 0, b = 0, a = 255;
      if (bpp <= 8) {
        const bit = x * bpp;
        const index = (buf[row + (bit >> 3)]! >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1);
        const at = paletteAt + index * 4;
        b = buf[at]!; g = buf[at + 1]!; r = buf[at + 2]!;
      } else if (bpp === 24) {
        b = buf[row + x * 3]!; g = buf[row + x * 3 + 1]!; r = buf[row + x * 3 + 2]!;
      } else if (bpp === 16 || bpp === 32) {
        const v = bpp === 16 ? buf.readUInt16LE(row + x * 2) : buf.readUInt32LE(row + x * 4);
        r = take(v, masks[0]!); g = take(v, masks[1]!); b = take(v, masks[2]!); a = take(v, masks[3]!);
        if (masks[3] && a !== 0) anyAlpha = true;
      } else return null;
      out[p] = r; out[p + 1] = g; out[p + 2] = b; out[p + 3] = a;
    }
  }
  // 32-bit files often leave the alpha byte at zero: treat them as solid.
  if (bpp === 32 && !anyAlpha) for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return { data: out, width, height: h, channels: 4 };
}

/** The largest picture inside an ICO/CUR file: either a PNG (returned as bytes) or a BMP (decoded). */
export function decodeIco(buf: Buffer): { png: Buffer } | RawImage | null {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || ![1, 2].includes(buf.readUInt16LE(2))) return null;
  const count = buf.readUInt16LE(4);
  let best: { size: number; offset: number; length: number } | null = null;
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 16;
    if (at + 16 > buf.length) break;
    const w = buf[at] || 256;
    const h = buf[at + 1] || 256;
    const length = buf.readUInt32LE(at + 8);
    const offset = buf.readUInt32LE(at + 12);
    if (offset + length > buf.length) continue;
    if (!best || w * h > best.size) best = { size: w * h, offset, length };
  }
  if (!best) return null;
  const part = buf.subarray(best.offset, best.offset + best.length);
  if (part.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { png: part };
  return decodeBmp(part, true);
}
