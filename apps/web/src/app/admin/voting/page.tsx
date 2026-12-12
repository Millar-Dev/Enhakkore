'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';
import { AutoText, CoverProgress, DayStrip, INK, Row, Sheet, Toggle, input, nice, pad, pill, shrink, textarea, ymd } from '@/components/ui/canvas';
import { askConfirm, askText } from '@/components/ui/AskSheet';
import { ApiError, api } from '@/lib/api';
import { readCache, writeCache } from '@/lib/cache';
import { uploadFile } from '@/lib/upload';

/* ------------------------------------------------------------------ types */

interface Row_ { id: string; slug: string; title: string; organiserName: string; category: string; status: string; phase: string; opensAt: string; closesAt: string; country: { name: string } | null; candidates: number; votes: number; verifiedAt: string | null; resultsPublishedAt: string | null; featured: boolean; coverImage?: string | null }
interface Candidate { id: string; number: string; name: string; photo: string | null; bio: string | null; category: string | null; details: Record<string, string>; status: string; sortOrder: number; votes: number }
interface Snapshot { counts: Record<string, number>; total: number; digest: string; at: string }
interface Campaign { id: string; slug: string; title: string; summary: string | null; description: string; rules: string; coverImage: string | null; organiserName: string; countryId: string | null; category: string; status: string; phase: string; opensAt: string; closesAt: string; voteRule: string; allowance: number; allowanceDaily: boolean; eligibleCountryId: string | null; minAge: number | null; resultsVisibility: string; verifiedAt: string | null; resultsPublishedAt: string | null; featured: boolean }
interface Detail { campaign: Campaign; candidates: Candidate[]; totals: { counted: number; voided: number; voters: number }; verified: Snapshot | null; published: Snapshot | null; changedSinceVerified: boolean; audit: { id: string; action: string; at: string; by: string; detail: any }[] }
interface Suspicious { groups: { kind: string; fingerprint: string; votes: number; accounts: number; voteIds: string[]; first: string; last: string }[]; newAccountVoters: number; note: string }
interface Country { id: string; code: string; name: string }

type Draft = {
  id?: string; title: string; summary: string; description: string; rules: string; coverImage: string; organiserName: string; countryId: string; category: string;
  openDate: string; openTime: string; closeDate: string; closeTime: string; voteRule: string; allowance: number; allowanceDaily: boolean; eligibleCountryId: string; minAge: number | null; resultsVisibility: string; featured: boolean;
};

/* --------------------------------------------------------------- helpers */

const CATEGORIES = ['Awards', 'Talent', 'Music', 'Sports', 'Beauty & Fashion', 'Business', 'Education', 'Community', 'Film & TV', 'Gaming'];
const RULES: { key: string; icon: string; title: string; text: string }[] = [
  { key: 'ONE_PER_ACCOUNT', icon: '☝️', title: 'One vote per account', text: 'Each member picks one candidate for the whole campaign.' },
  { key: 'ONE_PER_CANDIDATE', icon: '✅', title: 'One vote per candidate', text: 'Members can support several candidates, once each.' },
  { key: 'ALLOWANCE', icon: '🎟️', title: 'A set number of votes', text: 'Members get a number of votes to spend as they like.' },
];
const VIS: { key: string; icon: string; title: string; text: string }[] = [
  { key: 'AFTER_VERIFICATION', icon: '🔒', title: 'After verification', text: 'Totals stay hidden until you verify the count and publish final results.' },
  { key: 'HIDDEN_UNTIL_CLOSE', icon: '⏳', title: 'When voting closes', text: 'Provisional totals appear as soon as voting ends.' },
  { key: 'LIVE', icon: '📈', title: 'Live', text: 'Provisional totals are visible while voting is open.' },
];
const AGES: [number | null, string][] = [[null, 'Any age'], [13, '13+'], [16, '16+'], [18, '18+'], [21, '21+']];
const TIMES = ['00:00', '06:00', '08:00', '09:00', '12:00', '15:00', '18:00', '20:00', '21:00', '23:59'];
const LENGTHS: [number, string][] = [[1, '1 day'], [3, '3 days'], [7, '1 week'], [14, '2 weeks'], [30, '1 month']];

const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const toIso = (date: string, time: string) => new Date(`${date}T${time || '00:00'}`).toISOString();
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const whenLong = (date: string, time: string) => `${nice(date)} · ${time}`;
const plusDays = (date: string, days: number) => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + days); return ymd(d); };
const fail = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Check your connection and try again.');

function blankDraft(): Draft {
  const now = new Date();
  const open = ymd(now);
  return { title: '', summary: '', description: '', rules: '', coverImage: '', organiserName: '', countryId: '', category: 'Awards', openDate: open, openTime: hm(new Date(Math.ceil(now.getTime() / 900000) * 900000)), closeDate: plusDays(open, 7), closeTime: '21:00', voteRule: 'ONE_PER_ACCOUNT', allowance: 5, allowanceDaily: false, eligibleCountryId: '', minAge: null, resultsVisibility: 'AFTER_VERIFICATION', featured: false };
}
function draftOf(c: Campaign): Draft {
  const o = new Date(c.opensAt); const x = new Date(c.closesAt);
  return { id: c.id, title: c.title, summary: c.summary ?? '', description: c.description, rules: c.rules, coverImage: c.coverImage ?? '', organiserName: c.organiserName, countryId: c.countryId ?? '', category: c.category, openDate: ymd(o), openTime: hm(o), closeDate: ymd(x), closeTime: hm(x), voteRule: c.voteRule, allowance: c.allowance, allowanceDaily: c.allowanceDaily, eligibleCountryId: c.eligibleCountryId ?? '', minAge: c.minAge, resultsVisibility: c.resultsVisibility, featured: c.featured };
}

/** Shows this device's last copy at once; the live copy replaces it quietly. */
function useCached<T>(path: string | null) {
  const [data, setData] = useState<T | null>(() => (path ? readCache<T>(`adm:${path}`) : null));
  const [error, setError] = useState<string | null>(null);
  const live = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const id = ++live.current;
    try { const r = await api.get<T>(path); writeCache(`adm:${path}`, r); if (live.current === id) { setData(r); setError(null); } } catch (e) { if (live.current === id) setError(fail(e)); }
  }, [path]);
  useEffect(() => { if (path) { setData(readCache<T>(`adm:${path}`)); void reload(); } }, [path, reload]);
  return { data, error, reload, setData };
}

function useCountries() {
  const [list, setList] = useState<Country[]>(() => readCache<Country[]>('adm:countries') ?? []);
  useEffect(() => { void api.get<Country[]>('/public/countries').then((r) => { setList(r); writeCache('adm:countries', r); }).catch(() => undefined); }, []);
  return list;
}

function Toast({ text, tone }: { text: string; tone: 'ok' | 'bad' }) {
  return <div role="status" className={`fixed inset-x-4 bottom-24 z-[70] mx-auto max-w-md rounded-2xl px-4 py-3 text-center text-[0.88rem] font-semibold text-white shadow-xl md:bottom-8 ${tone === 'ok' ? 'bg-[#0b1f3a]' : 'bg-[#b42318]'}`} style={{ animation: 'hbIn .2s ease-out' }} data-testid="voting-admin-toast">{text}</div>;
}
function useToast() {
  const [t, setT] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = useCallback((text: string, tone: 'ok' | 'bad' = 'ok') => { setT({ text, tone }); clearTimeout(timer.current); timer.current = setTimeout(() => setT(null), 3200); }, []);
  return { node: t ? <Toast {...t} /> : null, show };
}

