import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import { prisma } from '../lib/prisma';
import { safeFetch } from '../lib/urlGuard';
import { readPublicUpload } from './storage/publicFile';

/**
 * Sexual content is not allowed in communities and groups.
 *
 * Text and links are checked against a list of explicit words and adult
 * sites. Photos are checked by an AI image classifier (Claude) before anyone
 * sees them. Anything caught is not delivered straight away: it is held for a
 * moderator in the review queue (surface CHAT_MESSAGE, services/contentScreening.ts)
 * and reaches the chat only if a moderator approves it. The sender is told it is
 * waiting for review; the chat shows nothing. Nobody is removed from a chat or a
 * community automatically: removals are a moderator's decision. Each catch is
 * kept in the moderation history (recordFilterCatch). Without an Anthropic key
 * photos cannot be checked automatically and rely on member reports (said in the
 * admin panel).
 */

const ADULT_SITES = /\b(pornhub|xvideos|xnxx|xhamster|redtube|youporn|brazzers|onlyfans|chaturbate|stripchat|spankbang|eporner|porntrex|rule34|fansly|livejasmin|bongacams)\b/i;
const EXPLICIT = /\b(porn\w*|xxx|nsfw|nudes?|send nudes|sex ?tape|sex videos?|dick ?pics?|blow ?jobs?|pussy|boobs pics?|hentai|camgirls?|ngono|picha za uchi|video za ngono|kutombana|kufirana|malaya)\b/i;

export function sexualText(text: string): string | null {
  const t = text.normalize('NFKC');
  if (ADULT_SITES.test(t)) return 'SEXUAL_LINK';
  if (EXPLICIT.test(t)) return 'SEXUAL_TEXT';
  return null;
}

type Classifier = (image: { data: string; mediaType: 'image/jpeg' }) => Promise<boolean | null>;
let classifier: Classifier | null = null;
/** Tests swap in a fake classifier. */
export function setImageClassifier(next: Classifier | null) {
  classifier = next;
}

export const imageCheckAvailable = () => !!classifier || !!process.env.ANTHROPIC_API_KEY;

const claudeClassifier: Classifier = async (image) => {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic();
  const response = await client.messages.create({
    model: process.env.SAFETY_MODEL?.trim() || 'claude-haiku-5-5',
    max_tokens: 5,
    system: 'You are a content safety filter for a community chat that may include minors. Answer with exactly one word: YES if the image shows nudity, exposed genitals or breasts, sexual acts, pornography or sexually explicit content (drawn or real); otherwise NO. Swimwear, sports, art without nudity, kissing and medical diagrams without sexual context are NO.',
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } }, { type: 'text', text: 'YES or NO?' }] }],
  });
  const text = response.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim().toUpperCase();
  return text.startsWith('YES') ? true : text.startsWith('NO') ? false : null;
};

/** Largest photo the safety check downloads; chat uploads are capped at 25 MB. */
const PHOTO_MAX_BYTES = 26 * 1024 * 1024;

/**
 * A chat photo's bytes for the safety check, or null when there is nothing to
 * check (not an image). Throws when it could not be read.
 *
 * Our own uploads (`/uploads/…` on this site) are read straight from storage,
 * never over the network: the "this site" test trusts the request's Host
 * header, which the sender controls, so fetching the address as written could
 * point the server at an internal one. Everything else (Cloudinary) goes
 * through the shared link safety check (`safeFetch`), which refuses private,
 * loopback and cloud-metadata addresses at connect time and on every redirect.
 */
