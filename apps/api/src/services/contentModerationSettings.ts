/**
 * Content Moderation Control Centre — the master switch ("Abusive-Word
 * Moderation") and the six category switches.
 *
 * Stored as one JSON setting in the existing platform settings table, so no
 * database change is needed. Operated by administrators from the dashboard;
 * nothing here needs a developer.
 *
 * What the switch controls, and only that: whether NEW community and general
 * posts are checked against the flagged-word library. It never touches
 * reporting, the existing review queues, moderator permissions, sanctions or
 * the chat safety checks. Turning it off never publishes, approves or changes
 * a post that is already held: held posts stay pending until a moderator
 * decides.
 *
 * Every change is written in the same transaction as its audit-log row, so a
 * change cannot happen without its record. Two administrators changing it at
 * the same moment cannot silently overwrite each other: the write only
 * succeeds against the value it was based on (compare-and-swap).
 *
 * Reads are cached for a few seconds only, so a change takes effect at once on
 * the server that made it and within seconds anywhere else.
 */
import type { Request } from 'express';
import { MODERATION_CATEGORIES, type ModerationCategory } from '@enhakkore/shared';
import { Prisma } from '@prisma/client';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { auditRow } from './audit';

export const CONTENT_MODERATION_KEY = 'contentModeration';
export const AUDIT_ENTITY = 'content_moderation';
const CACHE_MS = 3_000;

export interface ChangeStamp {
  byId: string | null;
  byName: string | null;
  /** ISO time; the dashboard shows it in East Africa Time. */
  at: string;
  reason: string | null;
}

export interface ContentModerationSettings {
  enabled: boolean;
  categories: Record<ModerationCategory, boolean>;
  /** Goes up by one on every change; the dashboard sends it back to detect clashes. */
  version: number;
  lastSwitchChange: ChangeStamp | null;
  lastCategoryChange: ChangeStamp | null;
}

const ALL_ON = Object.fromEntries(MODERATION_CATEGORIES.map((c) => [c.key, true])) as Record<ModerationCategory, boolean>;

/** Off until an administrator turns it on: nothing is held before the system is set up. */
export const CONTENT_MODERATION_DEFAULTS: ContentModerationSettings = {
  enabled: false,
  categories: { ...ALL_ON },
  version: 0,
  lastSwitchChange: null,
  lastCategoryChange: null,
};

function stamp(value: unknown): ChangeStamp | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.at !== 'string') return null;
  return {
    byId: typeof v.byId === 'string' ? v.byId : null,
    byName: typeof v.byName === 'string' ? v.byName : null,
    at: v.at,
    reason: typeof v.reason === 'string' ? v.reason : null,
  };
}

/** Reads a stored value defensively: anything unexpected falls back to the defaults. */
function parse(raw: string | null | undefined): ContentModerationSettings {
  if (!raw) return structuredClone(CONTENT_MODERATION_DEFAULTS);
  let stored: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    stored = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    stored = {};
  }
  const categories = { ...ALL_ON };
  const storedCategories = stored.categories && typeof stored.categories === 'object' ? (stored.categories as Record<string, unknown>) : {};
  for (const c of MODERATION_CATEGORIES) if (typeof storedCategories[c.key] === 'boolean') categories[c.key] = storedCategories[c.key] as boolean;
  return {
    enabled: stored.enabled === true,
    categories,
    version: Number.isInteger(stored.version) && (stored.version as number) >= 0 ? (stored.version as number) : 0,
    lastSwitchChange: stamp(stored.lastSwitchChange),
    lastCategoryChange: stamp(stored.lastCategoryChange),
  };
}

let cache: { value: ContentModerationSettings; at: number } | null = null;

export function clearContentModerationCache(): void {
  cache = null;
}

/** Current settings, cached for at most a few seconds. */
export async function getContentModerationSettings(options: { fresh?: boolean } = {}): Promise<ContentModerationSettings> {
  if (!options.fresh && cache && Date.now() - cache.at < CACHE_MS) return structuredClone(cache.value);
  const row = await prisma.platformSetting.findUnique({ where: { key: CONTENT_MODERATION_KEY } });
  const value = parse(row?.value);
  cache = { value, at: Date.now() };
  return structuredClone(value);
}

