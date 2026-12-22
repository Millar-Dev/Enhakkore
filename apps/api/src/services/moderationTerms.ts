/**
 * Content Moderation Control Centre — the flagged-word library.
 *
 * Administrators add, edit, switch on or off and remove words and phrases
 * from the dashboard; nothing here needs a developer. The library starts
 * empty: no starter list is loaded by code.
 *
 * Every change is written in the same transaction as its audit-log row, with
 * the entry's full before and after values, so the history shows exactly what
 * changed and a removed word can be added back from it.
 *
 * The active filter (enabled words in switched-on categories) is compiled
 * once and reused. It is rebuilt when the library or the category switches
 * change: at once on the server that made the change, and within a few
 * seconds on any other.
 */
import type { Request } from 'express';
import {
  MODERATION_CATEGORIES,
  MODERATION_LANGUAGES,
  MODERATION_MATCH_TYPES,
  type ModerationCategory,
  type ModerationLanguage,
  type ModerationMatchType,
} from '@enhakkore/shared';
import { Prisma, type ModerationTerm } from '@prisma/client';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { auditRow } from './audit';
import { getContentModerationSettings, type ContentModerationSettings } from './contentModerationSettings';
import { checkTerm, compileWordFilter, foldWord, splitWords, type CompiledWordFilter, type FilterMatch } from './wordFilter';

export const TERM_AUDIT_ENTITY = 'content_moderation_term';
const STAMP_CHECK_MS = 3_000;

export const categoryLabel = (key: string) => MODERATION_CATEGORIES.find((c) => c.key === key)?.label ?? key;
const languageLabel = (key: string) => MODERATION_LANGUAGES.find((l) => l.key === key)?.label ?? key;
const matchTypeLabel = (key: string) => MODERATION_MATCH_TYPES.find((m) => m.key === key)?.label ?? key;

