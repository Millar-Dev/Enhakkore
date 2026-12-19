import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import { prisma } from '../lib/prisma';
import { notify, notifyStaff } from './notifications';
import { removeMember } from './communityMembership';
import { removeFromConversation } from '../realtime/socket';
import { safeFetch, type SafeFetchInit } from '../lib/urlGuard';
import { readPublicUpload } from './storage/publicFile';
import { env } from '../env';

/**
 * Sexual content is not allowed in communities and groups.
 *
 * Text and links are checked against a list of explicit words and adult
 * sites. Photos are checked by an AI image classifier (Claude) before anyone
 * sees them. Anything caught is never delivered; the chat shows a warning ⚠️,
 * the sender is warned, and three strikes in 30 days remove them from that
 * chat and alert the team. Without an Anthropic key photos cannot be checked,
 * so they are not delivered (the sender is asked to try again; the admin panel
 * says checking is off).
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

/**
 * The classifier's one-word answer. Only a plain YES or NO counts: anything
 * else ("NOT SURE", "NOPE", an empty reply) means the photo was not checked.
 */
export function readVerdict(text: string): boolean | null {
  const answer = text.trim().toUpperCase();
  if (/^YES\b/.test(answer)) return true;
  if (/^NO\b/.test(answer)) return false;
  return null;
}

type ClaudeCall = (body: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;
const callClaude: ClaudeCall = (body) => new Anthropic().messages.create(body);
let claudeCall: ClaudeCall = callClaude;
/** Tests stand in for the Anthropic API, to see the request and shape the reply. */
export function setClaudeCall(next: ClaudeCall | null) {
  claudeCall = next ?? callClaude;
}

const claudeClassifier: Classifier = async (image) => {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const model = process.env.SAFETY_MODEL?.trim() || 'claude-haiku-5-5';
  // Haiku thinks by default, and thinking would use up a few answer tokens and
  // leave no answer at all, so it is switched off. Other models (a SAFETY_MODEL
  // override) may refuse that setting outright, so they keep thinking and get
  // room for it instead.
  const answerRoom = /haiku/i.test(model) ? { thinking: { type: 'disabled' as const }, max_tokens: 16 } : { max_tokens: 2048 };
  const response = await claudeCall({
    model,
    ...answerRoom,
    system: 'You are a content safety filter for a community chat that may include minors. Answer with exactly one word: YES if the image shows nudity, exposed genitals or breasts, sexual acts, pornography or sexually explicit content (drawn or real); otherwise NO. Swimwear, sports, art without nudity, kissing and medical diagrams without sexual context are NO.',
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } }, { type: 'text', text: 'YES or NO?' }] }],
  });
  // A cut-off or refused reply carries no plain YES or NO, so it counts as no answer.
  return readVerdict(response.content.map((b) => (b.type === 'text' ? b.text : '')).join(''));
};

/** Largest photo the safety check reads; chat uploads are capped at 25 MB. */
const PHOTO_MAX_BYTES = 26 * 1024 * 1024;
/** Most photos one message or recap can carry (recaps allow 10, chats 6). */
const PHOTO_MAX_COUNT = 10;

type PhotoFetch = (url: URL, init: SafeFetchInit) => Promise<Response>;
let photoFetch: PhotoFetch = safeFetch;
/** Tests stand in for remote photo hosts. */
export function setPhotoFetch(next: PhotoFetch | null) {
  photoFetch = next ?? safeFetch;
}
let classifierTimeoutMs = 12_000;
/** Tests shorten how long the classifier may take before the photo counts as unchecked. */
export function setImageCheckTimeout(ms: number | null) {
  classifierTimeoutMs = ms ?? 12_000;
}

class Unchecked extends Error {}

/**
 * A photo's bytes, read for the safety check. Throws `Unchecked` when the
 * file cannot be read whole: missing, empty, over the size limit or cut off
 * on the way.
 *
 * Our own uploads (`/uploads/…` on this site) are read straight from storage,
 * never over the network: the "this site" test trusts the request's Host
 * header, which the sender controls, so fetching the address as written could
 * point the server at an internal one. Everything else (Cloudinary) goes
 * through the shared link safety check (`safeFetch`), which refuses private,
 * loopback and cloud-metadata addresses at connect time and on every redirect.
 */
async function photoBytes(u: URL, ownHost?: string): Promise<Buffer> {
  let bytes: Buffer;
  if (uploadedFile(u.href, ownHost) && u.pathname.startsWith('/uploads/')) {
    const rel = decodeURIComponent(u.pathname.slice('/uploads/'.length));
    const file = await readPublicUpload(rel);
    if (!file) throw new Unchecked('not found in storage');
    bytes = file.bytes;
  } else {
    // A photo over the limit is an error, never a cut-off body passed off as checked.
    const r = await photoFetch(u, { redirect: 'follow', timeoutMs: 10_000, maxBytes: PHOTO_MAX_BYTES, onTooBig: 'error' });
    if (!r.ok) throw new Unchecked(`could not be downloaded (${r.status})`);
    bytes = Buffer.from(await r.arrayBuffer());
  }
  if (!bytes.length) throw new Unchecked('empty file');
  if (bytes.length > PHOTO_MAX_BYTES) throw new Unchecked('too large to check');
  return bytes;
}