const STATUS_STYLE: Record<string, string> = { DRAFT: 'bg-[#f2f4f7] text-[#344054]', PUBLISHED: 'bg-[#e8f8ee] text-[#0b6b3a]', PAUSED: 'bg-[#fff4dc] text-[#8a5a00]', CLOSED: 'bg-[#eaf1ff] text-[#1d4ed8]', ARCHIVED: 'bg-[#eef0f4] text-[#667085]' };
const STATUS_LABEL: Record<string, string> = { DRAFT: 'Draft', PUBLISHED: 'Live', PAUSED: 'Paused', CLOSED: 'Closed', ARCHIVED: 'Archived' };
const Chip = ({ status }: { status: string }) => <span className={`shrink-0 rounded-full px-2.5 py-1 text-[0.7rem] font-bold ${STATUS_STYLE[status] ?? STATUS_STYLE.DRAFT}`}>{STATUS_LABEL[status] ?? status}</span>;

/* ------------------------------------------------------------------ page */

type View = { kind: 'list' } | { kind: 'edit'; draft: Draft } | { kind: 'manage'; id: string };

/** Voting Management: a gallery of campaigns, a creation canvas, and a manage screen that walks through each step. */
export default function VotingAdminPage() {
  const [view, setView] = useState<View>({ kind: 'list' });
  const toast = useToast();
  return (
    <AdminShell title="Voting campaigns" permission="voting.view">
      <style>{'@keyframes hbIn{from{opacity:0}to{opacity:1}}@keyframes vaRise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}'}</style>
      {view.kind === 'list' && <Gallery onNew={() => setView({ kind: 'edit', draft: blankDraft() })} onOpen={(id) => setView({ kind: 'manage', id })} />}
      {view.kind === 'edit' && <Canvas initial={view.draft} toast={toast.show} onCancel={() => setView(view.draft.id ? { kind: 'manage', id: view.draft.id } : { kind: 'list' })} onSaved={(id) => setView({ kind: 'manage', id })} />}
      {view.kind === 'manage' && <Manage id={view.id} toast={toast.show} onBack={() => setView({ kind: 'list' })} onEdit={(c) => setView({ kind: 'edit', draft: draftOf(c) })} />}
      {toast.node}
    </AdminShell>
  );
}

/* --------------------------------------------------------------- gallery */