export interface TermView {
  id: string;
  term: string;
  category: ModerationCategory;
  categoryLabel: string;
  language: ModerationLanguage;
  matchType: ModerationMatchType;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export function presentTerm(t: ModerationTerm): TermView {
  return {
    id: t.id,
    term: t.term,
    category: t.category as ModerationCategory,
    categoryLabel: categoryLabel(t.category),
    language: t.language as ModerationLanguage,
    matchType: t.matchType as ModerationMatchType,
    enabled: t.enabled,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

/** The values kept in the audit trail for an entry. */
const snapshot = (t: Pick<ModerationTerm, 'term' | 'category' | 'language' | 'matchType' | 'enabled'>) => ({
  term: t.term,
  category: t.category,
  language: t.language,
  matchType: t.matchType,
  enabled: t.enabled,
});

/** Folds a search the same way entries are folded, so "IDIOT" or "1d1ot" finds "idiot". */
function foldQuery(q: string): string {
  return splitWords(q)
    .map((t) => foldWord(t.raw).forms[0])
    .filter(Boolean)
    .join(' ');
}

// ---------------------------------------------------------------------------
// Listing, search and filters
// ---------------------------------------------------------------------------

export interface TermQuery {
  q?: string;
  category?: ModerationCategory;
  language?: ModerationLanguage;
  matchType?: ModerationMatchType;
  status?: 'all' | 'enabled' | 'disabled';
  sort?: 'az' | 'newest' | 'updated';
  page: number;
  limit: number;
}

export async function listTerms(query: TermQuery) {
  const and: Prisma.ModerationTermWhereInput[] = [];
  const q = query.q?.trim();
  if (q) {
    const folded = foldQuery(q);
    and.push({ OR: [{ term: { contains: q } }, ...(folded ? [{ normalized: { contains: folded } }] : [])] });
  }
  if (query.category) and.push({ category: query.category });
  // "Both" entries apply to either language, so they show under each.
  if (query.language) and.push(query.language === 'BOTH' ? { language: 'BOTH' } : { language: { in: [query.language, 'BOTH'] } });
  if (query.matchType) and.push({ matchType: query.matchType });
  if (query.status === 'enabled') and.push({ enabled: true });
  if (query.status === 'disabled') and.push({ enabled: false });
  const where: Prisma.ModerationTermWhereInput = and.length ? { AND: and } : {};

  const orderBy: Prisma.ModerationTermOrderByWithRelationInput[] =
    query.sort === 'newest' ? [{ createdAt: 'desc' }, { id: 'desc' }] : query.sort === 'updated' ? [{ updatedAt: 'desc' }, { id: 'desc' }] : [{ normalized: 'asc' }, { category: 'asc' }];

  const [rows, matching, groups] = await Promise.all([
    prisma.moderationTerm.findMany({ where, orderBy, skip: (query.page - 1) * query.limit, take: query.limit }),
    prisma.moderationTerm.count({ where }),
    prisma.moderationTerm.groupBy({ by: ['category', 'enabled'], _count: { _all: true } }),
  ]);

  const byCategory = MODERATION_CATEGORIES.map((c) => {
    const inCategory = groups.filter((g) => g.category === c.key);
    const enabled = inCategory.filter((g) => g.enabled).reduce((n, g) => n + g._count._all, 0);
    const total = inCategory.reduce((n, g) => n + g._count._all, 0);
    return { key: c.key, label: c.label, total, enabled, disabled: total - enabled };
  });
  const total = byCategory.reduce((n, c) => n + c.total, 0);
  const enabled = byCategory.reduce((n, c) => n + c.enabled, 0);

  return {
    items: rows.map(presentTerm),
    page: query.page,
    limit: query.limit,
    matching,
    pages: Math.max(1, Math.ceil(matching / query.limit)),
    counts: { total, enabled, disabled: total - enabled, byCategory },
  };
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

export interface TermInput {
  term: string;
  category: ModerationCategory;
  language: ModerationLanguage;
  matchType: ModerationMatchType;
  enabled: boolean;
}

/** Checks an entry; a problem is reported against the field, for the form. */
function normalise(term: string, matchType: ModerationMatchType): string {
  const check = checkTerm(term, matchType);
  if (!check.ok) throw new ApiError(422, check.reason, 'validation_error', { term: check.reason });
  return check.normalized;
}

function duplicate(category: string): ApiError {
  const message = `That word is already in the library under "${categoryLabel(category)}". Search for it to edit it instead.`;
  return new ApiError(409, message, 'duplicate', { term: message });
}

const isUniqueClash = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

const describe = (t: Pick<ModerationTerm, 'term' | 'category' | 'language' | 'matchType'>) =>
  `"${t.term}" (${categoryLabel(t.category)}; ${matchTypeLabel(t.matchType)}; ${languageLabel(t.language)})`;

const withReason = (summary: string, reason?: string | null) => (reason ? `${summary}. Reason: ${reason}` : summary);

export async function createTerm(req: Request, input: TermInput, reason?: string | null): Promise<TermView> {
  const normalized = normalise(input.term, input.matchType);
  const term = input.term.trim();
  const clash = await prisma.moderationTerm.findUnique({ where: { normalized_category: { normalized, category: input.category } } });
  if (clash) throw duplicate(input.category);
  try {
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.moderationTerm.create({
        data: { term, normalized, category: input.category, language: input.language, matchType: input.matchType, enabled: input.enabled, createdById: req.auth?.id ?? null, updatedById: req.auth?.id ?? null },
      });
      await tx.auditLog.create({
        data: auditRow(req, {
          action: 'create',
          entityType: TERM_AUDIT_ENTITY,
          entityId: row.id,
          summary: withReason(`Word added: ${describe(row)}${row.enabled ? '' : ', switched off'}`, reason),
          after: { ...snapshot(row), ...(reason ? { reason } : {}) },
        }),
      });
      return row;
    });
    clearWordFilterCache();
    return presentTerm(created);
  } catch (error) {
    if (isUniqueClash(error)) throw duplicate(input.category);
    throw error;
  }
}

export async function updateTerm(
  req: Request,
  id: string,
  patch: Partial<TermInput>,
  options: { reason?: string | null; expectedUpdatedAt?: string } = {},
): Promise<{ term: TermView; changed: boolean }> {
  const current = await prisma.moderationTerm.findUnique({ where: { id } });
  if (!current) throw ApiError.notFound('That word is no longer in the library.');
  if (options.expectedUpdatedAt && new Date(options.expectedUpdatedAt).getTime() !== current.updatedAt.getTime()) {
    throw ApiError.conflict('Someone else changed this word a moment ago. Reload to see the current version, then try again.', 'stale_term');
  }

  const next = {
    term: patch.term !== undefined ? patch.term.trim() : current.term,
    category: patch.category ?? current.category,
    language: patch.language ?? current.language,
    matchType: patch.matchType ?? current.matchType,
    enabled: patch.enabled ?? current.enabled,
  };
  const changedFields = (Object.keys(next) as (keyof typeof next)[]).filter((key) => next[key] !== current[key]);
  if (!changedFields.length) return { term: presentTerm(current), changed: false };

  const normalized = normalise(next.term, next.matchType as ModerationMatchType);
  if (normalized !== current.normalized || next.category !== current.category) {
    const clash = await prisma.moderationTerm.findUnique({ where: { normalized_category: { normalized, category: next.category } } });
    if (clash && clash.id !== id) throw duplicate(next.category);
  }

  const onlyToggle = changedFields.length === 1 && changedFields[0] === 'enabled';
  const summary = onlyToggle
    ? `Word switched ${next.enabled ? 'on' : 'off'}: ${describe(current)}`
    : `Word edited: ${describe(current)} → ${describe(next)}${next.enabled !== current.enabled ? `, switched ${next.enabled ? 'on' : 'off'}` : ''}`;

  try {
    const updated = await prisma.$transaction(async (tx) => {
      // Only if nobody changed it since we read it.
      const result = await tx.moderationTerm.updateMany({
        where: { id, updatedAt: current.updatedAt },
        data: { ...next, normalized, updatedById: req.auth?.id ?? null },
      });
      if (result.count !== 1) throw new StaleTerm();
      await tx.auditLog.create({
        data: auditRow(req, {
          action: 'update',
          entityType: TERM_AUDIT_ENTITY,
          entityId: id,
          summary: withReason(summary, options.reason),
          before: snapshot(current),
          after: { ...snapshot(next), ...(options.reason ? { reason: options.reason } : {}) },
        }),
      });
      return tx.moderationTerm.findUniqueOrThrow({ where: { id } });
    });
    clearWordFilterCache();
    return { term: presentTerm(updated), changed: true };
  } catch (error) {
    if (error instanceof StaleTerm) throw ApiError.conflict('Someone else changed this word a moment ago. Reload to see the current version, then try again.', 'stale_term');
    if (isUniqueClash(error)) throw duplicate(next.category);
    throw error;
  }
}

/**
 * Takes a word out of the library. The audit row keeps the whole entry, so it
 * can be added back. Posts already held keep their record of which word
 * flagged them (the hold stores the word itself, not just a reference).
 */
export async function removeTerm(req: Request, id: string, reason?: string | null): Promise<void> {
  const current = await prisma.moderationTerm.findUnique({ where: { id } });
  if (!current) throw ApiError.notFound('That word is no longer in the library.');
  await prisma.$transaction(async (tx) => {
    const result = await tx.moderationTerm.deleteMany({ where: { id } });
    if (result.count !== 1) throw ApiError.notFound('That word is no longer in the library.');
    await tx.auditLog.create({
      data: auditRow(req, {
        action: 'delete',
        entityType: TERM_AUDIT_ENTITY,
        entityId: id,
        summary: withReason(`Word removed: ${describe(current)}`, reason),
        before: snapshot(current),
        ...(reason ? { after: { reason } } : {}),
      }),
    });
  });
  clearWordFilterCache();
}

class StaleTerm extends Error {}

// ---------------------------------------------------------------------------
// The active filter (used by the posting paths in task M5)
// ---------------------------------------------------------------------------

interface LibraryStamp {
  count: number;
  latest: number;
}

let compiled: { filter: CompiledWordFilter; settingsVersion: number; stamp: LibraryStamp; checkedAt: number } | null = null;

export function clearWordFilterCache(): void {
  compiled = null;
}

async function libraryStamp(): Promise<LibraryStamp> {
  const a = await prisma.moderationTerm.aggregate({ _count: { _all: true }, _max: { updatedAt: true } });
  return { count: a._count._all, latest: a._max.updatedAt?.getTime() ?? 0 };
}

function compileFrom(rows: ModerationTerm[], settings: ContentModerationSettings | null): CompiledWordFilter {
  return compileWordFilter(
    rows.map((r) => ({ id: r.id, term: r.term, category: r.category as ModerationCategory, matchType: r.matchType as ModerationMatchType, enabled: settings ? r.enabled : true })),
    settings ? { categories: settings.categories } : {},
  );
}

/**
 * The enabled words in switched-on categories, compiled. Says nothing about
 * the master switch: callers check that first (see wordFilterIsOn()).
 */
export async function getActiveWordFilter(): Promise<{ filter: CompiledWordFilter; settings: ContentModerationSettings }> {
  const settings = await getContentModerationSettings();
  const now = Date.now();
  if (compiled && compiled.settingsVersion === settings.version && now - compiled.checkedAt < STAMP_CHECK_MS) {
    return { filter: compiled.filter, settings };
  }
  const stamp = await libraryStamp();
  if (compiled && compiled.settingsVersion === settings.version && compiled.stamp.count === stamp.count && compiled.stamp.latest === stamp.latest) {
    compiled.checkedAt = now;
    return { filter: compiled.filter, settings };
  }
  const rows = await prisma.moderationTerm.findMany({ where: { enabled: true } });
  const filter = compileFrom(rows, settings);
  compiled = { filter, settingsVersion: settings.version, stamp, checkedAt: now };
  return { filter, settings };
}

// ---------------------------------------------------------------------------
// The test box
// ---------------------------------------------------------------------------

function presentMatch(m: FilterMatch) {
  return {
    termId: m.termId,
    term: m.term,
    category: m.category,
    categoryLabel: categoryLabel(m.category),
    matchType: m.matchType,
    start: m.start,
    end: m.end,
    found: m.found,
  };
}

/**
 * Checks a sentence against the library, as a new post would be checked.
 * Nothing is saved or logged. Also shows words that would match but are
 * switched off (the word itself, or its category), and can try out a word
 * before it is added.
 */
export async function testSentence(text: string, candidate?: { term: string; matchType: ModerationMatchType; category: ModerationCategory }) {
  const settings = await getContentModerationSettings({ fresh: true });
  const rows = await prisma.moderationTerm.findMany();
  const active = compileFrom(rows, settings).scan(text);
  const activeIds = new Set(active.matches.map((m) => m.termId));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const inactive = compileFrom(rows, null)
    .scan(text)
    .matches.filter((m) => !activeIds.has(m.termId))
    .map((m) => ({
      ...presentMatch(m),
      why: byId.get(m.termId)?.enabled === false ? ('word_off' as const) : ('category_off' as const),
    }));

  let candidateResult: null | { ok: true; normalized: string; matches: ReturnType<typeof presentMatch>[]; alreadyInLibrary: boolean } | { ok: false; reason: string } = null;
  if (candidate) {
    const check = checkTerm(candidate.term, candidate.matchType);
    if (!check.ok) candidateResult = { ok: false, reason: check.reason };
    else {
      const scan = compileWordFilter([{ id: 'candidate', term: candidate.term, category: candidate.category, matchType: candidate.matchType }]).scan(text);
      candidateResult = {
        ok: true,
        normalized: check.normalized,
        matches: scan.matches.map(presentMatch),
        alreadyInLibrary: rows.some((r) => r.normalized === check.normalized && r.category === candidate.category),
      };
    }
  }

  const flagged = active.flagged;
  const wouldHold = settings.enabled && flagged;
  const verdict = !flagged
    ? 'No listed words found. This post would publish normally.'
    : settings.enabled
      ? 'Listed words found. This post would be held for review.'
      : 'Listed words found, but Abusive-Word Moderation is OFF, so this post would publish normally.';

  return {
    switchOn: settings.enabled,
    flagged,
    wouldHold,
    verdict,
    matches: active.matches.map(presentMatch),
    categories: active.categories.map((key) => ({ key, label: categoryLabel(key) })),
    inactiveMatches: inactive,
    candidate: candidateResult,
    librarySize: rows.length,
  };
}
