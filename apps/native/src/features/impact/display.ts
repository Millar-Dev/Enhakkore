import type { ImpactProject, PublicSite } from '@enhakkore/api-client';
import type { PillStatus } from '@/ui';

/**
 * What the Impact tab shows, worked out from the records alone. Nothing here
 * adds a figure, a date, a caption or a photo the API did not send.
 */

/** WSC's own Instagram, shown even before the site settings have loaded (as before the redesign). */
export const WSC_INSTAGRAM = 'https://www.instagram.com/_wsc2022';

/** How many projects a section lists before "See all". */
export const PROJECTS_SHOWN = 3;

/** How many photographs the gallery rail shows before its "all photos" tile. */
export const GALLERY_SHOWN = 8;

/** A project's state as a status pill: its colour, and the translation key of its words. */
export function projectStatus(status: string): { pill: PillStatus; labelKey: string } {
  switch (status) {
    case 'COMPLETED':
      return { pill: 'completed', labelKey: 'impact.completed' };
    case 'FUNDED':
      return { pill: 'confirmed', labelKey: 'impact.status.FUNDED' };
    case 'PAUSED':
      return { pill: 'pending', labelKey: 'impact.status.PAUSED' };
    default:
      // ACTIVE, and anything newer the website may publish: still running.
      return { pill: 'upcoming', labelKey: 'impact.status.ACTIVE' };
  }
}

/** The category's translation key, or null when the record has none we know how to name. */
export function categoryKey(category: unknown): string | null {
  return typeof category === 'string' && /^[A-Z_]+$/.test(category) ? `impact.category.${category}` : null;
}

/**
 * The project whose cover photograph sits behind the introduction: the first
 * completed project in the API's order (featured first), as on the website, or
 * else the first project. Null with no projects, or when it has no cover.
 */
export function heroProject(list: ImpactProject[]): ImpactProject | null {
  const project = list.find((p) => p.status === 'COMPLETED') ?? list[0];
  return project && project.heroImage?.trim() ? project : null;
}

/** Every photograph of a project, cover first, without repeats (the same set the project page shows). */
export function projectPhotos(project: ImpactProject): string[] {
  const all = [project.heroImage, ...(Array.isArray(project.gallery) ? project.gallery : [])];
  return all.filter((src, i): src is string => typeof src === 'string' && !!src.trim() && all.indexOf(src) === i);
}

/**
 * The project whose gallery the tab shows: the first, in the API's order, with
 * photographs beyond its cover (the cover is already the introduction's photo).
 */
export function galleryProject(list: ImpactProject[]): { project: ImpactProject; photos: string[]; total: number } | null {
  for (const project of list) {
    const all = projectPhotos(project);
    const photos = all.filter((src) => src !== project.heroImage);
    if (photos.length) return { project, photos, total: all.length };
  }
  return null;
}

export interface ImpactSocial {
  url: string;
  /** "@_wsc2022" */
  handle: string;
  /** What the link is, for screen readers ("WSC — We Save Children on Instagram"). */
  name: string;
}

/**
 * The Instagram accounts of the impact work: WSC's always (as before), then
 * any other WSC or Enhakkore Impact account in the site's social settings.
 */
export function impactSocials(site: PublicSite | undefined): ImpactSocial[] {
  const out: ImpactSocial[] = [{ url: WSC_INSTAGRAM, handle: '@_wsc2022', name: 'WSC — We Save Children' }];
  const listed = (site?.settings as { social?: unknown } | undefined)?.social;
  if (!Array.isArray(listed)) return out;
  for (const item of listed as Record<string, unknown>[]) {
    if (!item || typeof item !== 'object') continue;
    const { platform, url, label, handle } = item;
    if (platform !== 'instagram' || typeof url !== 'string' || !/^https:\/\//.test(url)) continue;
    if (typeof label !== 'string' || !/wsc|we save children|impact/i.test(label)) continue;
    const same = (a: string) => a.replace(/\/+$/, '').toLowerCase();
    if (out.some((s) => same(s.url) === same(url))) continue;
    out.push({ url, handle: typeof handle === 'string' && handle.trim() ? handle.trim() : label, name: label });
  }
  return out;
}
