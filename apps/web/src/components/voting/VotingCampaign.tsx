'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { readCache, writeCache } from '@/lib/cache';
import { useSession } from '@/lib/session';
import { PHASE_LABEL, PHASE_STYLE, shortDate } from './VotingDiscovery';

interface Candidate { id: string; number: string; name: string; photo: string | null; bio: string | null; category: string | null; details: Record<string, string> }
type Results =
  | { state: 'HIDDEN'; reason: string }
  | { state: 'PROVISIONAL' | 'FINAL'; counts: Record<string, number>; total: number; publishedAt?: string };
interface Viewer { eligible: boolean; problem: string | null; votedFor: string[]; votesCast: number; remaining: number | null }
export interface CampaignData {
  campaign: {
    id: string; slug: string; title: string; summary: string | null; description: string; rules: string; coverImage: string | null; organiserName: string; category: string;
    country: { code: string; name: string } | null; opensAt: string; closesAt: string; phase: 'UPCOMING' | 'OPEN' | 'PAUSED' | 'CLOSED';
    voteRule: string; allowance: number; allowanceDaily: boolean; ruleText: string; eligibility: string[]; resultsVisibility: string; disclaimer: string;
  };
  candidates: Candidate[];
  results: Results;
  viewer: Viewer | null;
}

