/**
 * Rules for picking a recap's photos and videos on the phone. They match the
 * server's (10 items, up to 3 videos, 50 MB a file, JPEG/PNG/WebP photos and
 * MP4/WebM/MOV videos), so people find out before uploading, not after.
 */

export const MAX_ITEMS = 10;
export const MAX_VIDEOS = 3;
export const MAX_BYTES = 50 * 1024 * 1024;
/** Photos are resized to this many pixels on the long side before upload. */
export const PHOTO_EDGE = 2048;

const VIDEO_TYPES: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', qt: 'video/quicktime' };
const ACCEPTED_VIDEO = new Set(['video/mp4', 'video/webm', 'video/quicktime']);

export interface PickedAsset {
  uri: string;
  type?: 'image' | 'video' | 'livePhoto' | 'pairedVideo' | null;
  mimeType?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  width?: number;
  height?: number;
}

export interface Planned {
  uri: string;
  kind: 'IMAGE' | 'VIDEO';
  /** Upload type. Photos are always converted to JPEG first. */
  mimeType: string;
  name: string;
  size: number;
  width: number;
  height: number;
}

export type Problem = { key: 'tooMany' | 'tooManyVideos' | 'tooBig' | 'badType'; name: string };

function extension(name: string | null | undefined, uri: string): string {
  const from = (name || uri.split('?')[0] || '').split('.').pop() ?? '';
  return from.toLowerCase();
}

/** The video's upload type, or null when the server would refuse it. */
export function videoType(asset: PickedAsset): string | null {
  const mime = asset.mimeType?.toLowerCase();
  if (mime && ACCEPTED_VIDEO.has(mime)) return mime;
  return VIDEO_TYPES[extension(asset.fileName, asset.uri)] ?? null;
}

/**
 * Which of the picked files can be added to a recap that already has
 * `existing` items (`existingVideos` of them videos), and why the rest cannot.
 */
export function planSelection(assets: PickedAsset[], existing: number, existingVideos: number): { add: Planned[]; problems: Problem[] } {
  const add: Planned[] = [];
  const problems: Problem[] = [];
  let videos = existingVideos;
  assets.forEach((asset, index) => {
    const isVideo = asset.type === 'video' || asset.type === 'pairedVideo' || !!asset.mimeType?.startsWith('video/');
    const name = asset.fileName || `${isVideo ? 'video' : 'photo'}-${index + 1}`;
    if (existing + add.length >= MAX_ITEMS) return problems.push({ key: 'tooMany', name });
    if (isVideo) {
      const mime = videoType(asset);
      if (!mime) return problems.push({ key: 'badType', name });
      if ((asset.fileSize ?? 0) > MAX_BYTES) return problems.push({ key: 'tooBig', name });
      if (videos >= MAX_VIDEOS) return problems.push({ key: 'tooManyVideos', name });
      videos += 1;
      const ext = extension(asset.fileName, asset.uri) || 'mp4';
      add.push({ uri: asset.uri, kind: 'VIDEO', mimeType: mime, name: /\./.test(name) ? name : `${name}.${ext}`, size: asset.fileSize ?? 0, width: asset.width ?? 0, height: asset.height ?? 0 });
      return;
    }
    // Any photo format (HEIC included) is converted to JPEG before upload.
    add.push({ uri: asset.uri, kind: 'IMAGE', mimeType: 'image/jpeg', name: `${name.replace(/\.[^.]+$/, '')}.jpg`, size: asset.fileSize ?? 0, width: asset.width ?? 0, height: asset.height ?? 0 });
  });
  return { add, problems };
}

/** The resize that keeps a photo's long side at most PHOTO_EDGE pixels, or null when it is already small enough. */
export function resizeFor(width: number, height: number): { width: number } | { height: number } | null {
  if (!width || !height || Math.max(width, height) <= PHOTO_EDGE) return null;
  return width >= height ? { width: PHOTO_EDGE } : { height: PHOTO_EDGE };
}

/** A key the server uses to keep one recap however many times a post is retried. */
export function newClientKey(random: () => number = Math.random): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 24; i += 1) out += chars[Math.floor(random() * chars.length)];
  return out;
}