/**
 * True for an animated PNG. The image library reads only a PNG's default
 * picture and reports one page, while browsers play the animation frames,
 * which can be entirely different pictures.
 */
function animatedPng(bytes: Buffer): boolean {
  if (bytes.length < 8 || bytes.readUInt32BE(0) !== 0x89504e47) return false;
  for (let at = 8; at + 8 <= bytes.length; ) {
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') return true;
    if (type === 'IEND') return false;
    at += 12 + bytes.readUInt32BE(at);
  }
  return false;
}

/** Brands that mark an image sequence (an animation) in an AVIF or HEIF file. */
const SEQUENCE_BRANDS = new Set(['avis', 'msf1', 'hevs', 'heis', 'hevm', 'avcs']);

/**
 * True for an AVIF or HEIF file that carries an animation. The image library
 * reads only the still cover picture, while browsers can play the sequence,
 * whatever the file's main brand says. A layout that cannot be read counts as
 * animated, so it is never passed as checked.
 */
function heifSequence(bytes: Buffer): boolean {
  for (let at = 0; at + 8 <= bytes.length; ) {
    let size = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    let header = 8;
    if (size === 1) {
      if (at + 16 > bytes.length) return true;
      size = Number(bytes.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) {
      size = bytes.length - at;
    }
    if (size < header) return true;
    if (type === 'moov') return true;
    if (type === 'ftyp') {
      const end = Math.min(at + size, bytes.length);
      // Main brand, then (after the minor version) the compatible brands.
      for (let b = at + header; b + 4 <= end; b += 4) {
        if (b === at + header + 4) continue;
        if (SEQUENCE_BRANDS.has(bytes.toString('latin1', b, b + 4))) return true;
      }
    }
    at += size;
  }
  return false;
}

/** The classifier's answer, or null when it gave none in time (or failed). */
async function ask(check: Classifier, jpeg: Buffer): Promise<boolean | null> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    check({ data: jpeg.toString('base64'), mediaType: 'image/jpeg' }).catch((error: unknown) => {
      // Said once per failure so a broken setting (wrong model, bad key) shows up in the logs; never the photo or the key.
      const status = (error as { status?: number } | null)?.status;
      console.warn(`[photo-check] classifier failed${status ? ` (${status})` : ''}: ${error instanceof Error ? error.name : 'error'}`);
      return null;
    }),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), classifierTimeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Whether one photo is sexual. Throws `Unchecked` whenever the picture people
 * will see could not be looked at in full.
 *
 * Every address here is in a photo's place (a photo message or a recap
 * photo), and the apps show it as a picture whatever its name or declared
 * type, so the bytes must decode, whole, as a still picture: a video, a
 * document or anything unreadable in that place is never passed as clean.
 */
async function checkOne(url: string, ownHost: string | undefined, check: Classifier): Promise<boolean> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Unchecked('not a valid address');
  }
  const bytes = await photoBytes(u, ownHost);
  // Only the first frame of an animation would be looked at, and SVG can
  // draw things the converter leaves out, so neither counts as checked.
  if (animatedPng(bytes)) throw new Unchecked('animated');
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>;
  try {
    meta = await sharp(bytes).metadata();
  } catch {
    throw new Unchecked('not a picture the check can read');
  }
  if ((meta.pages ?? 1) > 1 || (meta.format === 'heif' && heifSequence(bytes))) throw new Unchecked('animated');
  if (meta.format === 'svg') throw new Unchecked('svg');
  let views: Buffer[];
  try {
    // `truncated`: a file cut off part-way is refused, not checked on the part that arrived.
    const picture = sharp(bytes, { failOn: 'truncated' }).rotate().resize({ width: 768, height: 768, fit: 'inside', withoutEnlargement: true });
    // A see-through picture looks different on a light and a dark background
    // (something can be drawn in the transparency alone), so both are checked.
    // Fully opaque pictures that merely carry an alpha channel are checked once.
    const seeThrough = meta.hasAlpha && !(await picture.clone().stats()).isOpaque;
    const backgrounds = seeThrough ? ['#ffffff', '#000000'] : [null];
    views = await Promise.all(backgrounds.map((background) => (background ? picture.clone().flatten({ background }) : picture.clone()).jpeg({ quality: 80 }).toBuffer()));
  } catch {
    throw new Unchecked('could not be decoded whole');
  }
  let unanswered = false;
  for (const view of views) {
    const verdict = await ask(check, view);
    if (verdict === true) return true;
    if (verdict === null) unanswered = true;
  }
  if (unanswered) throw new Unchecked('no answer from the classifier');
  return false;
}