const longDate = (iso: string) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Campaign page: rules first, fast candidate search, profile, confirm, and a vote only counts after the server says so. */
export function VotingCampaign({ slug, initial }: { slug: string; initial: CampaignData }) {
  const { status, user } = useSession();
  const cacheKey = `voting-c:${slug}:${user?.id ?? 'anon'}`;
  const [data, setData] = useState<CampaignData>(initial);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Candidate | null>(null);
  const [confirm, setConfirm] = useState<Candidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ name: string; number: string; at: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // The page arrives server-rendered; the viewer's own state loads in the background.
  useEffect(() => {
    if (status === 'loading') return;
    const seen = readCache<CampaignData>(cacheKey);
    if (seen && status === 'authenticated') setData(seen);
    void api.get<CampaignData>(`/voting/${slug}`).then((r) => { setData(r); writeCache(cacheKey, r); }).catch(() => undefined);
  }, [slug, status, cacheKey]);

  const c = data.campaign;
  const viewer = data.viewer;
  const term = search.trim().toLowerCase();
  const list = useMemo(() => (term ? data.candidates.filter((x) => x.name.toLowerCase().includes(term) || x.number.toLowerCase() === term.replace(/^#/, '') || (x.category ?? '').toLowerCase().includes(term)) : data.candidates), [data.candidates, term]);
  const counts = data.results.state === 'HIDDEN' ? null : data.results.counts;
  const total = data.results.state === 'HIDDEN' ? 0 : data.results.total;

  const voteBlock = (x: Candidate): string | null => {
    if (c.phase === 'UPCOMING') return `Voting opens ${longDate(c.opensAt)}.`;
    if (c.phase === 'PAUSED') return 'Voting is paused by the organiser.';
    if (c.phase === 'CLOSED') return 'Voting has closed.';
    if (!viewer) return null; // signed out: the button asks them to sign in
    if (!viewer.eligible) return viewer.problem;
    if (c.voteRule === 'ONE_PER_ACCOUNT' && viewer.votesCast > 0) return 'You have already voted in this campaign.';
    if (c.voteRule === 'ONE_PER_CANDIDATE' && viewer.votedFor.includes(x.id)) return 'You have already voted for this candidate.';
    if (c.voteRule === 'ALLOWANCE' && viewer.remaining === 0) return c.allowanceDaily ? 'You have used all your votes for today.' : 'You have used all your votes.';
    return null;
  };

  const startVote = (x: Candidate) => {
    if (status !== 'authenticated') { window.location.href = `/signin?next=${encodeURIComponent(`/voting/${slug}`)}`; return; }
    setError(null); setConfirm(x);
  };

  const submit = async () => {
    if (!confirm || busy) return;
    setBusy(true); setError(null);
    try {
      const r = await api.post<{ message: string; candidate: { name: string; number: string }; at: string; viewer: Viewer }>(`/voting/${slug}/vote`, { candidateId: confirm.id });
      const next = { ...data, viewer: r.viewer };
      setData(next); writeCache(cacheKey, next);
      setDone({ name: r.candidate.name, number: r.candidate.number, at: r.at });
      setConfirm(null); setOpen(null);
      // Refresh totals (if this campaign shows them) from the server, never from this device.
      void api.get<CampaignData>(`/voting/${slug}`).then((d) => { setData(d); writeCache(cacheKey, d); }).catch(() => undefined);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Your vote was not recorded. Check your connection and try again.');
    } finally { setBusy(false); }
  };

  const share = async () => {
    const url = `${window.location.origin}/voting/${slug}`;
    try {
      if (navigator.share) await navigator.share({ title: c.title, text: `Vote in ${c.title}`, url });
      else { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    } catch { /* cancelled */ }
  };

  return (
    <div data-testid="voting-campaign">
      <div className="relative aspect-[16/9] max-h-[52svh] w-full overflow-hidden bg-gradient-to-br from-[#111521] to-[#6b4f24]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {c.coverImage ? <img src={c.coverImage} alt="" className="h-full w-full object-cover" /> : <span aria-hidden className="grid h-full place-items-center text-7xl">🗳️</span>}
        <span className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-black/25" aria-hidden />
      </div>
      <div className="relative mx-auto -mt-6 max-w-3xl rounded-t-3xl bg-ds-surface-raised px-4 pb-28 pt-5 text-ds-ink sm:px-8">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-3 py-1 text-xs font-bold ${PHASE_STYLE[c.phase]}`} data-testid="voting-phase">{PHASE_LABEL[c.phase]}</span>
          <span className="rounded-full bg-ds-primary-soft px-3 py-1 text-xs font-bold text-ds-primary-strong">{c.category}</span>
          {c.country && <span className="rounded-full bg-ds-surface-sunken px-3 py-1 text-xs font-semibold text-ds-ink">{c.country.name}</span>}
          <button type="button" onClick={share} data-testid="voting-share" className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-full border border-ds-line px-3 text-[0.8rem] font-bold">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13" /></svg>
            {copied ? 'Link copied' : 'Share'}
          </button>
        </div>
        <h1 className="mt-3 text-[1.6rem] font-extrabold leading-tight tracking-tight">{c.title}</h1>
        <p className="mt-1 text-[0.88rem] text-ds-ink-muted">Organised by <strong className="text-ds-ink">{c.organiserName}</strong></p>
        {c.summary && <p className="mt-2 text-[0.96rem] leading-relaxed text-ds-ink">{c.summary}</p>}

        <dl className="mt-4 grid gap-2 rounded-2xl bg-ds-surface-sunken p-3.5 text-[0.88rem] sm:grid-cols-2">
          <div><dt className="text-[0.7rem] font-bold uppercase tracking-wide text-ds-ink-muted">Opens</dt><dd className="font-semibold">{longDate(c.opensAt)}</dd></div>
          <div><dt className="text-[0.7rem] font-bold uppercase tracking-wide text-ds-ink-muted">Closes</dt><dd className="font-semibold">{longDate(c.closesAt)}</dd></div>
          <div className="sm:col-span-2"><dt className="text-[0.7rem] font-bold uppercase tracking-wide text-ds-ink-muted">How voting works</dt><dd className="font-semibold" data-testid="voting-rule">{c.ruleText}</dd></div>
          <div className="sm:col-span-2"><dt className="text-[0.7rem] font-bold uppercase tracking-wide text-ds-ink-muted">Who can vote</dt><dd>{c.eligibility.join(' · ')}</dd></div>
        </dl>

        {viewer && c.phase === 'OPEN' && (
          <p className={`mt-3 rounded-xl px-3.5 py-2.5 text-[0.84rem] font-semibold ${viewer.eligible ? 'bg-ds-success-soft text-ds-success' : 'bg-ds-danger-soft text-ds-danger'}`} data-testid="voting-viewer">
            {!viewer.eligible ? viewer.problem
              : viewer.remaining === 0 ? (c.voteRule === 'ALLOWANCE' ? `You have used all your votes${c.allowanceDaily ? ' for today' : ''}.` : 'You have voted. Thank you!')
              : viewer.remaining !== null ? `You have ${viewer.remaining} vote${viewer.remaining === 1 ? '' : 's'} left${c.allowanceDaily ? ' today' : ''}.`
              : viewer.votedFor.length ? `You have voted for ${viewer.votedFor.length} candidate${viewer.votedFor.length === 1 ? '' : 's'}.` : 'You can vote in this campaign.'}
          </p>
        )}
        {status === 'anonymous' && c.phase === 'OPEN' && (
          <p className="mt-3 rounded-xl bg-ds-primary-soft px-3.5 py-2.5 text-[0.84rem] font-semibold text-ds-primary-strong"><Link href={`/signin?next=${encodeURIComponent(`/voting/${slug}`)}`} className="underline">Sign in</Link> to vote. One account per person.</p>
        )}

        <h2 className="mt-6 text-[1.08rem] font-extrabold">Candidates <span className="text-ds-ink-muted">({data.candidates.length})</span></h2>
        <label className="relative mt-2 block">
          <span className="sr-only">Search candidates</span>
          <svg className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ds-ink-muted" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or number" enterKeyHint="search" data-testid="voting-candidate-search" className="h-12 w-full rounded-full border border-ds-line bg-ds-surface-sunken pl-11 pr-4 text-[0.95rem] outline-none focus:border-ds-primary focus:bg-ds-surface-raised" />
        </label>

        {data.results.state !== 'HIDDEN' && (
          <p className="mt-3 rounded-xl bg-ds-ground px-3.5 py-2.5 text-[0.8rem] text-white" data-testid="voting-results-label">
            {data.results.state === 'FINAL' ? `Final results · verified and published ${shortDate(data.results.publishedAt!)}` : 'Provisional totals · counted by the server, not yet verified'} · {total} vote{total === 1 ? '' : 's'}
          </p>
        )}

        <ul className="mt-3 divide-y divide-ds-line" data-testid="voting-candidates">
          {list.map((x) => {
            const votes = counts ? counts[x.id] ?? 0 : null;
            const mine = viewer?.votedFor.includes(x.id);
            return (
              <li key={x.id}>
                <button type="button" onClick={() => setOpen(x)} data-testid="voting-candidate" className="flex w-full items-center gap-3 py-2.5 text-left">
                  <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-2xl bg-ds-surface-sunken">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {x.photo ? <img src={x.photo} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span aria-hidden className="grid h-full place-items-center text-xl font-extrabold text-ds-ink-muted">{x.name.slice(0, 1)}</span>}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.98rem] font-bold">{x.name}</span>
                    <span className="block truncate text-[0.78rem] text-ds-ink-muted">No. {x.number}{x.category ? ` · ${x.category}` : ''}{mine ? ' · ✓ Your vote' : ''}</span>
                    {votes !== null && total > 0 && (
                      <span className="mt-1 flex items-center gap-2"><span className="h-1.5 flex-1 overflow-hidden rounded-full bg-ds-surface-sunken"><span className="block h-full rounded-full bg-ds-primary" style={{ width: `${Math.round((votes / total) * 100)}%` }} /></span><span className="shrink-0 text-[0.72rem] font-bold text-ds-ink">{votes}</span></span>
                    )}
                  </span>
                  <svg className="shrink-0 text-ds-ink-faint" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>
                </button>
              </li>
            );
          })}
          {list.length === 0 && <li className="py-6 text-center text-[0.88rem] text-ds-ink-muted">No candidate matches “{search}”.</li>}
        </ul>

        {data.results.state === 'HIDDEN' && <p className="mt-3 text-[0.8rem] text-ds-ink-muted" data-testid="voting-results-hidden">🔒 {data.results.reason}</p>}

        <section className="mt-7">
          <h2 className="text-[1.02rem] font-extrabold">About this campaign</h2>
          <p className="mt-1.5 whitespace-pre-line text-[0.92rem] leading-relaxed text-ds-ink">{c.description}</p>
          <h2 className="mt-5 text-[1.02rem] font-extrabold">Rules</h2>
          <p className="mt-1.5 whitespace-pre-line text-[0.92rem] leading-relaxed text-ds-ink">{c.rules}</p>
          <h2 className="mt-5 text-[1.02rem] font-extrabold">How to vote</h2>
          <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-[0.92rem] text-ds-ink">
            <li>Sign in to your Enhakkore account.</li>
            <li>Find your candidate by name or number and open their profile.</li>
            <li>Tap Vote, check the name, and confirm.</li>
            <li>Your vote counts once you see the confirmation.</li>
          </ol>
          <p className="mt-5 rounded-xl bg-ds-surface-sunken px-3.5 py-3 text-[0.76rem] leading-relaxed text-ds-ink-muted" data-testid="voting-disclaimer">{c.disclaimer}</p>
        </section>
      </div>

      {open && !confirm && (
        <Sheet onClose={() => setOpen(null)} label={open.name}>
          <div className="flex items-center gap-3.5">
            <span className="h-20 w-20 shrink-0 overflow-hidden rounded-2xl bg-ds-surface-sunken">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {open.photo ? <img src={open.photo} alt="" className="h-full w-full object-cover" /> : <span aria-hidden className="grid h-full place-items-center text-3xl font-extrabold text-ds-ink-muted">{open.name.slice(0, 1)}</span>}
            </span>
            <div className="min-w-0">
              <p className="text-[0.74rem] font-bold uppercase tracking-wide text-ds-primary-strong">No. {open.number}{open.category ? ` · ${open.category}` : ''}</p>
              <h3 className="text-[1.25rem] font-extrabold leading-tight">{open.name}</h3>
            </div>
          </div>
          {open.bio && <p className="mt-3 whitespace-pre-line text-[0.92rem] leading-relaxed text-ds-ink">{open.bio}</p>}
          {Object.keys(open.details).length > 0 && (
            <dl className="mt-3 grid grid-cols-2 gap-2 text-[0.84rem]">{Object.entries(open.details).map(([k, v]) => <div key={k} className="rounded-xl bg-ds-surface-sunken p-2.5"><dt className="text-[0.7rem] font-bold text-ds-ink-muted">{k}</dt><dd className="font-semibold">{v}</dd></div>)}</dl>
          )}
          {(() => {
            const block = voteBlock(open);
            return block ? <p className="mt-4 rounded-xl bg-ds-surface-sunken px-3.5 py-3 text-center text-[0.86rem] font-semibold text-ds-ink" data-testid="voting-blocked">{block}</p>
              : <button type="button" onClick={() => startVote(open)} data-testid="voting-vote" className="mt-4 h-12 w-full rounded-full bg-gradient-to-r from-[#e3c891] to-[#b38a52] text-[1rem] font-extrabold text-white shadow-[0_10px_24px_-12px_rgba(212,176,122,0.9)]">{status === 'authenticated' ? `Vote for ${open.name}` : 'Sign in to vote'}</button>;
          })()}
        </Sheet>
      )}

      {confirm && (
        <Sheet onClose={() => !busy && setConfirm(null)} label="Confirm your vote">
          <h3 className="text-[1.15rem] font-extrabold">Confirm your vote</h3>
          <p className="mt-2 text-[0.94rem] text-ds-ink">You are voting for <strong className="text-ds-ink">{confirm.name}</strong> (No. {confirm.number}) in {c.title}.</p>
          <p className="mt-1 text-[0.82rem] text-ds-ink-muted">{c.ruleText} Votes cannot be changed once submitted.</p>
          {error && <p className="mt-3 rounded-xl bg-ds-danger-soft px-3.5 py-2.5 text-[0.84rem] font-semibold text-ds-danger" role="alert" data-testid="voting-error">{error}</p>}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setConfirm(null)} disabled={busy} className="h-12 rounded-full border border-ds-line font-bold">Cancel</button>
            <button type="button" onClick={submit} disabled={busy} data-testid="voting-confirm" className="h-12 rounded-full bg-ds-primary font-extrabold text-ds-primary-ink disabled:opacity-60">{busy ? 'Submitting…' : 'Confirm vote'}</button>
          </div>
        </Sheet>
      )}

      {done && (
        <Sheet onClose={() => setDone(null)} label="Vote submitted">
          <div className="text-center" data-testid="voting-done">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-ds-success-soft text-2xl text-ds-success" aria-hidden>✓</span>
            <h3 className="mt-3 text-[1.15rem] font-extrabold">Your vote has been successfully submitted.</h3>
            <p className="mt-1 text-[0.88rem] text-ds-ink-muted">{done.name} · No. {done.number} · {shortDate(done.at)}</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button type="button" onClick={share} className="h-11 rounded-full border border-ds-line font-bold">{copied ? 'Link copied' : 'Share campaign'}</button>
              <button type="button" onClick={() => setDone(null)} className="h-11 rounded-full bg-ds-primary font-bold text-ds-primary-ink">Done</button>
            </div>
          </div>
        </Sheet>
      )}
    </div>
  );
}

function Sheet({ children, onClose, label }: { children: React.ReactNode; onClose: () => void; label: string }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/45 sm:items-center" role="dialog" aria-modal="true" aria-label={label} onClick={onClose}>
      <div className="max-h-[88svh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-ds-surface-raised p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-ds-ink sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <span className="mx-auto mb-3 block h-1 w-10 rounded-full bg-ds-surface-sunken sm:hidden" aria-hidden />
        {children}
      </div>
    </div>
  );
}