/** For the posting paths (task M5): is the word filter switched on right now? */
export async function wordFilterIsOn(): Promise<boolean> {
  return (await getContentModerationSettings()).enabled;
}

const label = (key: ModerationCategory) => MODERATION_CATEGORIES.find((c) => c.key === key)?.label ?? key;

type Change =
  | { kind: 'switch'; enabled: boolean; reason: string }
  | { kind: 'categories'; categories: Partial<Record<ModerationCategory, boolean>>; reason: string | null };

export interface ChangeResult {
  settings: ContentModerationSettings;
  changed: boolean;
}

/**
 * Applies a change made by an administrator. The caller has already checked
 * permission and, for the master switch, a recent sign-in.
 */
export async function changeContentModeration(req: Request, change: Change, expectedVersion?: number): Promise<ChangeResult> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await prisma.platformSetting.findUnique({ where: { key: CONTENT_MODERATION_KEY } });
    const before = parse(row?.value);
    if (expectedVersion !== undefined && expectedVersion !== before.version) {
      throw ApiError.conflict('Someone else changed these settings a moment ago. Reload to see the current state, then try again.', 'stale_settings');
    }

    const now: ChangeStamp = { byId: req.auth?.id ?? null, byName: req.auth?.name ?? null, at: new Date().toISOString(), reason: change.reason };
    const after: ContentModerationSettings = structuredClone(before);
    let summary: string;
    let auditBefore: Record<string, unknown>;
    let auditAfter: Record<string, unknown>;

    if (change.kind === 'switch') {
      if (before.enabled === change.enabled) return { settings: before, changed: false };
      after.enabled = change.enabled;
      after.lastSwitchChange = now;
      summary = `Abusive-word moderation turned ${change.enabled ? 'ON' : 'OFF'}. Reason: ${change.reason}`;
      auditBefore = { enabled: before.enabled };
      auditAfter = { enabled: after.enabled, reason: change.reason };
    } else {
      const diffs = (Object.entries(change.categories) as [ModerationCategory, boolean][]).filter(([key, on]) => before.categories[key] !== on);
      if (!diffs.length) return { settings: before, changed: false };
      for (const [key, on] of diffs) after.categories[key] = on;
      after.lastCategoryChange = now;
      summary = `Abusive-word categories changed: ${diffs.map(([key, on]) => `${label(key)} ${on ? 'ON' : 'OFF'}`).join(', ')}${change.reason ? `. Reason: ${change.reason}` : ''}`;
      auditBefore = Object.fromEntries(diffs.map(([key]) => [key, before.categories[key]]));
      auditAfter = { ...Object.fromEntries(diffs.map(([key, on]) => [key, on])), ...(change.reason ? { reason: change.reason } : {}) };
    }
    after.version = before.version + 1;
    const value = JSON.stringify(after);

    try {
      await prisma.$transaction(async (tx) => {
        if (row) {
          // Compare-and-swap: only if nobody changed it since we read it.
          const updated = await tx.platformSetting.updateMany({ where: { key: CONTENT_MODERATION_KEY, value: row.value }, data: { value } });
          if (updated.count !== 1) throw new Clash();
        } else {
          await tx.platformSetting.create({ data: { key: CONTENT_MODERATION_KEY, value } });
        }
        await tx.auditLog.create({
          data: auditRow(req, { action: 'settings', entityType: AUDIT_ENTITY, entityId: change.kind, summary, before: auditBefore, after: auditAfter }),
        });
      });
    } catch (error) {
      const clash = error instanceof Clash || (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002');
      if (!clash) throw error;
      if (expectedVersion !== undefined) {
        throw ApiError.conflict('Someone else changed these settings a moment ago. Reload to see the current state, then try again.', 'stale_settings');
      }
      continue; // No version given: re-read and apply the change to the latest value.
    }
    cache = { value: after, at: Date.now() };
    return { settings: structuredClone(after), changed: true };
  }
  throw ApiError.conflict('These settings are being changed by someone else right now. Reload and try again.', 'stale_settings');
}

class Clash extends Error {}
