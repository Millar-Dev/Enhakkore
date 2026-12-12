import { useQuery } from '@tanstack/react-query';
import { client } from '@/core/api';
import { getStore } from '@/core/storage/store';
import type { BuilderConfig, City, Country, Draft, Form, MyListing } from './form';

/**
 * The hosting builder's data: the same endpoints as the website's builder
 * (/host/builder/*). The query cache is saved on the phone, so the picker and
 * drafts show at once and refresh quietly in the background.
 */

export const hostKeys = {
  config: ['host', 'config'] as const,
  drafts: ['host', 'drafts'] as const,
  mine: ['host', 'mine'] as const,
  countries: ['host', 'countries'] as const,
  cities: (slug: string) => ['host', 'cities', slug] as const,
};

export function useHostConfig(enabled = true) {
  return useQuery({ queryKey: hostKeys.config, queryFn: () => client.get<BuilderConfig>('/host/builder/config'), enabled, staleTime: 60_000 });
}

export function useHostDrafts(enabled = true) {
  return useQuery({
    queryKey: hostKeys.drafts,
    queryFn: async () => (await client.get<{ items: Draft[] }>('/host/builder/drafts')).items.filter((d) => !d.publishedId),
    enabled,
  });
}

export function useMyListings(enabled = true) {
  return useQuery({ queryKey: hostKeys.mine, queryFn: async () => (await client.get<{ items: MyListing[] }>('/host/builder/mine')).items, enabled });
}

export function useHostCountries() {
  return useQuery({ queryKey: hostKeys.countries, queryFn: () => client.get<Country[]>('/public/countries', { token: null }), staleTime: 86_400_000 });
}

export function useCities(slug: string | undefined) {
  return useQuery({
    queryKey: hostKeys.cities(slug ?? ''),
    queryFn: async () => (await client.get<{ cities: City[] }>(`/public/countries/${encodeURIComponent(slug!)}`, { token: null })).cities,
    enabled: !!slug,
    staleTime: 86_400_000,
  });
}

export interface ManagedGroup {
  id: string;
  name: string;
  role: string;
}

export function useManagedGroups(enabled: boolean) {
  return useQuery({
    queryKey: ['host', 'groups'],
    queryFn: async () => (await client.get<{ groups: ManagedGroup[] }>('/host/overview')).groups.filter((g) => ['OWNER', 'ADMIN', 'MODERATOR'].includes(g.role)),
    enabled,
    staleTime: 300_000,
  });
}

export async function findUsernames(q: string) {
  return (await client.get<{ items: { username: string; firstName: string; avatarUrl: string | null }[] }>(`/community/usernames?q=${encodeURIComponent(q)}`)).items;
}

/* ------------------------------ Saving drafts ------------------------------ */

export async function createDraft(body: unknown): Promise<{ id: string }> {
  return client.post<{ id: string }>('/host/builder/drafts', body);
}

export async function updateDraft(id: string, body: unknown): Promise<void> {
  await client.put(`/host/builder/drafts/${encodeURIComponent(id)}`, body);
}

export async function deleteDraft(id: string): Promise<void> {
  await client.delete(`/host/builder/drafts/${encodeURIComponent(id)}`);
}

/* --------------------- A copy on the phone, kept at once --------------------- */

const LOCAL_KEY = 'host.local.v1';

export interface LocalCopy {
  f: Form;
  draftId: string | null;
  savedAt: number;
}

export function readLocalCopy(): LocalCopy | null {
  try {
    const raw = getStore().getString(LOCAL_KEY);
    return raw ? (JSON.parse(raw) as LocalCopy) : null;
  } catch {
    return null;
  }
}

export function writeLocalCopy(copy: LocalCopy | null) {
  try {
    if (copy) getStore().set(LOCAL_KEY, JSON.stringify(copy));
    else getStore().remove(LOCAL_KEY);
  } catch {
    // Storage not open (web preview): the account copy still saves.
  }
}
