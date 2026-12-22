import { UPLOAD_RULES, type UploadKind } from './index';

/**
 * What a file really is, read from its first bytes.
 *
 * The browser's word (the multipart type, the file name) is never enough to
 * decide what an upload is: a PDF can be sent as "image/png" and a script as
 * "audio/mpeg". Anything not recognised here comes back as null and is
 * refused; what is recognised is then checked against the kind's own list.
 */

const ascii = (bytes: Buffer, start: number, end: number) => bytes.subarray(start, end).toString('latin1');

/** ISO base media (MP4, MOV, M4A, AVIF, HEIC): the brands named by the leading `ftyp` box. */
function isoBrands(bytes: Buffer): string[] | null {
  if (bytes.length < 16 || ascii(bytes, 4, 8) !== 'ftyp') return null;
  const size = bytes.readUInt32BE(0);
  const end = Math.min(bytes.length, size >= 16 ? size : 16, 256);
  const brands = [ascii(bytes, 8, 12)];
  for (let at = 16; at + 4 <= end; at += 4) brands.push(ascii(bytes, at, at + 4));
  return brands;
}

const AVIF_BRANDS = new Set(['avif', 'avis']);
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']);
const M4A_BRANDS = new Set(['M4A ', 'M4B ', 'M4P ', 'F4A ', 'F4B ']);

/** The content type the bytes show, or null when they are not a recognised format. */
export function sniffContentType(bytes: Buffer): string | null {
  if (bytes.length < 4) return null;
  const b = bytes;

  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 6 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) return 'image/gif';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'image/webp';
  if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0x00) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0x00 && b[3] === 0x2a)) return 'image/tiff';
  if (b.length >= 26 && ascii(b, 0, 2) === 'BM' && b.readUInt32LE(14) >= 12) return 'image/bmp';

  const brands = isoBrands(b);
  if (brands) {
    const major = brands[0]!;
    if (AVIF_BRANDS.has(major) || (major === 'mif1' && brands.some((x) => AVIF_BRANDS.has(x)))) return 'image/avif';
    if (HEIF_BRANDS.has(major)) return 'image/heic';
    if (major === 'qt  ') return 'video/quicktime';
    if (M4A_BRANDS.has(major)) return 'audio/mp4';
    return 'video/mp4';
  }

  // WebM (a Matroska file whose doctype says "webm"); plain Matroska is not accepted anywhere.
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    return ascii(b, 0, Math.min(b.length, 64)).includes('webm') ? 'video/webm' : null;
  }
  if (ascii(b, 0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(b, 0, 3) === 'ID3') return 'audio/mpeg';
  if (b[0] === 0xff && (b[1]! & 0xf6) === 0xf0) return 'audio/aac'; // ADTS
  if (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 && ((b[1]! >> 1) & 0x03) !== 0) return 'audio/mpeg'; // MPEG audio frame

  if (ascii(b, 0, Math.min(b.length, 1024)).includes('%PDF-')) return 'application/pdf';
  // Windows icons have no magic word, only a zero header; checked after every format that has one.
  if (b.length >= 22 && b.readUInt16LE(0) === 0 && [1, 2].includes(b.readUInt16LE(2)) && b.readUInt16LE(4) > 0) return 'image/x-icon';

  // A drawing (SVG). It is never stored as SVG: the image pipeline turns it into a picture.
  const head = b.subarray(0, 4096).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (head.startsWith('<') && /<svg[\s>]/i.test(head)) return 'image/svg+xml';

  return null;
}

/** Content types that are the same container, so either name is honest for the same bytes. */
const SAME_CONTAINER = [
  ['video/mp4', 'video/quicktime', 'audio/mp4', 'audio/m4a', 'audio/x-m4a'],
  ['video/webm', 'audio/webm'],
  ['audio/mpeg', 'audio/mp3'],
];

function sameContainer(a: string, b: string): boolean {
  return a === b || SAME_CONTAINER.some((group) => group.includes(a) && group.includes(b));
}

/** Picture formats a kind takes: its listed types plus those it converts on purpose. */
function pictureAllowed(kind: UploadKind, sniffed: string): boolean {
  const rule = UPLOAD_RULES[kind];
  const allowed = [...rule.accept, ...(rule.convert ?? [])];
  // HEIC and HEIF are one container (the sniffer names both "image/heic").
  if (sniffed === 'image/heic') return allowed.includes('image/heic') || allowed.includes('image/heif');
  return allowed.includes(sniffed);
}

/**
 * Decides what an uploaded file is stored as, from its bytes and the rules for
 * its kind, or returns null when the bytes are not something this kind accepts.
 *
 * - The bytes must be a recognised format.
 * - A picture must be one of the kind's own picture formats: its `accept` list
 *   or the formats it converts on purpose (`convert`). A ticket issued for a
 *   kind never widens that: an avatar ticket does not take a TIFF or a GIF.
 * - Anything else must be one of the kind's listed types. The browser's own
 *   label is kept only when it names the same container the bytes show (a
 *   voice note labelled audio/mp4 in an MP4 container); otherwise the bytes win.
 */
export function contentTypeFor(kind: UploadKind, bytes: Buffer, declared: string): string | null {
  const rule = UPLOAD_RULES[kind];
  const sniffed = sniffContentType(bytes);
  if (!sniffed) return null;
  if (sniffed.startsWith('image/')) return pictureAllowed(kind, sniffed) ? sniffed : null;
  const label = declared.toLowerCase().split(';')[0]!.trim();
  if (rule.accept.includes(label) && sameContainer(label, sniffed)) return label;
  if (rule.accept.includes(sniffed)) return sniffed;
  const sibling = rule.accept.find((type) => sameContainer(type, sniffed));
  return sibling ?? null;
}
