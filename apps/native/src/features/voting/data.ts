import { useQuery, useQueryClient } from '@tanstack/react-query';
import { client } from '@/core/api';

export type Phase = 'UPCOMING' | 'OPEN' | 'PAUSED' | 'CLOSED';

export interface CampaignCard {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  coverImage: string | null;
  organiserName: string;
  category: string;
  featured: boolean;
  country: { code: string; name: string } | null;
  opensAt: string;
  closesAt: string;
  phase: Phase;
  candidates: number;
}
export interface Discovery {
  featured: CampaignCard[];
  open: CampaignCard[];
  closingSoon: CampaignCard[];
  upcoming: CampaignCard[];
  completed: CampaignCard[];
  categories: { key: string; count: number }[];
  total: number;
}
export interface Candidate {
  id: string;
  number: string;
  name: string;
  photo: string | null;
  bio: string | null;
  category: string | null;
  details: Record<string, string>;
}
export type Results =
  | { state: 'HIDDEN'; reason: string }
  | { state: 'PROVISIONAL' | 'FINAL'; counts: Record<string, number>; total: number; publishedAt?: string };
export interface Viewer {
  eligible: boolean;
  problem: string | null;
  votedFor: string[];
  votesCast: number;
  remaining: number | null;
}
export interface Campaign {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  description: string;
  rules: string;
  coverImage: string | null;
  organiserName: string;
  category: string;
  country: { code: string; name: string } | null;
  opensAt: string;
  closesAt: string;
  phase: Phase;
  voteRule: 'ONE_PER_ACCOUNT' | 'ONE_PER_CANDIDATE' | 'ALLOWANCE' | string;
  allowance: number;
  allowanceDaily: boolean;
  ruleText: string;
  eligibility: string[];
  resultsVisibility: string;
  disclaimer: string;
}
export interface CampaignData {
  campaign: Campaign;
  candidates: Candidate[];
  results: Results;
  viewer: Viewer | null;
}
export interface VoteResult {
  ok: boolean;
  voteId: string;
  candidate: { id: string; name: string; number: string };
  at: string;
  message: string;
  viewer: Viewer;
}

export const votingKeys = {
  list: (q: string, country: string, category: string) => ['voting', 'list', q, country, category] as const,
  campaign: (slug: string) => ['voting', 'campaign', slug] as const,
};

export function votingQuery(q: string, country: string, category: string): string {
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (/^[A-Z]{2}$/.test(country)) params.set('country', country);
  if (category) params.set('category', category);
  const s = params.toString();
  return `/voting${s ? `?${s}` : ''}`;
}

/** The list keeps showing the saved copy while it refreshes. */
export function useVotingList(q: string, country: string, category: string) {
  return useQuery({ queryKey: votingKeys.list(q, country, category), queryFn: () => client.get<Discovery>(votingQuery(q, country, category)), placeholderData: (prev) => prev });
}

export function useCampaign(slug: string) {
  return useQuery({ queryKey: votingKeys.campaign(slug), queryFn: () => client.get<CampaignData>(`/voting/${encodeURIComponent(slug)}`), enabled: !!slug });
}

export function useCastVote(slug: string) {
  const qc = useQueryClient();
  return async (candidateId: string) => {
    const r = await client.post<VoteResult>(`/voting/${encodeURIComponent(slug)}/vote`, { candidateId });
    // Show the server's viewer state at once, then fetch totals from the server, never from this device.
    qc.setQueryData<CampaignData>(votingKeys.campaign(slug), (cur) => (cur ? { ...cur, viewer: r.viewer } : cur));
    void qc.invalidateQueries({ queryKey: votingKeys.campaign(slug) });
    return r;
  };
}

/* ------------------------------ Pure helpers ------------------------------ */

export type FilterKey = 'all' | 'open' | 'closing' | 'upcoming' | 'completed';
export const FILTERS: FilterKey[] = ['all', 'open', 'closing', 'upcoming', 'completed'];