function Gallery({ onNew, onOpen }: { onNew: () => void; onOpen: (id: string) => void }) {
  const { data, error } = useCached<{ items: Row_[] }>('/cc/voting');
  const [filter, setFilter] = useState<'all' | 'live' | 'draft' | 'closed'>('all');
  const items = (data?.items ?? []).filter((r) => filter === 'all' || (filter === 'live' ? ['PUBLISHED', 'PAUSED'].includes(r.status) : filter === 'draft' ? r.status === 'DRAFT' : ['CLOSED', 'ARCHIVED'].includes(r.status)));
  return (
    <div data-testid="voting-admin-gallery">
      <div className="flex flex-wrap items-center gap-2">
        {([['all', 'All'], ['live', 'Live'], ['draft', 'Drafts'], ['closed', 'Closed']] as const).map(([k, l]) => <button key={k} type="button" onClick={() => setFilter(k)} className={pill(filter === k)}>{l}</button>)}
      </div>
      <p className="mt-3 text-[0.82rem] text-[#667085]">Votes are counted by the server and can never be edited or deleted — only voided with a reason. Every step is recorded.</p>
      {error && !data && <p className="mt-4 rounded-2xl bg-[#fef3f2] p-4 text-sm text-[#b42318]">{error}</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <button type="button" onClick={onNew} data-testid="voting-admin-new" className="group flex min-h-[15rem] flex-col items-center justify-center rounded-[22px] border-2 border-dashed border-[#d0d5dd] bg-white p-6 text-center transition hover:border-[#ff2d78] active:scale-[0.99]">
          <span className="grid h-14 w-14 place-items-center rounded-full bg-gradient-to-br from-[#ff2d78] to-[#ff7a59] text-3xl text-white shadow-[0_12px_26px_-12px_rgba(255,45,120,0.9)] transition group-hover:scale-105">+</span>
          <span className={`mt-3 text-[1rem] font-bold ${INK}`}>New campaign</span>
          <span className="mt-1 text-[0.8rem] text-[#667085]">Awards, talent shows, community choice…</span>
        </button>
        {!data && [0, 1].map((i) => <div key={i} className="min-h-[15rem] animate-pulse rounded-[22px] bg-[#f2f4f7]" />)}
        {items.map((r, i) => (
          <button key={r.id} type="button" onClick={() => onOpen(r.id)} data-testid="voting-admin-row" style={{ animation: `vaRise .3s ${i * 0.04}s both ease-out` }} className="overflow-hidden rounded-[22px] bg-white text-left shadow-[0_12px_30px_-22px_rgba(16,24,40,0.6)] ring-1 ring-black/5 transition hover:-translate-y-0.5 active:scale-[0.99]">
            <div className="relative aspect-[16/8] bg-gradient-to-br from-[#0b1f3a] to-[#28456f]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {r.coverImage ? <img src={r.coverImage} alt="" className="h-full w-full object-cover" /> : <span className="grid h-full place-items-center text-5xl" aria-hidden>🗳️</span>}
              <span className="absolute left-3 top-3"><Chip status={r.status} /></span>
              {r.featured && <span className="absolute right-3 top-3 rounded-full bg-[#c9a24a] px-2.5 py-1 text-[0.7rem] font-bold text-[#0b1f3a]">★ Featured</span>}
            </div>
            <div className="p-4">
              <p className="text-[0.7rem] font-bold uppercase tracking-wide text-[#b8862b]">{r.category}{r.country ? ` · ${r.country.name}` : ' · Worldwide'}</p>
              <p className={`mt-0.5 line-clamp-2 text-[1rem] font-bold leading-snug ${INK}`}>{r.title}</p>
              <p className="mt-0.5 truncate text-[0.8rem] text-[#667085]">{r.organiserName}</p>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <Stat n={r.candidates} label="candidates" />
                <Stat n={r.votes} label="votes" />
                <span className="rounded-xl bg-[#f9fafb] px-1 py-1.5"><span className={`block text-[0.78rem] font-bold ${INK}`}>{r.resultsPublishedAt ? 'Published' : r.verifiedAt ? 'Verified' : r.phase === 'UPCOMING' ? 'Opens' : r.phase === 'CLOSED' ? 'Closed' : 'Closes'}</span><span className="block truncate text-[0.66rem] text-[#667085]">{r.resultsPublishedAt || r.verifiedAt ? 'results' : when(r.phase === 'UPCOMING' ? r.opensAt : r.closesAt)}</span></span>
              </div>
            </div>
          </button>
        ))}
      </div>
      {data && !items.length && filter !== 'all' && <p className="mt-6 text-center text-sm text-[#667085]">Nothing here yet.</p>}
    </div>
  );
}
const Stat = ({ n, label }: { n: number; label: string }) => <span className="rounded-xl bg-[#f9fafb] px-1 py-1.5"><span className={`block text-[1rem] font-extrabold leading-tight ${INK}`}>{n}</span><span className="block text-[0.66rem] text-[#667085]">{label}</span></span>;

/* ---------------------------------------------------------------- canvas */

type SheetKey = 'when' | 'rule' | 'who' | 'results' | 'story' | 'rules' | 'where' | 'category' | null;

function Canvas({ initial, onCancel, onSaved, toast }: { initial: Draft; onCancel: () => void; onSaved: (id: string) => void; toast: (t: string, tone?: 'ok' | 'bad') => void }) {
  const [d, setD] = useState<Draft>(initial);
  const [sheet, setSheet] = useState<SheetKey>(null);
  const [cover, setCover] = useState<{ progress: number; error: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const countries = useCountries();
  const fileRef = useRef<HTMLInputElement>(null);
  const lastFile = useRef<File | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const orgRef = useRef<HTMLTextAreaElement>(null);
  const sumRef = useRef<HTMLTextAreaElement>(null);
  const patch = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const cName = (id: string) => countries.find((c) => c.id === id)?.name;

  const upload = async (file: File) => {
    lastFile.current = file;
    setCover({ progress: 0, error: null });
    try {
      const done = await uploadFile('TRIP_IMAGE', await shrink(file), (p) => setCover({ progress: p, error: null }));
      if (!done.url) throw new Error('no url');
      patch({ coverImage: done.url }); setCover(null);
    } catch { setCover({ progress: 0, error: 'Upload failed.' }); }
  };

  const gap = (): [string, SheetKey | 'title' | 'org'] | null => {
    if (d.title.trim().length < 4) return ['Give the campaign a title.', 'title'];
    if (d.organiserName.trim().length < 2) return ['Who is organising it?', 'org'];
    if (d.description.trim().length < 20) return ['Tell voters what the campaign is about (a few sentences).', 'story'];
    if (d.rules.trim().length < 10) return ['Add the voting rules voters see before they vote.', 'rules'];
    if (new Date(toIso(d.closeDate, d.closeTime)) <= new Date(toIso(d.openDate, d.openTime))) return ['Voting must close after it opens.', 'when'];
    return null;
  };

  const save = async () => {
    const g = gap();
    if (g) { toast(g[0], 'bad'); if (g[1] === 'title') titleRef.current?.focus(); else if (g[1] === 'org') orgRef.current?.focus(); else setSheet(g[1]); return; }
    if (busy) return;
    setBusy(true);
    try {
      const body = { title: d.title, summary: d.summary, description: d.description, rules: d.rules, coverImage: d.coverImage, organiserName: d.organiserName, countryId: d.countryId, category: d.category, opensAt: toIso(d.openDate, d.openTime), closesAt: toIso(d.closeDate, d.closeTime), voteRule: d.voteRule, allowance: d.allowance, allowanceDaily: d.allowanceDaily, eligibleCountryId: d.eligibleCountryId, minAge: d.minAge, resultsVisibility: d.resultsVisibility, featured: d.featured };
      if (d.id) { await api.patch(`/cc/voting/${d.id}`, body); toast('Changes saved.'); onSaved(d.id); }
      else { const r = await api.post<{ id: string }>('/cc/voting', body); toast('Draft created — now add your candidates.'); onSaved(r.id); }
    } catch (e) { toast(fail(e), 'bad'); } finally { setBusy(false); }
  };

  const rule = RULES.find((r) => r.key === d.voteRule)!;
  const vis = VIS.find((v) => v.key === d.resultsVisibility)!;
  const days = Math.round((new Date(toIso(d.closeDate, d.closeTime)).getTime() - new Date(toIso(d.openDate, d.openTime)).getTime()) / 86400000);

  return (
    <div className="-mx-4 -mt-4 bg-white pb-28 md:mx-0 md:mt-0 md:overflow-hidden md:rounded-[22px] md:shadow-[0_20px_50px_-30px_rgba(16,24,40,0.5)]" data-testid="voting-admin-canvas">
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
      <button type="button" onClick={() => fileRef.current?.click()} data-testid="voting-admin-cover" className="relative block aspect-[16/8] w-full overflow-hidden bg-gradient-to-br from-[#0b1f3a] via-[#1d3b66] to-[#ff2d78]/70 text-left">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {d.coverImage ? <img src={d.coverImage} alt="" className="h-full w-full object-cover" /> : (
          <span className="grid h-full place-items-center text-center text-white"><span><span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-white/15 text-2xl backdrop-blur" aria-hidden>📷</span><span className="mt-2 block text-[0.9rem] font-semibold">Add a cover photo</span><span className="block text-[0.75rem] text-white/70">It shows on cards and share previews</span></span></span>
        )}
        {d.coverImage && <span className="absolute bottom-3 right-3 rounded-full bg-black/45 px-3 py-1.5 text-[0.75rem] font-semibold text-white backdrop-blur">Change photo</span>}
        {cover && <CoverProgress cover={cover} onRetry={() => lastFile.current && void upload(lastFile.current)} />}
      </button>

      <div className="mx-auto max-w-2xl px-5 pt-5">
        <button type="button" onClick={() => setSheet('category')} className="inline-flex h-8 items-center gap-1 rounded-full bg-[#f6efe0] px-3 text-[0.76rem] font-bold text-[#8a6420]">🏷️ {d.category} <span aria-hidden>▾</span></button>
        <AutoText refEl={titleRef} value={d.title} onChange={(v) => patch({ title: v })} placeholder="Campaign title" maxLength={160} ariaLabel="Title" testId="voting-admin-title" className={`mt-2 block w-full resize-none bg-transparent text-[1.7rem] font-extrabold leading-tight tracking-tight outline-none placeholder:text-[#c0c5cf] ${INK}`} />
        <div className="mt-1 flex items-start gap-1.5 text-[0.95rem] text-[#667085]"><span className="pt-[1px]">by</span>
          <AutoText refEl={orgRef} value={d.organiserName} onChange={(v) => patch({ organiserName: v })} placeholder="Organising institution" maxLength={160} ariaLabel="Organiser" testId="voting-admin-organiser" className={`block w-full resize-none bg-transparent font-semibold outline-none placeholder:text-[#c0c5cf] ${INK}`} />
        </div>
        <AutoText refEl={sumRef} value={d.summary} onChange={(v) => patch({ summary: v })} placeholder="One line for cards and share previews (optional)" maxLength={300} ariaLabel="Summary" testId="voting-admin-summary" className="mt-3 block w-full resize-none bg-transparent text-[1rem] leading-relaxed text-[#475467] outline-none placeholder:text-[#c0c5cf]" />

        <ul className="mt-4 divide-y divide-[#f2f4f7] border-y border-[#f2f4f7]">
          <Row icon="🗓️" title={`${whenLong(d.openDate, d.openTime)} → ${whenLong(d.closeDate, d.closeTime)}`} sub={days > 0 ? `Open for ${days} day${days === 1 ? '' : 's'}` : 'Closing time must be after opening'} onClick={() => setSheet('when')} testId="voting-admin-row-when" />
          <Row icon={rule.icon} title={d.voteRule === 'ALLOWANCE' ? `${d.allowance} votes ${d.allowanceDaily ? 'per day' : 'per member'}` : rule.title} sub={rule.text} onClick={() => setSheet('rule')} testId="voting-admin-row-rule" />
          <Row icon="🪪" title={[d.eligibleCountryId ? `Members in ${cName(d.eligibleCountryId) ?? '…'}` : 'Members anywhere', d.minAge ? `${d.minAge}+` : null].filter(Boolean).join(' · ')} sub="Who can vote — checked by the server" onClick={() => setSheet('who')} testId="voting-admin-row-who" />
          <Row icon={vis.icon} title={`Results: ${vis.title.toLowerCase()}`} sub={vis.text} onClick={() => setSheet('results')} testId="voting-admin-row-results" />
          <Row icon="📝" title={d.description ? d.description.split('\n')[0] : ''} empty="About this campaign" sub={d.description ? `${d.description.length} characters` : 'What voters should know'} onClick={() => setSheet('story')} badge={d.description.trim().length < 20 ? 'Needed' : undefined} testId="voting-admin-row-story" />
          <Row icon="📜" title={d.rules ? d.rules.split('\n')[0] : ''} empty="Voting rules" sub="Shown before anyone votes" onClick={() => setSheet('rules')} badge={d.rules.trim().length < 10 ? 'Needed' : undefined} testId="voting-admin-row-rules" />
          <Row icon="🌍" title={d.countryId ? `Listed in ${cName(d.countryId) ?? '…'}` : 'Listed worldwide'} sub="Where it appears in Explore → Voting" onClick={() => setSheet('where')} />
        </ul>
        <div className="py-2"><Toggle on={d.featured} onChange={(v) => patch({ featured: v })} label="★ Feature it" hint="Shown first in Explore → Voting" /></div>
        <p className="mt-2 rounded-2xl bg-[#f9fafb] px-4 py-3 text-[0.78rem] leading-relaxed text-[#667085]">The voting rule and who can vote lock once the first vote is cast. Don’t present the campaign as an official or legally binding election unless the organiser has that authority.</p>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[#f2f4f7] bg-white/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur md:sticky">
        <div className="mx-auto flex max-w-2xl gap-2">
          <button type="button" onClick={onCancel} className="h-12 rounded-full px-5 text-[0.92rem] font-semibold text-[#344054] hover:bg-[#f2f4f7]">Cancel</button>
          <button type="button" onClick={save} disabled={busy} data-testid="voting-admin-save" className="h-12 flex-1 rounded-full bg-gradient-to-r from-[#ff2d78] to-[#ff5c8f] text-[0.98rem] font-bold text-white shadow-[0_12px_26px_-12px_rgba(255,45,120,0.9)] transition active:scale-[0.98] disabled:opacity-60">{busy ? 'Saving…' : d.id ? 'Save changes' : 'Create draft'}</button>
        </div>
      </div>

      {sheet === 'when' && <WhenSheet d={d} patch={patch} onClose={() => setSheet(null)} />}
      {sheet === 'rule' && (
        <Sheet title="How voting works" onClose={() => setSheet(null)}>
          <Choices value={d.voteRule} options={RULES} onPick={(k) => patch({ voteRule: k })} testId="voting-admin-rule" />
          {d.voteRule === 'ALLOWANCE' && (
            <div className="mt-4 rounded-2xl bg-[#f9fafb] p-4">
              <p className={`text-[0.88rem] font-semibold ${INK}`}>Votes per member</p>
              <div className="mt-2 flex items-center gap-3">
                <button type="button" onClick={() => patch({ allowance: Math.max(1, d.allowance - 1) })} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-xl shadow-sm ring-1 ring-black/5" aria-label="Fewer">−</button>
                <span className={`min-w-[3rem] text-center text-[1.6rem] font-extrabold ${INK}`}>{d.allowance}</span>
                <button type="button" onClick={() => patch({ allowance: Math.min(100, d.allowance + 1) })} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-xl shadow-sm ring-1 ring-black/5" aria-label="More">+</button>
                <div className="ml-auto flex gap-1.5">{[3, 5, 10].map((n) => <button key={n} type="button" onClick={() => patch({ allowance: n })} className={pill(d.allowance === n)}>{n}</button>)}</div>
              </div>
              <div className="mt-2"><Toggle on={d.allowanceDaily} onChange={(v) => patch({ allowanceDaily: v })} label="Refill every day" hint="Members get a fresh set of votes each day (UTC)" /></div>
            </div>
          )}
        </Sheet>
      )}
      {sheet === 'who' && (
        <Sheet title="Who can vote" onClose={() => setSheet(null)}>
          <p className="text-[0.82rem] text-[#667085]">A signed-in account is always required. The member’s profile country and date of birth decide eligibility.</p>
          <p className={`mt-4 text-[0.88rem] font-semibold ${INK}`}>Age</p>
          <div className="mt-2 flex flex-wrap gap-1.5">{AGES.map(([v, l]) => <button key={l} type="button" onClick={() => patch({ minAge: v })} className={pill(d.minAge === v)}>{l}</button>)}</div>
          <p className={`mt-5 text-[0.88rem] font-semibold ${INK}`}>Country</p>
          <CountryPicker countries={countries} value={d.eligibleCountryId} onPick={(id) => patch({ eligibleCountryId: id })} anyLabel="Members anywhere" />
        </Sheet>
      )}
      {sheet === 'results' && <Sheet title="When results show" onClose={() => setSheet(null)}><Choices value={d.resultsVisibility} options={VIS} onPick={(k) => patch({ resultsVisibility: k })} testId="voting-admin-vis" /><p className="mt-3 text-[0.78rem] text-[#667085]">Final results always come from the verified count, whatever you choose here.</p></Sheet>}
      {sheet === 'story' && <TextSheet title="About this campaign" value={d.description} min={20} max={8000} placeholder="What is this campaign, why it matters, how nominees were chosen…" onChange={(v) => patch({ description: v })} onClose={() => setSheet(null)} testId="voting-admin-description" />}
      {sheet === 'rules' && <TextSheet title="Voting rules" value={d.rules} min={10} max={8000} placeholder="e.g. One vote per account. Votes from fake or duplicate accounts are voided. Results are verified before they are published." onChange={(v) => patch({ rules: v })} onClose={() => setSheet(null)} testId="voting-admin-rules" />}
      {sheet === 'where' && <Sheet title="Where it’s listed" onClose={() => setSheet(null)}><CountryPicker countries={countries} value={d.countryId} onPick={(id) => patch({ countryId: id })} anyLabel="Worldwide" /></Sheet>}
      {sheet === 'category' && (
        <Sheet title="Category" onClose={() => setSheet(null)}>
          <div className="flex flex-wrap gap-1.5">{[...new Set([...CATEGORIES, d.category])].map((c) => <button key={c} type="button" onClick={() => patch({ category: c })} className={pill(d.category === c)}>{c}</button>)}</div>
          <input className={`${input} mt-4`} placeholder="Or type your own" maxLength={60} onKeyDown={(e) => { if (e.key === 'Enter' && e.currentTarget.value.trim().length >= 2) { patch({ category: e.currentTarget.value.trim() }); e.currentTarget.value = ''; } }} onBlur={(e) => { if (e.currentTarget.value.trim().length >= 2) patch({ category: e.currentTarget.value.trim() }); }} />
        </Sheet>
      )}
    </div>
  );
}

function Choices({ value, options, onPick, testId }: { value: string; options: { key: string; icon: string; title: string; text: string }[]; onPick: (k: string) => void; testId: string }) {
  return (
    <div className="grid gap-2" role="radiogroup">
      {options.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={value === o.key} onClick={() => onPick(o.key)} data-testid={`${testId}-${o.key}`} className={`flex items-start gap-3 rounded-2xl p-4 text-left ring-1 transition active:scale-[0.99] ${value === o.key ? 'bg-[#0b1f3a] text-white ring-[#0b1f3a]' : 'bg-white ring-[#eaecf0] hover:ring-[#98a2b3]'}`}>
          <span className="text-2xl" aria-hidden>{o.icon}</span>
          <span className="min-w-0 flex-1"><span className="block text-[0.95rem] font-bold">{o.title}</span><span className={`mt-0.5 block text-[0.8rem] ${value === o.key ? 'text-white/75' : 'text-[#667085]'}`}>{o.text}</span></span>
          <span className={`mt-1 grid h-5 w-5 shrink-0 place-items-center rounded-full ring-2 ${value === o.key ? 'bg-[#ff2d78] ring-[#ff2d78]' : 'ring-[#d0d5dd]'}`} aria-hidden>{value === o.key && <span className="h-2 w-2 rounded-full bg-white" />}</span>
        </button>
      ))}
    </div>
  );
}

function CountryPicker({ countries, value, onPick, anyLabel }: { countries: Country[]; value: string; onPick: (id: string) => void; anyLabel: string }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return (t ? countries.filter((c) => c.name.toLowerCase().includes(t) || c.code.toLowerCase() === t) : countries).slice(0, 40); }, [countries, q]);
  const chosen = countries.find((c) => c.id === value);
  return (
    <div className="mt-2">
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={() => onPick('')} className={pill(!value)}>🌍 {anyLabel}</button>
        {chosen && <button type="button" className={pill(true)}>{chosen.name}</button>}
      </div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search countries" className={`${input} mt-3`} enterKeyHint="search" />
      <div className="mt-2 flex flex-wrap gap-1.5">{shown.filter((c) => c.id !== value).map((c) => <button key={c.id} type="button" onClick={() => onPick(c.id)} className={pill(false)}>{c.name}</button>)}</div>
    </div>
  );
}