export type PhotoCheck =
  | { verdict: 'sexual' }
  | { verdict: 'clean' }
  | { verdict: 'unchecked'; reason: string };

/**
 * Checks every photo in a message or recap. `ownHost` is this request's host,
 * as for `uploadedFile`.
 *
 * - 'sexual': at least one photo is sexual.
 * - 'clean': every photo was read whole and the classifier said NO to each.
 * - 'unchecked': at least one photo could not be checked (missing, empty,
 *   cut off, too large, animated, not a still picture, no answer, or photo
 *   checking is not set up at all). Never delivered as if clean.
 */
export async function checkPhotos(urls: string[], ownHost?: string): Promise<PhotoCheck> {
  if (!urls.length) return { verdict: 'clean' };
  if (!imageCheckAvailable()) {
    // No classifier configured: nothing can be checked, so nothing is delivered as if clean.
    console.warn('[photo-check] photo not delivered, could not be checked: photo checking is not set up');
    return { verdict: 'unchecked', reason: 'photo checking is not set up' };
  }
  if (urls.length > PHOTO_MAX_COUNT) return { verdict: 'unchecked', reason: 'too many photos' };
  const check = classifier ?? claudeClassifier;
  let unchecked: string | null = null;
  for (const url of urls) {
    try {
      // A sexual photo anywhere wins, even after one that could not be checked: it is the one that earns a strike.
      if (await checkOne(url, ownHost, check)) return { verdict: 'sexual' };
    } catch (error) {
      unchecked ??= error instanceof Unchecked ? error.message : 'could not be read';
    }
  }
  if (unchecked) {
    // The reason only: never the address, which names the member.
    console.warn(`[photo-check] photo not delivered, could not be checked: ${unchecked}`);
    return { verdict: 'unchecked', reason: unchecked };
  }
  return { verdict: 'clean' };
}

/** Records a strike, warns the sender, and after three in 30 days removes them from the chat. */
export async function strike(input: { userId: string; conversationId: string; reason: string; title: string; link: string }) {
  await prisma.moderationStrike.create({ data: { userId: input.userId, conversationId: input.conversationId, reason: input.reason } });
  const recent = await prisma.moderationStrike.count({ where: { userId: input.userId, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } } });
  await notify({ userId: input.userId, type: 'ANNOUNCEMENT', title: '⚠️ Your message was removed', body: `Sexual content is not allowed on Enhakkore (${input.title}). ${recent >= 3 ? 'You have been removed from this chat after repeated warnings.' : `Warning ${recent} of 3: repeated breaks remove you from the chat.`}`, link: input.link });
  if (recent >= 3) {
    // Removed from the chat (history stays); in a community or group, removed from it too.
    // Removed for good (like an organiser's removal): history up to now stays readable, nothing newer, no way back by re-opening.
    const at = new Date();
    await prisma.conversationMember.updateMany({ where: { conversationId: input.conversationId, userId: input.userId, leftAt: null }, data: { leftAt: at } });
    const conv = await prisma.conversation.findUnique({ where: { id: input.conversationId } });
    // Communities handle it through membership (below); activity and event chats remember the removal.
    if (conv?.subjectType !== 'COMMUNITY') await prisma.conversationMember.updateMany({ where: { conversationId: input.conversationId, userId: input.userId, bannedAt: null }, data: { bannedAt: at } });
    // Off the live channel at once, whatever kind of chat it is.
    await removeFromConversation(input.conversationId, input.userId).catch(() => undefined);
    // Kept as REMOVED so rejoining does not undo it (the owner account is never removed).
    if (conv?.subjectType === 'COMMUNITY' && conv.subjectId) {
      const community = await prisma.community.findUnique({ where: { id: conv.subjectId }, select: { id: true, parentId: true } });
      if (community) await removeMember(community, input.userId).catch(() => undefined);
    }
    await notifyStaff('communities.view', { type: 'ANNOUNCEMENT', title: 'Member removed by the safety filter', body: `Three sexual-content strikes in 30 days in ${input.title}.`, link: '/admin/moderation' });
  }
  return recent;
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
const apiHost = () => {
  try {
    return new URL(env.apiUrl).host;
  } catch {
    return null;
  }
};

export function uploadedFile(url: string, ownHost?: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    if (u.hostname === 'res.cloudinary.com') return true;
    // This API's own address, not any *.onrender.com: another Render service is someone else's site.
    const ours = u.host === ownHost || OWN_SITES.test(u.hostname) || u.host === apiHost();
    return ours && (u.pathname.startsWith('/uploads/') || u.pathname.startsWith('/api/uploads/'));
  } catch {
    return false;
  }
}