/** The sections to show for a filter: [i18n key, campaigns], empty ones left out. */
export function sectionsFor(data: Discovery | undefined, filter: FilterKey): [string, CampaignCard[]][] {
  if (!data) return [];
  const rows: [string, CampaignCard[]][] =
    filter === 'all'
      ? [['featured', data.featured], ['open', data.open], ['upcoming', data.upcoming], ['completed', data.completed]]
      : [[filter, filter === 'open' ? data.open : filter === 'closing' ? data.closingSoon : filter === 'upcoming' ? data.upcoming : data.completed]];
  return rows.filter(([, list]) => list.length > 0);
}

/** Search by name, exact number (with or without #) or category. */
export function filterCandidates(list: Candidate[], search: string): Candidate[] {
  const term = search.trim().toLowerCase();
  if (!term) return list;
  const num = term.replace(/^#/, '');
  return list.filter((x) => x.name.toLowerCase().includes(term) || x.number.toLowerCase() === num || (x.category ?? '').toLowerCase().includes(term));
}

export interface Msg {
  key: string;
  params?: Record<string, string | number>;
  /** Already-worded text from the server. */
  text?: string;
}

/** Why this member cannot vote for this candidate right now, or null. */
export function voteBlock(c: Pick<Campaign, 'phase' | 'opensAt' | 'voteRule' | 'allowanceDaily'>, viewer: Viewer | null, candidateId: string): Msg | null {
  if (c.phase === 'UPCOMING') return { key: 'voting.block.upcoming', params: { when: c.opensAt } };
  if (c.phase === 'PAUSED') return { key: 'voting.block.paused' };
  if (c.phase === 'CLOSED') return { key: 'voting.block.closed' };
  if (!viewer) return null;
  if (!viewer.eligible) return { key: 'voting.block.notEligible', text: viewer.problem ?? undefined };
  if (c.voteRule === 'ONE_PER_ACCOUNT' && viewer.votesCast > 0) return { key: 'voting.block.votedOnce' };
  if (c.voteRule === 'ONE_PER_CANDIDATE' && viewer.votedFor.includes(candidateId)) return { key: 'voting.block.votedCandidate' };
  if (c.voteRule === 'ALLOWANCE' && viewer.remaining === 0) return { key: c.allowanceDaily ? 'voting.block.noneToday' : 'voting.block.none' };
  return null;
}

/** The status line above the candidates for a signed-in member. */
export function viewerLine(c: Pick<Campaign, 'voteRule' | 'allowanceDaily'>, viewer: Viewer): Msg {
  if (!viewer.eligible) return { key: 'voting.viewer.notEligible', text: viewer.problem ?? undefined };
  if (viewer.remaining === 0) return { key: c.voteRule === 'ALLOWANCE' ? (c.allowanceDaily ? 'voting.block.noneToday' : 'voting.block.none') : 'voting.viewer.thanks' };
  if (viewer.remaining !== null) return { key: c.allowanceDaily ? 'voting.viewer.leftToday' : 'voting.viewer.left', params: { count: viewer.remaining } };
  if (viewer.votedFor.length) return { key: 'voting.viewer.votedFor', params: { count: viewer.votedFor.length } };
  return { key: 'voting.viewer.can' };
}

/** The label over published totals; null when results are hidden. */
export function resultsLabel(results: Results): Msg | null {
  if (results.state === 'HIDDEN') return null;
  if (results.state === 'FINAL') return { key: 'voting.results.final', params: { when: results.publishedAt ?? '', count: results.total } };
  return { key: 'voting.results.provisional', params: { count: results.total } };
}

/** Share of the total for a bar, 0–100. Totals come only from the server. */
export function share(results: Results, candidateId: string): { votes: number; pct: number } | null {
  if (results.state === 'HIDDEN') return null;
  const votes = results.counts[candidateId] ?? 0;
  return { votes, pct: results.total > 0 ? Math.round((votes / results.total) * 100) : 0 };
}

export function shortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}
export function longDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}
