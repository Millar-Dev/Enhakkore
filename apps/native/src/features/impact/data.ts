import type { ImpactProject } from '@enhakkore/api-client';
import { formatMoney, progressPercent } from '@enhakkore/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';

/**
 * Impact data: the same endpoints as the website's Impact pages
 * (GET /public/impact and /public/impact/:slug). Only published projects come
 * back, and funding totals only when the team has switched verified funding on.
 */

export function useProjects() {
  return useQuery({ queryKey: ['impact', 'projects'], queryFn: api.impact.projects });
}

export function useProject(slug: string) {
  return useQuery({ queryKey: ['impact', 'project', slug], queryFn: () => api.impact.project(slug) });
}

/** Current (not completed) and completed projects, in the order the API gives (featured first). */
export function splitProjects(list: ImpactProject[]): { current: ImpactProject[]; completed: ImpactProject[] } {
  return { current: list.filter((p) => p.status !== 'COMPLETED'), completed: list.filter((p) => p.status === 'COMPLETED') };
}

/** Website paths (images, logos) as full addresses; full addresses unchanged. */
export function absolute(src: string | null | undefined): string | null {
  if (!src) return null;
  return src.startsWith('/') && !src.startsWith('//') ? `${WEBSITE_URL}${src}` : src;
}

/** "March 2026", as the website writes a completion date. */
export function monthYear(iso: string, locale = 'en-GB'): string {
  return new Date(iso).toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function longDate(iso: string, locale = 'en-GB'): string {
  return new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** The verified-donations figures, or null when the project does not show them. */
export function fundingOf(project: ImpactProject): { raised: string; goal: string | null; percent: number | null } | null {
  const f = project.funding;
  if (!f) return null;
  return {
    raised: formatMoney({ amount: f.raised, currency: f.currency }),
    goal: f.goal ? formatMoney({ amount: f.goal, currency: f.currency }) : null,
    percent: f.goal ? progressPercent(f.raised, f.goal) : null,
  };
}

export const isWsc = (partnerName: string | null) => /wsc|we save children/i.test(partnerName ?? '');

/** The website's donate page (for one project when given). */
export const donateUrl = (slug?: string) => `${WEBSITE_URL}/donate${slug ? `?project=${encodeURIComponent(slug)}` : ''}`;
