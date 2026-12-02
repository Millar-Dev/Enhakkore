import { COURSE_COMMUNITY_GROUPS, GAME_COMMUNITY_GROUPS, GLOBAL_COURSES, GLOBAL_ENTERTAINMENT, TZ_COURSE_SECTORS, courseKey, globalKey, slugify, type GlobalGroupSpec } from '@enhakkore/shared';
import { shortCode } from '../lib/ids';
import { readJsonSetting, writeJsonSetting } from '../lib/json';
import { prisma } from '../lib/prisma';
import { goodCover } from './defaultCommunities';
import { ownerAccount } from './owner';
import { searchCommons } from './osm';

/**
 * Worldwide communities, one per interest, owned by the Enhakkore account:
 *  - one per game in the Gaming Hub ("eFootball Community"), whatever country;
 *  - one per main entertainment category (Movies, TV Series, Anime & Manga…)
 *    and one for Swahili entertainment (Bongo Movies, Bongo Flava);
 *  - in Tanzania, one per college course (Nursing, Civil Engineering, Law…)
 *    for students of every college, by sector.
 * Each has ready-made topic groups; members create more (for a college, a
 * year, a squad). Nothing is invented: every community starts empty.
 * Idempotent through stable keys; a few are made per run of the timer.
 */

const STATE_KEY = 'experiences.global';
interface State { done: Record<string, true>; lastRunAt?: string; lastError?: string }

interface Planned {
  key: string;
  name: string;
  summary: string;
  description: string;
  categoryId: string | null;
  countryId: string | null;
  scope: 'GLOBAL' | 'COUNTRY';
  coverImage: string | null;
  coverCredit: string | null;
  photo?: string;
  tags: string[];
  course?: string | null;
  subject?: string | null;
  groups: GlobalGroupSpec[];
}

async function category(name: string, kinds = ['ACTIVITY', 'EVENT']) {
  return prisma.category.findFirst({ where: { kind: { in: kinds }, OR: [{ name }, { slug: slugify(name) }] }, select: { id: true } });
}

