/**
 * Which colour themes people may use, and which one each member chose.
 *
 * Both are kept in the existing key/value table (PlatformSetting), so there is
 * no database change:
 *  - `appearance.themes`        which themes are switched off (one JSON value)
 *  - `appearance.theme:<user>`  one member's theme, as its plain id
 * Neither starts with `site.`, so the general settings editor cannot reach them.
 *
 * Switching a theme off moves everyone who uses it to the default in the same
 * transaction, together with the audit line. Reads are cached for a few seconds
 * only: a change counts at once on the server that made it, and within seconds
 * on any other.
 */
import type { Request } from 'express';
import { Prisma } from '@prisma/client';
import { DEFAULT_THEME, THEMES, THEME_IDS, isThemeId, themeInfo, themeOrDefault, type ThemeAdminState, type ThemeId, type ThemeState } from '@enhakkore/shared';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { auditRow } from './audit';

export const THEMES_KEY = 'appearance.themes';
const MEMBER_PREFIX = 'appearance.theme:';
export const memberThemeKey = (userId: string) => MEMBER_PREFIX + userId;
const CACHE_MS = 3_000;

interface Stored {
  off: ThemeId[];
  version: number;
  lastChange: ThemeAdminState['lastChange'];
}

/** Anything unexpected in the stored value counts as "all on". The default is never off, whatever is stored. */
function parse(raw: string | null | undefined): Stored {
  let v: Partial<Stored> = {};
  try {
    v = (JSON.parse(raw ?? '{}') ?? {}) as Partial<Stored>;
  } catch {
    /* unreadable: all on */
  }
  const last = v.lastChange;
  return {
    off: Array.isArray(v.off) ? THEME_IDS.filter((id) => id !== DEFAULT_THEME && v.off!.includes(id)) : [],
    version: Number.isInteger(v.version) && v.version! >= 0 ? v.version! : 0,
    lastChange: last && typeof last.at === 'string' && isThemeId(last.theme) ? { by: typeof last.by === 'string' ? last.by : null, at: last.at, theme: last.theme, enabled: last.enabled === true } : null,
  };
}

let cache: { value: Stored; at: number } | null = null;
export function clearThemesCache(): void {
  cache = null;
}

async function read(fresh = false): Promise<Stored> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const row = await prisma.platformSetting.findUnique({ where: { key: THEMES_KEY } });
  cache = { value: parse(row?.value), at: Date.now() };
  return cache.value;
}

const enabledIn = (s: Stored) => THEME_IDS.filter((id) => !s.off.includes(id));

/** For everyone: the themes that can be chosen now. */
export async function themeState(): Promise<ThemeState> {
  const s = await read();
  return { enabled: enabledIn(s), default: DEFAULT_THEME, version: s.version };
}

/** The same, with the member's own choice. A choice that is no longer available reads as the default. */
export async function memberThemeState(userId: string): Promise<ThemeState> {
  const [state, row] = await Promise.all([themeState(), prisma.platformSetting.findUnique({ where: { key: memberThemeKey(userId) } })]);
  return { ...state, mine: row ? themeOrDefault(row.value, state.enabled) : null };
}

/** Saves a member's theme. Refused unless it is switched on at this moment. */
export async function chooseMemberTheme(userId: string, theme: string): Promise<ThemeState> {
  if (!isThemeId(theme)) throw new ApiError(400, 'There is no such theme.', 'unknown_theme');
  const refuse = () => ApiError.conflict('That theme is not available right now.', 'theme_unavailable');
  if ((await read(true)).off.includes(theme)) throw refuse();
  const key = memberThemeKey(userId);
  await prisma.platformSetting.upsert({ where: { key }, create: { key, value: theme }, update: { value: theme } });
  // An administrator may have switched it off between the check and the save.
  if ((await read(true)).off.includes(theme)) {
    await prisma.platformSetting.updateMany({ where: { key, value: theme }, data: { value: DEFAULT_THEME } });
    throw refuse();
  }
  return memberThemeState(userId);
}

/** Part of deleting an account. */
export const forgetMemberTheme = (userId: string) => prisma.platformSetting.deleteMany({ where: { key: memberThemeKey(userId) } });

export async function themeAdminState(canManage: boolean): Promise<ThemeAdminState> {
  const [s, counts] = await Promise.all([
    read(true),
    prisma.platformSetting.groupBy({ by: ['value'], where: { key: { startsWith: MEMBER_PREFIX } }, _count: { _all: true } }),
  ]);
  const used = new Map(counts.map((c) => [c.value, c._count._all]));
  return {
    themes: THEMES.map((t) => ({ ...t, enabled: !s.off.includes(t.id), isDefault: t.id === DEFAULT_THEME, usedBy: used.get(t.id) ?? 0 })),
    version: s.version,
    lastChange: s.lastChange,
    canManage,
  };
}

class Clash extends Error {}
const STALE = 'Someone else changed the themes a moment ago. This page now shows the current state. Please try again.';

/** An administrator's switch. The caller has checked permission. Returns how many people were moved to the default. */
export async function switchTheme(req: Request, theme: string, enabled: boolean, version: number): Promise<{ changed: boolean; moved: number }> {
  if (!isThemeId(theme)) throw ApiError.notFound('There is no such theme.');
  const { name } = themeInfo(theme);
  if (theme === DEFAULT_THEME && !enabled) throw new ApiError(422, `${name} is the default theme, so it always stays on.`, 'default_theme');

  const row = await prisma.platformSetting.findUnique({ where: { key: THEMES_KEY } });
  const before = parse(row?.value);
  if (before.version !== version) throw ApiError.conflict(STALE, 'stale_settings');
  if (before.off.includes(theme) !== enabled) return { changed: false, moved: 0 };

  const off = enabled ? before.off.filter((id) => id !== theme) : [...before.off, theme];
  const after: Stored = { off, version: before.version + 1, lastChange: { by: req.auth?.name ?? null, at: new Date().toISOString(), theme, enabled } };
  const value = JSON.stringify(after);
  let moved = 0;
  try {
    await prisma.$transaction(async (tx) => {
      if (row) {
        // Only if nobody changed it since it was read.
        const { count } = await tx.platformSetting.updateMany({ where: { key: THEMES_KEY, value: row.value }, data: { value } });
        if (count !== 1) throw new Clash();
      } else {
        await tx.platformSetting.create({ data: { key: THEMES_KEY, value } });
      }
      if (!enabled) moved = (await tx.platformSetting.updateMany({ where: { key: { startsWith: MEMBER_PREFIX }, value: theme }, data: { value: DEFAULT_THEME } })).count;
      await tx.auditLog.create({
        data: auditRow(req, {
          action: 'settings',
          entityType: 'appearance_theme',
          entityId: theme,
          summary: `Theme ${name} turned ${enabled ? 'ON' : 'OFF'}${moved ? `. Members moved to ${themeInfo(DEFAULT_THEME).name}: ${moved}` : ''}`,
          before: { enabled: !enabled },
          after: { enabled },
        }),
      });
    });
  } catch (error) {
    const clash = error instanceof Clash || (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002');
    throw clash ? ApiError.conflict(STALE, 'stale_settings') : error;
  } finally {
    clearThemesCache();
  }
  return { changed: true, moved };
}
