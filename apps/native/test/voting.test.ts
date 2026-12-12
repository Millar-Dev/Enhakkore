jest.mock('@/core/api', () => ({ client: { get: jest.fn(), post: jest.fn() } }));

import { filterCandidates, resultsLabel, sectionsFor, share, viewerLine, voteBlock, votingQuery, type Candidate, type Discovery, type Viewer } from '../src/features/voting/data';

const cand = (id: string, number: string, name: string, category: string | null = null): Candidate => ({ id, number, name, photo: null, bio: null, category, details: {} });
const people = [cand('a', '1', 'Amina Juma', 'Music'), cand('b', '12', 'Baraka Mushi', 'Dance'), cand('c', '7', 'Neema Said', 'Music')];
const viewer = (v: Partial<Viewer>): Viewer => ({ eligible: true, problem: null, votedFor: [], votesCast: 0, remaining: null, ...v });
const open = { phase: 'OPEN' as const, opensAt: '2026-12-01T09:00:00.000Z', allowanceDaily: false };

describe('voting helpers', () => {
  it('builds the list query with only valid filters', () => {
    expect(votingQuery('', '', '')).toBe('/voting');
    expect(votingQuery(' miss ', 'TZ', 'Music')).toBe('/voting?q=miss&country=TZ&category=Music');
    expect(votingQuery('', 'Tanzania', '')).toBe('/voting');
  });

  it('searches candidates by name, exact number (with #) and category', () => {
    expect(filterCandidates(people, '').length).toBe(3);
    expect(filterCandidates(people, 'neema').map((x) => x.id)).toEqual(['c']);
    expect(filterCandidates(people, '#12').map((x) => x.id)).toEqual(['b']);
    expect(filterCandidates(people, '1').map((x) => x.id)).toEqual(['a']); // number is exact, not "starts with"
    expect(filterCandidates(people, 'music').map((x) => x.id)).toEqual(['a', 'c']);
    expect(filterCandidates(people, 'zzz')).toEqual([]);
  });

  it('blocks votes by phase, eligibility and rule', () => {
    expect(voteBlock({ ...open, phase: 'UPCOMING', voteRule: 'ONE_PER_ACCOUNT' }, null, 'a')?.key).toBe('voting.block.upcoming');
    expect(voteBlock({ ...open, phase: 'PAUSED', voteRule: 'ONE_PER_ACCOUNT' }, null, 'a')?.key).toBe('voting.block.paused');
    expect(voteBlock({ ...open, phase: 'CLOSED', voteRule: 'ONE_PER_ACCOUNT' }, viewer({}), 'a')?.key).toBe('voting.block.closed');
    expect(voteBlock({ ...open, voteRule: 'ONE_PER_ACCOUNT' }, null, 'a')).toBeNull();
    const ineligible = voteBlock({ ...open, voteRule: 'ONE_PER_ACCOUNT' }, viewer({ eligible: false, problem: 'Only members in Kenya can vote.' }), 'a');
    expect(ineligible?.text).toBe('Only members in Kenya can vote.');
    expect(voteBlock({ ...open, voteRule: 'ONE_PER_ACCOUNT' }, viewer({ votesCast: 1, votedFor: ['b'] }), 'a')?.key).toBe('voting.block.votedOnce');
    expect(voteBlock({ ...open, voteRule: 'ONE_PER_CANDIDATE' }, viewer({ votesCast: 1, votedFor: ['b'] }), 'a')).toBeNull();
    expect(voteBlock({ ...open, voteRule: 'ONE_PER_CANDIDATE' }, viewer({ votesCast: 1, votedFor: ['b'] }), 'b')?.key).toBe('voting.block.votedCandidate');
    expect(voteBlock({ ...open, voteRule: 'ALLOWANCE', allowanceDaily: true }, viewer({ remaining: 0 }), 'a')?.key).toBe('voting.block.noneToday');
    expect(voteBlock({ ...open, voteRule: 'ALLOWANCE' }, viewer({ remaining: 0 }), 'a')?.key).toBe('voting.block.none');
    expect(voteBlock({ ...open, voteRule: 'ALLOWANCE' }, viewer({ remaining: 3 }), 'a')).toBeNull();
  });

  it('words the viewer line from the server state', () => {
    expect(viewerLine({ voteRule: 'ALLOWANCE', allowanceDaily: true }, viewer({ remaining: 2 }))).toEqual({ key: 'voting.viewer.leftToday', params: { count: 2 } });
    expect(viewerLine({ voteRule: 'ONE_PER_ACCOUNT', allowanceDaily: false }, viewer({ remaining: 0, votesCast: 1 })).key).toBe('voting.viewer.thanks');
    expect(viewerLine({ voteRule: 'ONE_PER_CANDIDATE', allowanceDaily: false }, viewer({ votedFor: ['a', 'b'] }))).toEqual({ key: 'voting.viewer.votedFor', params: { count: 2 } });
    expect(viewerLine({ voteRule: 'ONE_PER_CANDIDATE', allowanceDaily: false }, viewer({})).key).toBe('voting.viewer.can');
  });

  it('shows totals only when the server publishes them', () => {
    expect(resultsLabel({ state: 'HIDDEN', reason: 'Results are published after voting closes.' })).toBeNull();
    expect(share({ state: 'HIDDEN', reason: 'x' }, 'a')).toBeNull();
    const provisional = { state: 'PROVISIONAL' as const, counts: { a: 3, b: 1 }, total: 4 };
    expect(resultsLabel(provisional)).toEqual({ key: 'voting.results.provisional', params: { count: 4 } });
    expect(share(provisional, 'a')).toEqual({ votes: 3, pct: 75 });
    expect(share(provisional, 'c')).toEqual({ votes: 0, pct: 0 });
    expect(resultsLabel({ state: 'FINAL', counts: {}, total: 0, publishedAt: '2026-12-10T10:00:00.000Z' })?.key).toBe('voting.results.final');
    expect(share({ state: 'FINAL', counts: {}, total: 0 }, 'a')).toEqual({ votes: 0, pct: 0 });
  });

  it('builds list sections without empty ones', () => {
    const card = (slug: string) => ({ id: slug, slug, title: slug, summary: null, coverImage: null, organiserName: 'Org', category: 'Music', featured: false, country: null, opensAt: '', closesAt: '', phase: 'OPEN' as const, candidates: 2 });
    const d: Discovery = { featured: [], open: [card('x')], closingSoon: [card('x')], upcoming: [], completed: [card('y')], categories: [], total: 2 };
    expect(sectionsFor(undefined, 'all')).toEqual([]);
    expect(sectionsFor(d, 'all').map(([k]) => k)).toEqual(['open', 'completed']);
    expect(sectionsFor(d, 'closing').map(([k, l]) => [k, l.length])).toEqual([['closing', 1]]);
    expect(sectionsFor(d, 'upcoming')).toEqual([]);
  });
});