function TextSheet({ title, value, onChange, onClose, placeholder, min, max, testId }: { title: string; value: string; onChange: (v: string) => void; onClose: () => void; placeholder: string; min: number; max: number; testId: string }) {
  const n = value.trim().length;
  return (
    <Sheet title={title} onClose={onClose}>
      <textarea autoFocus value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} maxLength={max} data-testid={testId} className={`${textarea} min-h-[14rem] text-[0.98rem] leading-relaxed`} />
      <p className={`mt-1.5 text-right text-[0.75rem] ${n < min ? 'text-[#b54708]' : 'text-[#98a2b3]'}`}>{n < min ? `${min - n} more characters needed` : `${value.length} / ${max}`}</p>
    </Sheet>
  );
}

function WhenSheet({ d, patch, onClose }: { d: Draft; patch: (p: Partial<Draft>) => void; onClose: () => void }) {
  const [side, setSide] = useState<'open' | 'close'>('open');
  const date = side === 'open' ? d.openDate : d.closeDate;
  const time = side === 'open' ? d.openTime : d.closeTime;
  const setDate = (v: string) => patch(side === 'open' ? { openDate: v, ...(v >= d.closeDate ? { closeDate: plusDays(v, 7) } : {}) } : { closeDate: v });
  const setTime = (v: string) => patch(side === 'open' ? { openTime: v } : { closeTime: v });
  return (
    <Sheet title="When voting runs" onClose={onClose}>
      <div className="grid grid-cols-2 gap-2">
        {(['open', 'close'] as const).map((k) => (
          <button key={k} type="button" onClick={() => setSide(k)} className={`rounded-2xl p-3 text-left ring-1 transition ${side === k ? 'bg-[#0b1f3a] text-white ring-[#0b1f3a]' : 'bg-white ring-[#eaecf0]'}`}>
            <span className={`block text-[0.7rem] font-bold uppercase tracking-wide ${side === k ? 'text-white/70' : 'text-[#98a2b3]'}`}>{k === 'open' ? 'Opens' : 'Closes'}</span>
            <span className="block text-[0.92rem] font-bold">{nice(k === 'open' ? d.openDate : d.closeDate)}</span>
            <span className={`block text-[0.8rem] ${side === k ? 'text-white/80' : 'text-[#667085]'}`}>{k === 'open' ? d.openTime : d.closeTime}</span>
          </button>
        ))}
      </div>
      <p className={`mt-4 text-[0.85rem] font-semibold ${INK}`}>Run for</p>
      <div className="mt-2 flex flex-wrap gap-1.5">{LENGTHS.map(([n, l]) => <button key={n} type="button" onClick={() => patch({ closeDate: plusDays(d.openDate, n), closeTime: d.openTime })} className={pill(d.closeDate === plusDays(d.openDate, n) && d.closeTime === d.openTime)}>{l}</button>)}</div>
      {side === 'open' && <button type="button" onClick={() => { const n = new Date(); patch({ openDate: ymd(n), openTime: hm(n) }); }} className={`${pill(false)} mt-4`}>⚡ Start right away</button>}
      <p className={`mt-4 text-[0.85rem] font-semibold ${INK}`}>Day</p>
      <div className="mt-2"><DayStrip value={date} onPick={setDate} from={side === 'close' ? d.openDate : undefined} label={side === 'open' ? 'Opening day' : 'Closing day'} /></div>
      <p className={`mt-4 text-[0.85rem] font-semibold ${INK}`}>Time</p>
      <div className="mt-2 flex flex-wrap gap-1.5">{[...new Set([...TIMES, time])].sort().map((t) => <button key={t} type="button" onClick={() => setTime(t)} className={pill(time === t)}>{t}</button>)}</div>
      <label className="mt-3 flex items-center gap-2 text-[0.8rem] text-[#667085]">Exact time <input type="time" value={time} onChange={(e) => e.target.value && setTime(e.target.value)} className="h-10 rounded-xl border border-[#e4e7ec] px-2 text-[0.9rem] text-[#101828]" /></label>
      <p className="mt-3 text-[0.75rem] text-[#98a2b3]">Times are in your device’s time zone.</p>
    </Sheet>
  );
}