/** Everything that should exist, built from the specs and the games in the Gaming Hub. */
async function plan(): Promise<Planned[]> {
  const out: Planned[] = [];
  const games = await prisma.category.findMany({ where: { kind: 'GAME', status: 'PUBLISHED', OR: [{ gameConfig: null }, { gameConfig: { enabled: true } }] }, include: { gameConfig: { select: { coverImage: true } } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  for (const g of games) {
    out.push({
      key: globalKey('GAME', g.slug),
      name: `${g.name} Community`,
      summary: `The worldwide ${g.name} community: find teammates, share clips, tips and news. One community for every ${g.name} player.`,
      description: `${g.name} Community is run by Enhakkore for players everywhere. Join, then join a group — or create one for your squad, your city or your guild.`,
      categoryId: g.id, countryId: null, scope: 'GLOBAL', coverImage: g.gameConfig?.coverImage ?? null, coverCredit: null,
      tags: ['gaming', g.name.toLowerCase()], groups: GAME_COMMUNITY_GROUPS,
    });
  }
  for (const spec of GLOBAL_ENTERTAINMENT) {
    out.push({
      key: globalKey('ENT', spec.key),
      name: spec.name,
      summary: spec.summary,
      description: `${spec.name} is a worldwide community run by Enhakkore. Join, then pick the groups you like — or create your own.`,
      categoryId: (await category(spec.category))?.id ?? null, countryId: null, scope: 'GLOBAL', coverImage: null, coverCredit: null,
      photo: spec.photo, tags: spec.tags, groups: spec.groups,
    });
  }
  // Learning & Skills: Health Courses and Business Courses, one worldwide community per course, no groups.
  for (const field of GLOBAL_COURSES) {
    const categoryId = (await category(field.category))?.id ?? null;
    if (!categoryId) continue; // made by the bootstrap; picked up on a later run
    for (const course of field.courses) {
      out.push({
        key: globalKey('COURSE', slugify(course)),
        name: course,
        summary: `${course} students, graduates and professionals worldwide: ask questions, share notes and opportunities.`,
        description: `${course} is a worldwide community run by Enhakkore under ${field.category}. Join, then create a group for your college, your year or your exam.`,
        categoryId, countryId: null, scope: 'GLOBAL', coverImage: null, coverCredit: null,
        photo: `${course} ${field.photo}`, tags: ['course', 'study', field.category.toLowerCase(), course.toLowerCase()], groups: [],
      });
    }
  }
  const tz = await prisma.country.findFirst({ where: { code: 'TZ' }, select: { id: true } });
  const study = await category('Study Groups');
  if (tz) {
    for (const sector of TZ_COURSE_SECTORS) {
      for (const course of sector.courses) {
        out.push({
          key: courseKey(course),
          name: `${course} Students Tanzania`,
          summary: `For ${course} students at every university and college in Tanzania: notes, exam prep, internships — and a group for your college.`,
          description: `${course} Students Tanzania is run by Enhakkore. Join, then join or create the group for your college and year. ${sector.label}.`,
          categoryId: study?.id ?? null, countryId: tz.id, scope: 'COUNTRY', coverImage: null, coverCredit: null,
          tags: ['study', 'college', 'university', sector.key, course.toLowerCase()], course, subject: sector.label, groups: COURSE_COMMUNITY_GROUPS,
        });
      }
    }
  }
  return out;
}

export async function globalState(): Promise<State> {
  const s = await readJsonSetting<State>(STATE_KEY, { done: {} });
  return { ...s, done: s.done ?? {} };
}

async function uniqueSlug(name: string) {
  let slug = slugify(name) || `community-${shortCode(4).toLowerCase()}`;
  if (await prisma.community.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
  return slug;
}

/** Makes up to `batch` missing communities (with their groups). Returns what it did. */
export async function runGlobalCommunitiesOnce(batch = 6) {
  const owner = await ownerAccount().catch(() => null);
  if (!owner) return { created: 0, groups: 0, remaining: -1, error: 'No Enhakkore admin account yet.' };
  const state = await globalState();
  const all = await plan();
  let created = 0;
  let groups = 0;
  let lastError: string | undefined;
  for (const p of all) {
    if (state.done[p.key]) continue;
    if (created >= batch) break;
    try {
      let main = await prisma.community.findUnique({ where: { defaultKey: p.key } });
      if (!main) {
        let cover = p.coverImage ? { url: p.coverImage, credit: p.coverCredit ?? '' } : null;
        if (!cover && p.photo) {
          const hit = (await searchCommons(p.photo, 20).catch(() => [])).find((x) => goodCover(p.key, x.file));
          cover = hit ? { url: hit.thumb, credit: hit.credit } : null;
        }
        main = await prisma.community.create({
          data: {
            slug: await uniqueSlug(p.name), name: p.name, defaultKey: p.key, kind: 'COMMUNITY', official: true, scope: p.scope,
            summary: p.summary, description: p.description, categoryId: p.categoryId, countryId: p.countryId,
            coverImage: cover?.url ?? null, coverCredit: cover?.credit || null, tags: JSON.stringify(p.tags), course: p.course ?? null, subject: p.subject ?? null,
            status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: false, accessType: 'FREE', createdById: owner,
            members: { create: { userId: owner, role: 'OWNER', status: 'ACTIVE' } },
          },
        });
      } else if (!main.categoryId && p.categoryId) {
        main = await prisma.community.update({ where: { id: main.id }, data: { categoryId: p.categoryId } });
      }
      for (const g of p.groups) {
        const gkey = `${p.key}:topic:${slugify(g.name)}`;
        if (await prisma.community.findUnique({ where: { defaultKey: gkey }, select: { id: true } })) continue;
        await prisma.community.create({
          data: {
            slug: await uniqueSlug(`${g.name} ${p.name}`), name: g.name, defaultKey: gkey, kind: 'GROUP', parentId: main.id, official: true, scope: p.scope,
            summary: g.summary, categoryId: main.categoryId, countryId: p.countryId, course: p.course ?? null, subject: p.subject ?? null,
            status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: true, accessType: 'FREE', createdById: owner,
          },
        });
        groups += 1;
      }
      state.done[p.key] = true;
      created += 1;
    } catch (error) {
      lastError = `${p.key}: ${(error as Error).message}`;
      break;
    }
  }
  const remaining = all.filter((p) => !state.done[p.key]).length;
  await writeJsonSetting(STATE_KEY, { done: state.done, lastRunAt: new Date().toISOString(), ...(lastError ? { lastError } : {}) });
  if (created || groups) console.log(`[communities] created ${created} worldwide/course communities and ${groups} groups; ${remaining} to go`);
  if (lastError) console.warn(`[communities] ${lastError}`);
  return { created, groups, remaining, error: lastError ?? null };
}
