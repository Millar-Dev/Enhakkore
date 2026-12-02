import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import { prisma } from '../lib/prisma';
import { notify, notifyStaff } from './notifications';

/**
 * Sexual content is not allowed in communities and groups.
 *
 * Text and links are checked against a list of explicit words and adult
 * sites. Photos are checked by an AI image classifier (Claude) before anyone
 * sees them. Anything caught is never delivered; the chat shows a warning ⚠️,
 * the sender is warned, and three strikes in 30 days remove them from that
 * chat and alert the team. Without an Anthropic key photos cannot be checked
 * automatically and rely on member reports (said in the admin panel).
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

/** True when any photo is sexual; null when it could not be checked. */
export async function sexualImages(urls: string[]): Promise<boolean | null> {
  const check = classifier ?? claudeClassifier;
  let unknown = false;
  for (const url of urls.slice(0, 6)) {
    if (/\.(pdf|mp3|m4a|ogg|webm|mp4|mov|aac)(\?|$)/i.test(url)) continue;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) { unknown = true; continue; }
      const type = r.headers.get('content-type') ?? '';
      if (type && !type.startsWith('image/')) continue;
      const small = await sharp(Buffer.from(await r.arrayBuffer()), { failOn: 'none' }).rotate().resize({ width: 768, height: 768, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
      const verdict = await Promise.race([check({ data: small.toString('base64'), mediaType: 'image/jpeg' }), new Promise<null>((resolve) => setTimeout(() => resolve(null), 12_000))]);
      if (verdict === true) return true;
      if (verdict === null) unknown = true;
    } catch {
      unknown = true;
    }
  }
  return unknown ? null : false;
}

/** Records a strike, warns the sender, and after three in 30 days removes them from the chat. */
export async function strike(input: { userId: string; conversationId: string; reason: string; title: string; link: string }) {
  await prisma.moderationStrike.create({ data: { userId: input.userId, conversationId: input.conversationId, reason: input.reason } });
  const recent = await prisma.moderationStrike.count({ where: { userId: input.userId, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } } });
  await notify({ userId: input.userId, type: 'ANNOUNCEMENT', title: '⚠️ Your message was removed', body: `Sexual content is not allowed on Enhakkore (${input.title}). ${recent >= 3 ? 'You have been removed from this chat after repeated warnings.' : `Warning ${recent} of 3: repeated breaks remove you from the chat.`}`, link: input.link });
  if (recent >= 3) {
    // Removed from the chat (history stays); in a community or group, removed from it too.
    await prisma.conversationMember.updateMany({ where: { conversationId: input.conversationId, userId: input.userId, leftAt: null }, data: { leftAt: new Date() } });
    const conv = await prisma.conversation.findUnique({ where: { id: input.conversationId } });
    if (conv?.subjectType === 'COMMUNITY' && conv.subjectId) await prisma.communityMember.deleteMany({ where: { communityId: conv.subjectId, userId: input.userId, role: { notIn: ['OWNER'] } } });
    await notifyStaff('communities.view', { type: 'ANNOUNCEMENT', title: 'Member removed by the safety filter', body: `Three sexual-content strikes in 30 days in ${input.title}.`, link: '/admin/moderation' });
  }
  return recent;
}
