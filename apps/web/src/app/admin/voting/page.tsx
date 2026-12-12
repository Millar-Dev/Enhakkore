'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AdminShell, Panel, StatusPill, btn } from '@/components/admin/AdminShell';
import { ImagePick } from '@/components/admin/ImagePick';
import { askConfirm, askText } from '@/components/ui/AskSheet';
import { Select } from '@/components/ui/Select';
import { ApiError, api } from '@/lib/api';
import { useApi } from '@/lib/useApi';

interface Row { id: string; slug: string; title: string; organiserName: string; category: string; status: string; phase: string; opensAt: string; closesAt: string; country: { name: string } | null; candidates: number; votes: number; verifiedAt: string | null; resultsPublishedAt: string | null; featured: boolean }
interface Candidate { id: string; number: string; name: string; photo: string | null; bio: string | null; category: string | null; details: Record<string, string>; status: string; sortOrder: number; votes: number }
interface Snapshot { counts: Record<string, number>; total: number; digest: string; at: string }
interface Detail {
  campaign: Record<string, any> & { id: string; slug: string; title: string; status: string; phase: string };
  candidates: Candidate[];
  totals: { counted: number; voided: number; voters: number };
  verified: Snapshot | null;
  published: Snapshot | null;
  changedSinceVerified: boolean;
  audit: { id: string; action: string; at: string; by: string; detail: any }[];
}
interface Suspicious { groups: { kind: string; fingerprint: string; votes: number; accounts: number; voteIds: string[]; first: string; last: string }[]; newAccountVoters: number; note: string }
type Form = { title: string; summary: string; description: string; rules: string; coverImage: string; organiserName: string; countryId: string; category: string; opensAt: string; closesAt: string; voteRule: string; allowance: number; allowanceDaily: boolean; eligibleCountryId: string; minAge: string; resultsVisibility: string; featured: boolean };
type CandForm = { id?: string; number: string; name: string; photo: string; bio: string; category: string; details: string; sortOrder: number };

