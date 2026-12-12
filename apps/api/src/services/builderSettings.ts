import { EMPTY_BUILDER_SETTINGS, type BuilderSettings, builderOptions } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';

/**
 * The administrator's Universal Hosting Builder settings (which kinds of
 * listing are offered, who may host them, review, age, visibility, extra
 * fields, and kinds added by the team). Stored as one value in the existing
 * PlatformSetting table, so no schema change is needed. Cached briefly.
 */
const KEY = 'builder.settings';
const TTL_MS = 15_000;
let cache: { value: BuilderSettings; at: number } | null = null;

export async function getBuilderSettings(): Promise<BuilderSettings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const row = await prisma.platformSetting.findUnique({ where: { key: KEY } });
  let value: BuilderSettings = EMPTY_BUILDER_SETTINGS;
  if (row) {
    try {
      const parsed = JSON.parse(row.value) as Partial<BuilderSettings>;
      value = { options: parsed.options && typeof parsed.options === 'object' ? parsed.options : {}, custom: Array.isArray(parsed.custom) ? parsed.custom : [] };
    } catch {
      /* a corrupt value falls back to the built-in builder */
    }
  }
  cache = { value, at: Date.now() };
  return value;
}

export async function saveBuilderSettings(value: BuilderSettings): Promise<void> {
  const json = JSON.stringify(value);
  await prisma.platformSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: json }, update: { value: json } });
  cache = null;
}

export function clearBuilderSettingsCache(): void {
  cache = null;
}

/** Every kind of listing with the admin's settings applied (disabled ones included). */
export async function allBuilderOptions() {
  return builderOptions(await getBuilderSettings());
}