/* ---------------------------------------------------------------- manage */

const STEPS = [['DRAFT', 'Draft'], ['PUBLISHED', 'Live'], ['CLOSED', 'Closed'], ['VERIFIED', 'Verified'], ['FINAL', 'Results out']] as const;

function Manage({ id, onBack, onEdit, toast }: { id: string; onBack: () => void; onEdit: (c: Campaign) => void; toast: (t: string, tone?: 'ok' | 'bad') => void }) {
  const { data, error, reload } = useCached<Detail>(`/cc/voting/${id}`);
  const [cand, setCand] = useState<Candidate | 'new' | null>(null);
  const [sus, setSus] = useState<Suspicious | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'candidates' | 'results' | 'activity'>('candidates');

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); toast(ok); await reload(); } catch (e) { toast(fail(e), 'bad'); } finally { setBusy(false); }
  };
  if (!data) return error ? <p className="rounded-2xl bg-[#fef3f2] p-4 text-sm text-[#b42318]">{error}</p> : <div className="h-72 animate-pulse rounded-[22px] bg-[#f2f4f7]" />;

  const c = data.campaign;
  const step = c.resultsPublishedAt ? 4 : c.verifiedAt ? 3 : c.phase === 'CLOSED' || c.status === 'CLOSED' ? 2 : c.status === 'DRAFT' ? 0 : 1;
  const status = async (action: string, q: string, ok: string) => { if (await askConfirm(q)) await run(() => api.post(`/cc/voting/${id}/status`, { action }), ok); };
  const active = data.candidates.filter((x) => x.status === 'ACTIVE').length;
  const next: { label: string; hint: string; go: () => void; disabled?: boolean; testId: string } | null =
    c.status === 'ARCHIVED' ? null
    : step === 0 ? { label: 'Publish campaign', hint: active < 2 ? `Add ${2 - active} more candidate${2 - active === 1 ? '' : 's'} first.` : 'It appears in Explore → Voting; members can vote from the opening time.', disabled: active < 2, testId: 'voting-admin-publish', go: () => status('publish', `Publish “${c.title}”? It appears in Explore → Voting and members can vote from the opening time.`, 'Campaign is live.') }
    : step === 1 ? { label: 'Close voting now', hint: `Voting closes on its own ${when(c.closesAt)}.`, testId: 'voting-admin-close', go: () => status('close', 'Close voting now? This cannot be undone — no further votes are accepted.', 'Voting closed.') }
    : step === 2 || data.changedSinceVerified ? { label: data.changedSinceVerified ? 'Verify again' : 'Verify the count', hint: data.changedSinceVerified ? 'Votes changed since the last verification.' : 'Review suspicious activity first, then take a sealed snapshot of every counted vote.', testId: 'voting-admin-verify', go: async () => { if (await askConfirm('Verify the count? This takes a sealed snapshot of every counted vote.')) await run(() => api.post(`/cc/voting/${id}/verify`), 'Count verified.'); } }
    : step === 3 ? { label: 'Publish final results', hint: `${data.verified?.total ?? 0} verified votes. Once published, votes are final.`, testId: 'voting-admin-results', go: async () => { if (await askConfirm('Publish the final results? They become public and votes can no longer change.')) await run(() => api.post(`/cc/voting/${id}/publish-results`), 'Final results published.'); } }
    : null;

  const share = async () => { const url = `${window.location.origin}/voting/${c.slug}`; try { await navigator.clipboard.writeText(url); toast('Link copied.'); } catch { toast(url); } };
  const voidVotes = async (voteIds: string[]) => {
    const reason = await askText(`Void ${voteIds.length} vote(s)? They stay on record but stop counting. Why? (saved in the audit trail)`);
    if (!reason) return;
    await run(async () => { await api.post(`/cc/voting/${id}/votes/void`, { voteIds, reason }); setSus(await api.get<Suspicious>(`/cc/voting/${id}/suspicious`)); }, 'Votes voided and recorded.');
  };
  const total = data.totals.counted;
  const ranked = [...data.candidates].sort((a, b) => b.votes - a.votes);
  const nameOf = (cid: string) => data.candidates.find((x) => x.id === cid)?.name ?? 'Candidate';

  return (
    <div data-testid="voting-admin-detail" className="-mx-4 -mt-4 md:mx-0 md:mt-0">
      <div className="relative overflow-hidden bg-[#0b1f3a] text-white md:rounded-[22px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {c.coverImage && <img src={c.coverImage} alt="" className="absolute inset-0 h-full w-full object-cover opacity-40" />}
        <span className="absolute inset-0 bg-gradient-to-t from-[#0b1f3a] via-[#0b1f3a]/70 to-transparent" aria-hidden />
        <div className="relative px-5 pb-5 pt-4">
          <div className="flex items-center gap-2">
            <button type="button" onClick={onBack} className="grid h-10 w-10 place-items-center rounded-full bg-white/15 backdrop-blur" aria-label="All campaigns">←</button>
            <Chip status={c.status} />
            <span className="ml-auto flex gap-1.5">
              {c.status !== 'DRAFT' && <Link href={`/voting/${c.slug}`} target="_blank" className="inline-flex h-10 items-center rounded-full bg-white/15 px-3.5 text-[0.8rem] font-semibold backdrop-blur">View ↗</Link>}
              {c.status !== 'DRAFT' && <button type="button" onClick={share} className="inline-flex h-10 items-center rounded-full bg-white/15 px-3.5 text-[0.8rem] font-semibold backdrop-blur">Copy link</button>}
              {c.status !== 'ARCHIVED' && !c.resultsPublishedAt && <button type="button" onClick={() => onEdit(c)} data-testid="voting-admin-edit" className="inline-flex h-10 items-center rounded-full bg-white px-3.5 text-[0.8rem] font-bold text-[#0b1f3a]">Edit</button>}
            </span>
          </div>
          <p className="mt-8 text-[0.72rem] font-bold uppercase tracking-wide text-[#e4c77f]">{c.category} · {c.organiserName}</p>
          <h2 className="mt-1 text-[1.6rem] font-extrabold leading-tight">{c.title}</h2>
          <p className="mt-1 text-[0.82rem] text-white/70">{when(c.opensAt)} → {when(c.closesAt)}</p>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {[[total, 'counted'], [data.totals.voters, 'voters'], [data.totals.voided, 'voided']].map(([n, l]) => <div key={l} className="rounded-2xl bg-white/10 px-2 py-2.5 text-center backdrop-blur"><p className="text-[1.35rem] font-extrabold leading-none">{n}</p><p className="mt-1 text-[0.7rem] text-white/70">{String(l) === 'counted' ? 'counted votes' : l}</p></div>)}
          </div>
        </div>
      </div>

      <div className="px-4 md:px-0">
        <ol className="no-scrollbar mt-4 flex gap-1 overflow-x-auto" aria-label="Progress">
          {STEPS.map(([k, l], i) => (
            <li key={k} className="flex min-w-[4.5rem] flex-1 flex-col items-center gap-1.5">
              <span className={`h-1.5 w-full rounded-full ${i <= step ? 'bg-gradient-to-r from-[#ff2d78] to-[#ff7a59]' : 'bg-[#eaecf0]'}`} />
              <span className={`text-[0.7rem] font-semibold ${i === step ? 'text-[#ff2d78]' : i < step ? INK : 'text-[#98a2b3]'}`}>{l}</span>
            </li>
          ))}
        </ol>

        {next && (
          <div className="mt-4 rounded-[22px] bg-white p-4 shadow-[0_12px_30px_-22px_rgba(16,24,40,0.6)] ring-1 ring-black/5" style={{ animation: 'vaRise .3s ease-out' }}>
            <p className="text-[0.7rem] font-bold uppercase tracking-wide text-[#98a2b3]">Next step</p>
            <p className="mt-1 text-[0.85rem] text-[#475467]">{next.hint}</p>
            <button type="button" onClick={next.go} disabled={busy || next.disabled} data-testid={next.testId} className="mt-3 h-12 w-full rounded-full bg-gradient-to-r from-[#ff2d78] to-[#ff5c8f] text-[0.98rem] font-bold text-white shadow-[0_12px_26px_-12px_rgba(255,45,120,0.9)] transition active:scale-[0.98] disabled:opacity-50">{busy ? 'Working…' : next.label}</button>
          </div>
        )}
        <div className="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto pb-1">
          {c.status === 'PUBLISHED' && <button type="button" className={pill(false)} onClick={() => status('pause', 'Pause voting? Members cannot vote until you resume.', 'Voting paused.')}>⏸ Pause</button>}
          {c.status === 'PAUSED' && <button type="button" className={pill(false)} onClick={() => status('resume', 'Resume voting?', 'Voting resumed.')}>▶ Resume</button>}
          {c.status === 'PAUSED' && <button type="button" className={pill(false)} onClick={() => status('close', 'Close voting now? This cannot be undone.', 'Voting closed.')}>⏹ Close now</button>}
          {c.status !== 'DRAFT' && <button type="button" className={pill(false)} data-testid="voting-admin-suspicious" onClick={async () => { try { setSus(await api.get<Suspicious>(`/cc/voting/${id}/suspicious`)); } catch (e) { toast(fail(e), 'bad'); } }}>🛡️ Review activity</button>}
          {['DRAFT', 'CLOSED'].includes(c.status) && <button type="button" className={pill(false)} onClick={() => status('archive', 'Archive this campaign? It is kept with all its records but hidden.', 'Archived.')}>🗄 Archive</button>}
        </div>

        <div className="mt-5 flex gap-5 border-b border-[#eaecf0]" role="tablist">
          {([['candidates', `Candidates · ${data.candidates.length}`], ['results', 'Results'], ['activity', 'Audit trail']] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px h-10 border-b-2 text-[0.88rem] font-bold ${tab === k ? 'border-[#ff2d78] text-[#101828]' : 'border-transparent text-[#667085]'}`}>{l}</button>
          ))}
        </div>

        {tab === 'candidates' && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {c.phase !== 'CLOSED' && !c.resultsPublishedAt && (
              <button type="button" onClick={() => setCand('new')} data-testid="voting-admin-add-candidate" className="flex min-h-[11rem] flex-col items-center justify-center rounded-[20px] border-2 border-dashed border-[#d0d5dd] p-4 text-center transition hover:border-[#ff2d78] active:scale-[0.98]">
                <span className="grid h-12 w-12 place-items-center rounded-full bg-[#fff0f5] text-2xl text-[#ff2d78]">+</span>
                <span className={`mt-2 text-[0.88rem] font-bold ${INK}`}>Add candidate</span>
              </button>
            )}
            {data.candidates.map((x, i) => (
              <button key={x.id} type="button" onClick={() => setCand(x)} data-testid="voting-admin-candidate" style={{ animation: `vaRise .28s ${i * 0.03}s both ease-out` }} className={`relative overflow-hidden rounded-[20px] bg-white p-3 text-left shadow-[0_10px_24px_-20px_rgba(16,24,40,0.7)] ring-1 ring-black/5 transition hover:-translate-y-0.5 active:scale-[0.98] ${x.status === 'WITHDRAWN' ? 'opacity-55' : ''}`}>
                <span className="relative mx-auto block aspect-square w-full overflow-hidden rounded-2xl bg-gradient-to-br from-[#f2f4f7] to-[#e4e7ec]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {x.photo ? <img src={x.photo} alt="" className="h-full w-full object-cover" /> : <span className="grid h-full place-items-center text-4xl font-extrabold text-[#98a2b3]">{x.name.slice(0, 1)}</span>}
                  <span className="absolute left-2 top-2 rounded-full bg-[#0b1f3a] px-2 py-0.5 text-[0.7rem] font-bold text-white">#{x.number}</span>
                  {x.status === 'WITHDRAWN' && <span className="absolute inset-x-2 bottom-2 rounded-full bg-white/90 py-0.5 text-center text-[0.68rem] font-bold text-[#b42318]">Withdrawn</span>}
                </span>
                <span className={`mt-2 block truncate text-[0.9rem] font-bold ${INK}`}>{x.name}</span>
                <span className="block truncate text-[0.72rem] text-[#667085]">{x.category || 'No category'} · {x.votes} vote{x.votes === 1 ? '' : 's'}</span>
              </button>
            ))}
          </div>
        )}

        {tab === 'results' && (
          <div className="mt-4 space-y-2.5">
            <p className="text-[0.8rem] text-[#667085]">Counted from stored votes only · public visibility: {VIS.find((v) => v.key === c.resultsVisibility)?.title.toLowerCase()}.</p>
            {data.verified && <p className="rounded-2xl bg-[#ecfdf3] px-4 py-2.5 text-[0.84rem] font-semibold text-[#067647]">✅ Verified {when(data.verified.at)} · {data.verified.total} votes{c.resultsPublishedAt ? ` · published ${when(c.resultsPublishedAt)}` : ''}</p>}
            {data.changedSinceVerified && <p className="rounded-2xl bg-[#fef3f2] px-4 py-2.5 text-[0.84rem] font-semibold text-[#b42318]">Votes changed after verification — verify again before publishing.</p>}
            {ranked.map((x, i) => (
              <div key={x.id} className="flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-black/5">
                <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-[0.8rem] font-extrabold ${i === 0 && x.votes > 0 ? 'bg-[#c9a24a] text-[#0b1f3a]' : 'bg-[#f2f4f7] text-[#475467]'}`}>{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-[0.9rem] font-bold ${INK}`}>{x.name} <span className="font-normal text-[#98a2b3]">#{x.number}</span></span>
                  <span className="mt-1 block h-2 overflow-hidden rounded-full bg-[#f2f4f7]"><span className="block h-full rounded-full bg-gradient-to-r from-[#ff2d78] to-[#ff7a59] transition-all duration-700" style={{ width: `${total ? (x.votes / total) * 100 : 0}%` }} /></span>
                </span>
                <span className={`w-12 shrink-0 text-right text-[0.95rem] font-extrabold ${INK}`}>{x.votes}</span>
              </div>
            ))}
          </div>
        )}

        {tab === 'activity' && (
          <ol className="mt-4 border-l-2 border-[#eaecf0] pl-4">
            {data.audit.map((a) => (
              <li key={a.id} className="relative pb-4">
                <span className="absolute -left-[1.45rem] top-1 h-3 w-3 rounded-full bg-white ring-2 ring-[#ff2d78]" aria-hidden />
                <p className={`text-[0.86rem] font-semibold ${INK}`}>{a.action.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (m) => m.toUpperCase())}</p>
                <p className="text-[0.75rem] text-[#667085]">{a.by} · {when(a.at)}</p>
                {a.detail?.reason && <p className="mt-1 rounded-xl bg-[#f9fafb] px-3 py-1.5 text-[0.78rem] text-[#475467]">“{a.detail.reason}”</p>}
                {a.action.startsWith('RESULTS_') && a.detail?.counts && <p className="mt-1 text-[0.75rem] text-[#475467]">{a.detail.total} votes · {Object.entries(a.detail.counts).map(([k, v]) => `${nameOf(k)} ${v}`).join(' · ')}</p>}
              </li>
            ))}
          </ol>
        )}
      </div>

      {cand && <CandidateSheet campaignId={id} candidate={cand === 'new' ? null : cand} nextNumber={String(Math.max(0, ...data.candidates.map((x) => Number(x.number) || 0)) + 1)} categories={[...new Set(data.candidates.map((x) => x.category).filter(Boolean) as string[])]} locked={!!c.resultsPublishedAt} toast={toast} onClose={() => setCand(null)} onSaved={async () => { setCand(null); await reload(); }} />}

      {sus && (
        <Sheet title="Suspicious activity" onClose={() => setSus(null)}>
          <p className="text-[0.8rem] text-[#667085]">{sus.note} Nothing is voided automatically.</p>
          <div className="mt-3 rounded-2xl bg-[#f9fafb] p-3 text-[0.86rem]"><strong>{sus.newAccountVoters}</strong> voter(s) cast their first vote within a day of signing up.</div>
          {!sus.groups.length && <p className="mt-4 text-center text-[0.9rem] text-[#667085]">🛡️ No shared-device clusters found.</p>}
          {sus.groups.map((g) => (
            <div key={g.fingerprint} className="mt-3 rounded-2xl p-3 ring-1 ring-[#fedf89]">
              <p className={`text-[0.9rem] font-bold ${INK}`}>{g.votes} votes · {g.accounts} account{g.accounts === 1 ? '' : 's'}</p>
              <p className="text-[0.75rem] text-[#667085]">Device {g.fingerprint}… · {when(g.first)} – {when(g.last)}</p>
              {!c.resultsPublishedAt && <button type="button" onClick={() => voidVotes(g.voteIds)} className="mt-2 h-10 rounded-full bg-[#fef3f2] px-4 text-[0.82rem] font-bold text-[#b42318]">Void these votes…</button>}
            </div>
          ))}
        </Sheet>
      )}
    </div>
  );
}

function CandidateSheet({ campaignId, candidate, nextNumber, categories, locked, toast, onClose, onSaved }: { campaignId: string; candidate: Candidate | null; nextNumber: string; categories: string[]; locked: boolean; toast: (t: string, tone?: 'ok' | 'bad') => void; onClose: () => void; onSaved: () => Promise<void> }) {
  const [f, setF] = useState(() => ({ number: candidate?.number ?? nextNumber, name: candidate?.name ?? '', photo: candidate?.photo ?? '', bio: candidate?.bio ?? '', category: candidate?.category ?? '', sortOrder: candidate?.sortOrder ?? 100, info: Object.entries(candidate?.details ?? {}).map(([k, v]) => ({ k, v })) }));
  const [up, setUp] = useState<{ progress: number; error: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [newCat, setNewCat] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const lastFile = useRef<File | null>(null);
  const upload = async (file: File) => {
    lastFile.current = file; setUp({ progress: 0, error: null });
    try { const done = await uploadFile('TRIP_IMAGE', await shrink(file), (p) => setUp({ progress: p, error: null })); if (!done.url) throw new Error('no url'); setF((x) => ({ ...x, photo: done.url! })); setUp(null); } catch { setUp({ progress: 0, error: 'Upload failed.' }); }
  };
  const save = async () => {
    if (!f.name.trim() || f.name.trim().length < 2) { toast('Add the candidate’s name.', 'bad'); return; }
    if (!f.number.trim()) { toast('Give the candidate a number.', 'bad'); return; }
    setBusy(true);
    try {
      const details = Object.fromEntries(f.info.filter((r) => r.k.trim() && r.v.trim()).map((r) => [r.k.trim(), r.v.trim()]));
      const body = { number: f.number.trim(), name: f.name.trim(), photo: f.photo, bio: f.bio, category: f.category, details, sortOrder: f.sortOrder };
      if (candidate) await api.patch(`/cc/voting/${campaignId}/candidates/${candidate.id}`, body); else await api.post(`/cc/voting/${campaignId}/candidates`, body);
      toast(candidate ? 'Candidate saved.' : `${f.name.trim()} added.`);
      await onSaved();
    } catch (e) { toast(fail(e), 'bad'); } finally { setBusy(false); }
  };
  const act = async (action: 'withdraw' | 'restore' | 'remove') => {
    if (!candidate) return;
    const q = action === 'withdraw' ? `Withdraw ${candidate.name}? Their votes stay on record; no new votes can be cast for them.` : action === 'remove' ? `Remove ${candidate.name}? This is only possible while they have no votes.` : `Put ${candidate.name} back in the running?`;
    if (!(await askConfirm(q))) return;
    setBusy(true);
    try { await api.post(`/cc/voting/${campaignId}/candidates/${candidate.id}/${action}`, {}); toast('Done.'); await onSaved(); } catch (e) { toast(fail(e), 'bad'); } finally { setBusy(false); }
  };
  return (
    <Sheet title={candidate ? 'Candidate' : 'New candidate'} onClose={onClose} footer={
      <div className="flex gap-2">
        {candidate && !locked && (candidate.status === 'ACTIVE'
          ? <button type="button" onClick={() => act('withdraw')} disabled={busy} className="h-12 rounded-full px-4 text-[0.85rem] font-semibold text-[#b42318] hover:bg-[#fef3f2]">Withdraw</button>
          : <button type="button" onClick={() => act('restore')} disabled={busy} className="h-12 rounded-full px-4 text-[0.85rem] font-semibold text-[#067647] hover:bg-[#ecfdf3]">Restore</button>)}
        {candidate && !locked && candidate.votes === 0 && <button type="button" onClick={() => act('remove')} disabled={busy} className="h-12 rounded-full px-3 text-[0.85rem] font-semibold text-[#667085] hover:bg-[#f2f4f7]">Remove</button>}
        {!locked && <button type="button" onClick={save} disabled={busy} data-testid="voting-admin-save-candidate" className="h-12 flex-1 rounded-full bg-[#0b1f3a] text-[0.95rem] font-bold text-white disabled:opacity-60">{busy ? 'Saving…' : candidate ? 'Save' : 'Add candidate'}</button>}
      </div>
    }>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) void upload(file); e.target.value = ''; }} />
      <div className="flex items-center gap-4">
        <button type="button" onClick={() => fileRef.current?.click()} className="relative h-24 w-24 shrink-0 overflow-hidden rounded-[22px] bg-gradient-to-br from-[#f2f4f7] to-[#e4e7ec]" aria-label="Photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {f.photo ? <img src={f.photo} alt="" className="h-full w-full object-cover" /> : <span className="grid h-full place-items-center text-center text-[0.72rem] font-semibold text-[#667085]"><span><span className="block text-2xl">📷</span>Photo</span></span>}
          {up && <CoverProgress cover={up} onRetry={() => lastFile.current && void upload(lastFile.current)} />}
        </button>
        <div className="min-w-0 flex-1">
          <label className="inline-flex items-center gap-1 rounded-full bg-[#0b1f3a] px-3 py-1 text-[0.8rem] font-bold text-white"># <input value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} maxLength={12} aria-label="Number" data-testid="voting-admin-cand-number" className="w-12 bg-transparent outline-none" /></label>
          <input autoFocus={!candidate} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={120} placeholder="Full name" aria-label="Name" data-testid="voting-admin-cand-name" className={`mt-2 block w-full bg-transparent text-[1.35rem] font-extrabold outline-none placeholder:text-[#c0c5cf] ${INK}`} />
        </div>
      </div>
      <p className={`mt-5 text-[0.85rem] font-semibold ${INK}`}>Category</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button type="button" onClick={() => setF({ ...f, category: '' })} className={pill(!f.category)}>None</button>
        {[...new Set([...categories, ...(f.category ? [f.category] : [])])].map((cat) => <button key={cat} type="button" onClick={() => setF({ ...f, category: cat })} className={pill(f.category === cat)}>{cat}</button>)}
        <input value={newCat} onChange={(e) => setNewCat(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && newCat.trim()) { setF({ ...f, category: newCat.trim() }); setNewCat(''); } }} onBlur={() => { if (newCat.trim()) { setF({ ...f, category: newCat.trim() }); setNewCat(''); } }} placeholder="+ New" maxLength={80} className="h-10 w-28 rounded-full bg-[#f2f4f7] px-3.5 text-[0.85rem] outline-none focus:ring-2 focus:ring-[#101828]/10" />
      </div>
      <p className={`mt-5 text-[0.85rem] font-semibold ${INK}`}>Bio</p>
      <textarea value={f.bio} onChange={(e) => setF({ ...f, bio: e.target.value })} maxLength={2000} placeholder="A few lines about them" className={`${textarea} mt-2`} />
      <p className={`mt-5 text-[0.85rem] font-semibold ${INK}`}>More info</p>
      <div className="mt-2 space-y-2">
        {f.info.map((r, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] gap-2">
            <input value={r.k} onChange={(e) => setF({ ...f, info: f.info.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)) })} placeholder="Label" maxLength={60} className={input} />
            <input value={r.v} onChange={(e) => setF({ ...f, info: f.info.map((x, j) => (j === i ? { ...x, v: e.target.value } : x)) })} placeholder="Value" maxLength={300} className={input} />
            <button type="button" onClick={() => setF({ ...f, info: f.info.filter((_, j) => j !== i) })} className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-[#98a2b3] hover:bg-[#f2f4f7]" aria-label="Remove">✕</button>
          </div>
        ))}
        <div className="flex flex-wrap gap-1.5">
          {['School', 'Region', 'Age', 'Instagram'].filter((k) => !f.info.some((r) => r.k === k)).map((k) => <button key={k} type="button" onClick={() => setF({ ...f, info: [...f.info, { k, v: '' }] })} className={pill(false)}>+ {k}</button>)}
          <button type="button" onClick={() => setF({ ...f, info: [...f.info, { k: '', v: '' }] })} className={pill(false)}>+ Custom</button>
        </div>
      </div>
    </Sheet>
  );
}