const local = (iso?: string | null) => { if (!iso) return ''; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const EMPTY: Form = { title: '', summary: '', description: '', rules: '', coverImage: '', organiserName: '', countryId: '', category: 'Awards', opensAt: '', closesAt: '', voteRule: 'ONE_PER_ACCOUNT', allowance: 1, allowanceDaily: false, eligibleCountryId: '', minAge: '', resultsVisibility: 'AFTER_VERIFICATION', featured: false };
const RULES: [string, string][] = [['ONE_PER_ACCOUNT', 'One vote per account'], ['ONE_PER_CANDIDATE', 'One vote per candidate'], ['ALLOWANCE', 'A set number of votes']];
const VIS: [string, string][] = [['AFTER_VERIFICATION', 'Only after the count is verified and published'], ['HIDDEN_UNTIL_CLOSE', 'Hidden until voting closes'], ['LIVE', 'Live provisional totals while voting']];

/** Voting Management: campaigns, candidates, suspicious activity, corrections with reasons, verified results. */
export default function VotingAdminPage() {
  const { data, reload } = useApi<{ items: Row[] }>('/cc/voting');
  const [countries, setCountries] = useState<{ id: string; name: string }[]>([]);
  const [form, setForm] = useState<(Form & { id?: string }) | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok?: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void api.get<{ id: string; name: string }[]>('/public/countries').then(setCountries).catch(() => undefined); }, []);
  const fail = (e: unknown) => setMsg({ text: e instanceof ApiError ? e.message : 'Something went wrong. Please try again.' });

  async function save() {
    if (!form) return;
    setBusy(true); setMsg(null);
    try {
      const body = { ...form, opensAt: new Date(form.opensAt).toISOString(), closesAt: new Date(form.closesAt).toISOString(), minAge: form.minAge ? Number(form.minAge) : null, id: undefined };
      if (form.id) await api.patch(`/cc/voting/${form.id}`, body);
      else { const r = await api.post<{ id: string }>('/cc/voting', body); setOpenId(r.id); }
      setForm(null); setMsg({ ok: true, text: form.id ? 'Campaign saved.' : 'Campaign created as a draft. Add at least two candidates, then publish.' });
      await reload();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  const rows = data?.items ?? [];
  return (
    <AdminShell title="Voting campaigns" permission="voting.view" actions={<button type="button" className={btn.primary} onClick={() => { setForm({ ...EMPTY }); setOpenId(null); }}>New campaign</button>}>
      <p className="mb-3 text-sm text-[#717171]">Only authorised staff create campaigns. Votes are checked and counted by the server; they are never edited or deleted — a vote can only be voided with a reason, and every action is recorded. Do not describe a campaign as an official or legally binding election unless the organiser has that authority.</p>
      {msg && <p role="alert" className={`mb-3 rounded-xl px-3 py-2 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}

      {form && (
        <Panel title={form.id ? `Edit “${form.title}”` : 'New voting campaign'} className="mb-4">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-sm font-semibold md:col-span-2">Title<input className="field mt-1 w-full" value={form.title} maxLength={160} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
            <label className="text-sm font-semibold">Organising institution<input className="field mt-1 w-full" value={form.organiserName} maxLength={160} onChange={(e) => setForm({ ...form, organiserName: e.target.value })} /></label>
            <label className="text-sm font-semibold">Category<input className="field mt-1 w-full" value={form.category} maxLength={60} placeholder="Awards, Talent, Sports…" onChange={(e) => setForm({ ...form, category: e.target.value })} /></label>
            <label className="text-sm font-semibold md:col-span-2">Short summary (cards and share preview)<input className="field mt-1 w-full" value={form.summary} maxLength={300} onChange={(e) => setForm({ ...form, summary: e.target.value })} /></label>
            <label className="text-sm font-semibold md:col-span-2">Description<textarea className="field mt-1 min-h-24 w-full" value={form.description} maxLength={8000} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
            <label className="text-sm font-semibold md:col-span-2">Rules (shown before voting)<textarea className="field mt-1 min-h-24 w-full" value={form.rules} maxLength={8000} onChange={(e) => setForm({ ...form, rules: e.target.value })} /></label>
            <div className="md:col-span-2"><ImagePick label="Cover image" value={form.coverImage} onChange={(url) => setForm({ ...form, coverImage: url })} /></div>
            <label className="text-sm font-semibold">Voting opens<input type="datetime-local" className="field mt-1 w-full" value={form.opensAt} onChange={(e) => setForm({ ...form, opensAt: e.target.value })} /></label>
            <label className="text-sm font-semibold">Voting closes<input type="datetime-local" className="field mt-1 w-full" value={form.closesAt} onChange={(e) => setForm({ ...form, closesAt: e.target.value })} /></label>
            <label className="text-sm font-semibold">Campaign country (for discovery)
              <Select className="field mt-1 w-full" value={form.countryId} onChange={(e) => setForm({ ...form, countryId: e.target.value })}><option value="">Worldwide</option>{countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
            </label>
            <label className="text-sm font-semibold">Who can vote — country
              <Select className="field mt-1 w-full" value={form.eligibleCountryId} onChange={(e) => setForm({ ...form, eligibleCountryId: e.target.value })}><option value="">Members in any country</option>{countries.map((c) => <option key={c.id} value={c.id}>Only members in {c.name}</option>)}</Select>
            </label>
            <label className="text-sm font-semibold">Minimum age (optional)<input type="number" min={13} max={100} className="field mt-1 w-full" value={form.minAge} onChange={(e) => setForm({ ...form, minAge: e.target.value })} /></label>
            <label className="text-sm font-semibold">Voting rule
              <Select className="field mt-1 w-full" value={form.voteRule} onChange={(e) => setForm({ ...form, voteRule: e.target.value })}>{RULES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
            </label>
            {form.voteRule === 'ALLOWANCE' && (
              <div className="flex items-end gap-3">
                <label className="text-sm font-semibold">Votes per member<input type="number" min={1} max={100} className="field mt-1 w-28" value={form.allowance} onChange={(e) => setForm({ ...form, allowance: Number(e.target.value) || 1 })} /></label>
                <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={form.allowanceDaily} onChange={(e) => setForm({ ...form, allowanceDaily: e.target.checked })} /> Resets every day</label>
              </div>
            )}
            <label className="text-sm font-semibold md:col-span-2">Results visibility
              <Select className="field mt-1 w-full" value={form.resultsVisibility} onChange={(e) => setForm({ ...form, resultsVisibility: e.target.value })}>{VIS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
            </label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.featured} onChange={(e) => setForm({ ...form, featured: e.target.checked })} /> Featured in Explore → Voting</label>
          </div>
          <p className="mt-3 text-xs text-[#717171]">The voting rule, allowance and eligibility lock once the first vote is cast.</p>
          <div className="mt-4 flex gap-2">
            <button type="button" className={btn.primary} disabled={busy || form.title.trim().length < 4 || !form.opensAt || !form.closesAt} onClick={save} data-testid="voting-admin-save">{busy ? 'Saving…' : form.id ? 'Save changes' : 'Create draft'}</button>
            <button type="button" className={btn.secondary} onClick={() => setForm(null)}>Cancel</button>
          </div>
        </Panel>
      )}

      {openId && !form ? (
        <CampaignDetail id={openId} onBack={() => { setOpenId(null); void reload(); }} onEdit={(c) => setForm({ id: c.id, title: c.title, summary: c.summary ?? '', description: c.description, rules: c.rules, coverImage: c.coverImage ?? '', organiserName: c.organiserName, countryId: c.countryId ?? '', category: c.category, opensAt: local(c.opensAt), closesAt: local(c.closesAt), voteRule: c.voteRule, allowance: c.allowance, allowanceDaily: c.allowanceDaily, eligibleCountryId: c.eligibleCountryId ?? '', minAge: c.minAge ? String(c.minAge) : '', resultsVisibility: c.resultsVisibility, featured: c.featured })} />
      ) : !form && (
        <Panel title="Campaigns">
          {!data && <p className="text-sm text-[#717171]">Loading…</p>}
          {data && !rows.length && <p className="text-sm text-[#717171]">No campaigns yet. Create one to get started.</p>}
          {rows.map((r) => (
            <button key={r.id} type="button" onClick={() => setOpenId(r.id)} data-testid="voting-admin-row" className="flex w-full flex-wrap items-center gap-2 border-b border-[#eee] py-3 text-left">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-[#222]">{r.featured ? '⭐ ' : ''}{r.title}</p>
                <p className="text-xs text-[#717171]">{r.organiserName} · {r.category}{r.country ? ` · ${r.country.name}` : ''} · {when(r.opensAt)} → {when(r.closesAt)}</p>
                <p className="text-xs text-[#717171]">{r.candidates} candidates · {r.votes} votes recorded{r.verifiedAt ? ' · verified' : ''}{r.resultsPublishedAt ? ' · results published' : ''}</p>
              </div>
              <StatusPill status={r.status} />
            </button>
          ))}
        </Panel>
      )}
    </AdminShell>
  );
}

function CampaignDetail({ id, onBack, onEdit }: { id: string; onBack: () => void; onEdit: (c: Detail['campaign']) => void }) {
  const { data, reload } = useApi<Detail>(`/cc/voting/${id}`);
  const [cand, setCand] = useState<CandForm | null>(null);
  const [sus, setSus] = useState<Suspicious | null>(null);
  const [msg, setMsg] = useState<{ ok?: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => setMsg({ text: e instanceof ApiError ? e.message : 'Something went wrong. Please try again.' });
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ ok: true, text: ok }); await reload(); } catch (e) { fail(e); } finally { setBusy(false); }
  };

  if (!data) return <Panel><p className="text-sm text-[#717171]">Loading…</p></Panel>;
  const c = data.campaign;
  const status = async (action: string, question: string, done: string) => {
    if (!(await askConfirm(question))) return;
    await run(() => api.post(`/cc/voting/${id}/status`, { action }), done);
  };
  const saveCand = async () => {
    if (!cand) return;
    let details: Record<string, string> = {};
    for (const line of cand.details.split('\n')) { const [k, ...v] = line.split(':'); if (k?.trim() && v.join(':').trim()) details[k.trim()] = v.join(':').trim(); }
    const body = { number: cand.number, name: cand.name, photo: cand.photo, bio: cand.bio, category: cand.category, details, sortOrder: cand.sortOrder };
    await run(async () => { if (cand.id) await api.patch(`/cc/voting/${id}/candidates/${cand.id}`, body); else await api.post(`/cc/voting/${id}/candidates`, body); setCand(null); }, 'Candidate saved.');
  };
  const candAction = async (x: Candidate, action: 'withdraw' | 'restore' | 'remove') => {
    const q = action === 'withdraw' ? `Withdraw ${x.name}? Their existing votes stay on record; no new votes can be cast for them.` : action === 'remove' ? `Remove ${x.name}? Only possible when they have no votes.` : `Put ${x.name} back in the running?`;
    if (!(await askConfirm(q))) return;
    await run(() => api.post(`/cc/voting/${id}/candidates/${x.id}/${action}`, {}), 'Done.');
  };
  const voidVotes = async (voteIds: string[]) => {
    const reason = await askText(`Void ${voteIds.length} vote(s)? They stay on record but stop counting. Give the reason (it is saved in the audit trail):`);
    if (!reason) return;
    await run(async () => { await api.post(`/cc/voting/${id}/votes/void`, { voteIds, reason }); setSus(await api.get<Suspicious>(`/cc/voting/${id}/suspicious`)); }, 'Votes voided and recorded.');
  };
  const counted = (cid: string) => data.candidates.find((x) => x.id === cid)?.name ?? 'Withdrawn candidate';
  const ranked = [...data.candidates].sort((a, b) => b.votes - a.votes);

  return (
    <div className="space-y-4" data-testid="voting-admin-detail">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btn.secondary} onClick={onBack}>← All campaigns</button>
        <StatusPill status={c.status} />
        <span className="text-xs text-[#717171]">{c.phase === 'OPEN' ? 'Voting open now' : c.phase === 'UPCOMING' ? 'Not open yet' : c.phase === 'PAUSED' ? 'Paused' : 'Voting closed'}</span>
        {c.status !== 'DRAFT' && <Link href={`/voting/${c.slug}`} target="_blank" className="text-xs font-semibold text-[#E31C5F] underline">Public page ↗</Link>}
      </div>
      {msg && <p role="alert" className={`rounded-xl px-3 py-2 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}

      <Panel title={c.title} actions={c.status !== 'ARCHIVED' ? <button type="button" className={btn.small} onClick={() => onEdit(c)}>Edit</button> : null}>
        <p className="text-sm text-[#555]">{c.organiserName} · {c.category} · {when(c.opensAt)} → {when(c.closesAt)}</p>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-[#f7f7f7] p-3"><p className="text-xl font-extrabold">{data.totals.counted}</p><p className="text-xs text-[#717171]">counted votes</p></div>
          <div className="rounded-xl bg-[#f7f7f7] p-3"><p className="text-xl font-extrabold">{data.totals.voters}</p><p className="text-xs text-[#717171]">voters</p></div>
          <div className="rounded-xl bg-[#f7f7f7] p-3"><p className="text-xl font-extrabold">{data.totals.voided}</p><p className="text-xs text-[#717171]">voided</p></div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {c.status === 'DRAFT' && <button type="button" disabled={busy} className={btn.primary} data-testid="voting-admin-publish" onClick={() => status('publish', `Publish “${c.title}”? It appears in Explore → Voting and members can vote from the opening time.`, 'Campaign published.')}>Publish campaign</button>}
          {c.status === 'PUBLISHED' && <button type="button" disabled={busy} className={btn.secondary} onClick={() => status('pause', 'Pause voting? Members cannot vote until you resume.', 'Voting paused.')}>Pause voting</button>}
          {c.status === 'PAUSED' && <button type="button" disabled={busy} className={btn.secondary} onClick={() => status('resume', 'Resume voting?', 'Voting resumed.')}>Resume voting</button>}
          {['PUBLISHED', 'PAUSED'].includes(c.status) && <button type="button" disabled={busy} className={btn.danger} onClick={() => status('close', 'Close voting now? This cannot be undone: no further votes will be accepted.', 'Voting closed.')}>Close voting now</button>}
          {['DRAFT', 'CLOSED'].includes(c.status) && <button type="button" disabled={busy} className={btn.secondary} onClick={() => status('archive', 'Archive this campaign? It is kept with all its records but hidden.', 'Archived.')}>Archive</button>}
          <button type="button" disabled={busy} className={btn.secondary} onClick={async () => { try { setSus(await api.get<Suspicious>(`/cc/voting/${id}/suspicious`)); } catch (e) { fail(e); } }}>Review suspicious activity</button>
        </div>
      </Panel>

      <Panel title="Results" actions={null}>
        <p className="mb-3 text-xs text-[#717171]">Counts come from stored votes only. Visibility setting: {VIS.find((v) => v[0] === c.resultsVisibility)?.[1]}.</p>
        {ranked.map((x) => <div key={x.id} className="flex items-center gap-2 border-b border-[#f0f0f0] py-1.5 text-sm"><span className="w-10 text-[#717171]">#{x.number}</span><span className="min-w-0 flex-1 truncate">{x.name}{x.status === 'WITHDRAWN' ? ' (withdrawn)' : ''}</span><strong>{x.votes}</strong></div>)}
        <div className="mt-3 space-y-1 text-sm">
          {data.verified && <p>✅ Count verified {when(data.verified.at)} — {data.verified.total} votes.</p>}
          {data.changedSinceVerified && <p className="font-semibold text-red-700">Votes changed after verification. Verify again before publishing.</p>}
          {c.resultsPublishedAt && <p>📣 Final results published {when(c.resultsPublishedAt)}.</p>}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {!c.resultsPublishedAt && <button type="button" disabled={busy || c.phase !== 'CLOSED'} className={btn.secondary} title={c.phase !== 'CLOSED' ? 'Close voting first' : ''} onClick={async () => { if (await askConfirm('Verify the count? This takes a snapshot of every counted vote. Review suspicious activity first.')) await run(() => api.post(`/cc/voting/${id}/verify`), 'Count verified.'); }}>Verify count</button>}
          {!c.resultsPublishedAt && <button type="button" disabled={busy || !c.verifiedAt || data.changedSinceVerified} className={btn.gold} onClick={async () => { if (await askConfirm('Publish the final results? They become public and votes can no longer be changed.')) await run(() => api.post(`/cc/voting/${id}/publish-results`), 'Final results published.'); }}>Publish final results</button>}
        </div>
      </Panel>

      {sus && (
        <Panel title="Suspicious activity">
          <p className="mb-2 text-xs text-[#717171]">{sus.note} Nothing is voided automatically.</p>
          <p className="mb-2 text-sm">{sus.newAccountVoters} voter(s) cast their first vote within a day of creating their account.</p>
          {!sus.groups.length && <p className="text-sm text-[#717171]">No shared-device clusters found.</p>}
          {sus.groups.map((g) => (
            <div key={g.fingerprint} className="flex flex-wrap items-center gap-2 border-b border-[#eee] py-2 text-sm">
              <span className="min-w-0 flex-1">Device {g.fingerprint}… · {g.votes} votes from {g.accounts} account(s) · {when(g.first)} – {when(g.last)}</span>
              {!c.resultsPublishedAt && <button type="button" className={btn.smallDanger} onClick={() => voidVotes(g.voteIds)}>Void these votes</button>}
            </div>
          ))}
        </Panel>
      )}

      <Panel title={`Candidates (${data.candidates.length})`} actions={c.phase !== 'CLOSED' ? <button type="button" className={btn.secondary} data-testid="voting-admin-add-candidate" onClick={() => setCand({ number: String(data.candidates.length + 1), name: '', photo: '', bio: '', category: '', details: '', sortOrder: 100 })}>Add candidate</button> : null}>
        {cand && (
          <div className="mb-4 grid gap-3 rounded-xl bg-[#fafafa] p-3 md:grid-cols-2">
            <label className="text-sm font-semibold">Number<input className="field mt-1 w-full" value={cand.number} maxLength={12} onChange={(e) => setCand({ ...cand, number: e.target.value })} /></label>
            <label className="text-sm font-semibold">Name<input className="field mt-1 w-full" value={cand.name} maxLength={120} onChange={(e) => setCand({ ...cand, name: e.target.value })} /></label>
            <label className="text-sm font-semibold">Category (optional)<input className="field mt-1 w-full" value={cand.category} maxLength={80} onChange={(e) => setCand({ ...cand, category: e.target.value })} /></label>
            <label className="text-sm font-semibold">Order<input type="number" className="field mt-1 w-full" value={cand.sortOrder} onChange={(e) => setCand({ ...cand, sortOrder: Number(e.target.value) || 0 })} /></label>
            <label className="text-sm font-semibold md:col-span-2">Bio<textarea className="field mt-1 min-h-20 w-full" value={cand.bio} maxLength={2000} onChange={(e) => setCand({ ...cand, bio: e.target.value })} /></label>
            <label className="text-sm font-semibold md:col-span-2">More information (one per line, “Label: value”)<textarea className="field mt-1 min-h-16 w-full" value={cand.details} placeholder={'School: Azania Secondary\nRegion: Dar es Salaam'} onChange={(e) => setCand({ ...cand, details: e.target.value })} /></label>
            <div className="md:col-span-2"><ImagePick label="Photo" value={cand.photo} onChange={(url) => setCand({ ...cand, photo: url })} /></div>
            <div className="flex gap-2 md:col-span-2">
              <button type="button" className={btn.primary} disabled={busy || cand.name.trim().length < 2 || !cand.number.trim()} onClick={saveCand} data-testid="voting-admin-save-candidate">Save candidate</button>
              <button type="button" className={btn.secondary} onClick={() => setCand(null)}>Cancel</button>
            </div>
          </div>
        )}
        {!data.candidates.length && <p className="text-sm text-[#717171]">No candidates yet. A campaign needs at least two before it can be published.</p>}
        {data.candidates.map((x) => (
          <div key={x.id} className="flex flex-wrap items-center gap-2 border-b border-[#eee] py-2.5">
            <span className="w-10 text-sm text-[#717171]">#{x.number}</span>
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{x.name}</p><p className="text-xs text-[#717171]">{x.votes} counted votes{x.category ? ` · ${x.category}` : ''}</p></div>
            <StatusPill status={x.status} />
            {!c.resultsPublishedAt && (
              <div className="flex flex-wrap gap-1">
                <button type="button" className={btn.small} onClick={() => setCand({ id: x.id, number: x.number, name: x.name, photo: x.photo ?? '', bio: x.bio ?? '', category: x.category ?? '', details: Object.entries(x.details).map(([k, v]) => `${k}: ${v}`).join('\n'), sortOrder: x.sortOrder })}>Edit</button>
                {x.status === 'ACTIVE' ? <button type="button" className={btn.small} onClick={() => candAction(x, 'withdraw')}>Withdraw</button> : <button type="button" className={btn.small} onClick={() => candAction(x, 'restore')}>Restore</button>}
                {x.votes === 0 && <button type="button" className={btn.smallDanger} onClick={() => candAction(x, 'remove')}>Remove</button>}
              </div>
            )}
          </div>
        ))}
      </Panel>

      <Panel title="Audit trail">
        <p className="mb-2 text-xs text-[#717171]">Every change to this campaign, who made it and when. Entries cannot be edited.</p>
        {data.audit.map((a) => (
          <div key={a.id} className="border-b border-[#f0f0f0] py-1.5 text-xs">
            <span className="font-semibold">{a.action.replace(/_/g, ' ').toLowerCase()}</span> · {a.by} · {when(a.at)}
            {a.detail?.reason && <span className="text-[#555]"> — “{a.detail.reason}”</span>}
            {a.action.startsWith('RESULTS_') && a.detail?.total !== undefined && <span className="text-[#555]"> — {a.detail.total} votes ({Object.entries(a.detail.counts ?? {}).map(([k, v]) => `${counted(k)}: ${v}`).join(', ')})</span>}
          </div>
        ))}
      </Panel>
    </div>
  );
}