async function photoBytes(url: string, ownHost?: string): Promise<Buffer | null> {
  const u = new URL(url);
  if (uploadedFile(url, ownHost) && u.pathname.startsWith('/uploads/')) {
    const rel = decodeURIComponent(u.pathname.slice('/uploads/'.length));
    const file = await readPublicUpload(rel);
    if (!file) throw new Error('Photo not found in storage.');
    if (file.contentType && !file.contentType.startsWith('image/')) return null;
    return file.bytes;
  }
  // A photo over the limit is an error, never a cut-off body passed off as checked.
  const r = await safeFetch(u, { redirect: 'follow', timeoutMs: 10_000, maxBytes: PHOTO_MAX_BYTES, onTooBig: 'error' });
  if (!r.ok) throw new Error(`Photo could not be read (${r.status}).`);
  const type = r.headers.get('content-type') ?? '';
  if (type && !type.startsWith('image/')) return null;
  return Buffer.from(await r.arrayBuffer());
}

/** True when any photo is sexual; null when it could not be checked. `ownHost` is this request's host, as for `uploadedFile`. */
export async function sexualImages(urls: string[], ownHost?: string): Promise<boolean | null> {
  const check = classifier ?? claudeClassifier;
  let unknown = false;
  for (const url of urls.slice(0, 6)) {
    if (/\.(pdf|mp3|m4a|ogg|webm|mp4|mov|aac)(\?|$)/i.test(url)) continue;
    try {
      const bytes = await photoBytes(url, ownHost);
      if (!bytes) continue;
      const small = await sharp(bytes, { failOn: 'none' }).rotate().resize({ width: 768, height: 768, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
      const verdict = await Promise.race([check({ data: small.toString('base64'), mediaType: 'image/jpeg' }), new Promise<null>((resolve) => setTimeout(() => resolve(null), 12_000))]);
      if (verdict === true) return true;
      if (verdict === null) unknown = true;
    } catch {
      unknown = true;
    }
  }
  return unknown ? null : false;
}

/**
 * Keeps a safety-filter catch in the moderation history (the team's Safety view). History only: it
 * sends no warning, counts toward nothing and removes nobody. The held message itself waits in the
 * review queue.
 */
export async function recordFilterCatch(input: { userId: string; conversationId: string; reason: string }) {
  await prisma.moderationStrike.create({ data: { userId: input.userId, conversationId: input.conversationId, reason: input.reason } });
}

/* ------------------------------------------------------------------ */
/* Links and files in communities and groups                           */
/* ------------------------------------------------------------------ */

const OWN_SITES = /^(?:www\.)?(?:theenhakkore\.com|enhakkore-one\.vercel\.app|enhakkore\.com)$/i;
const TLDS = 'com|net|org|io|co|me|ly|gg|xyz|app|dev|info|biz|tv|link|site|online|club|shop|store|live|top|pro|ru|cn|uk|us|in|tz|ke|ug|rw|ng|za|be|to|cc|ws|vip|bit|cam|chat|click|fun|life|tk|ml|ga|cf|gq';
const URL_LIKE = new RegExp(`(?:https?:\\/\\/|www\\.)[^\\s]+|\\b[a-z0-9][a-z0-9-]{0,62}(?:\\.[a-z0-9-]{1,63})*\\.(?:${TLDS})\\b(?:\\/[^\\s]*)?`, 'gi');

/**
 * Outside web links in a message (communities and groups do not allow them:
 * they are how scams, malware and adult sites get in). Links to Enhakkore
 * itself and in-app paths such as /activities/... are fine.
 */
export function outsideLink(text: string): string | null {
  for (const match of text.match(URL_LIKE) ?? []) {
    const host = match.replace(/^https?:\/\//i, '').split(/[/?#:]/)[0]!.toLowerCase();
    if (!OWN_SITES.test(host)) return match;
  }
  return null;
}

/**
 * Files in chats must be ones uploaded through Enhakkore (re-encoded and
 * checked on the way in), never pictures hot-linked from other sites.
 */
export function uploadedFile(url: string, ownHost?: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    if (u.hostname === 'res.cloudinary.com') return true;
    const ours = u.host === ownHost || OWN_SITES.test(u.hostname) || /\.onrender\.com$/i.test(u.hostname);
    return ours && (u.pathname.startsWith('/uploads/') || u.pathname.startsWith('/api/uploads/'));
  } catch {
    return false;
  }
}
