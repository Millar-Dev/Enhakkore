'use client';

import { askConfirm, askText } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { COUNTRIES } from '@enhakkore/shared';
import { AdminShell, Panel, btn } from '@/components/admin/AdminShell';
import { ApiError, api } from '@/lib/api';
import { Select } from '@/components/ui/Select';

/**
 * Experiences management in the existing Admin Dashboard: communities and
 * their groups (status, admins and moderators), member suggestions, Teams &
 * Clubs with leagues and supporter communities, Social & Nightlife
 * moderation, and the countries that get Enhakkore's national communities.
 * Every action is checked and audited on the server.
 */
type Tab = 'communities' | 'activities' | 'suggestions' | 'clubs' | 'live' | 'nightlife' | 'safety' | 'defaults';
const TABS: { key: Tab; label: string }[] = [
  { key: 'communities', label: 'Communities & groups' },
  { key: 'activities', label: 'Activities' },
  { key: 'suggestions', label: 'Suggestions' },
  { key: 'clubs', label: 'Club records' },
  { key: 'live', label: 'Live sports' },
  { key: 'nightlife', label: 'Social & Nightlife' },
  { key: 'safety', label: 'Safety filter' },
  { key: 'defaults', label: 'National communities' },
];

export default function ExperiencesAdmin() {
  const [tab, setTab] = useState<Tab>('communities');
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t && TABS.some((x) => x.key === t)) setTab(t as Tab);
  }, []);
  return (
    <AdminShell title="Experiences" permission="communities.view">
      <div className="mb-4 flex flex-wrap gap-2" role="tablist">
        {TABS.map((t) => <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => { setTab(t.key); window.history.replaceState(null, '', `/admin/experiences?tab=${t.key}`); }} className={`chip ${tab === t.key ? 'chip-active' : ''}`}>{t.label}</button>)}
      </div>
      {tab === 'communities' && <Communities />}
      {tab === 'suggestions' && <Suggestions />}
      {tab === 'activities' && <Activities />}
      {tab === 'clubs' && <><WorldClubs /><Clubs /></>}
      {tab === 'live' && <><LiveSportsStatus /><LocalCompetitionsAdmin /></>}
      {tab === 'nightlife' && <Nightlife />}
      {tab === 'safety' && <Safety />}
      {tab === 'defaults' && <Defaults />}
    </AdminShell>
  );
}

interface C { id: string; slug: string; name: string; kind: string; status: string; category: string | null; country: string | null; members: number; groups: number; official: boolean; region: string | null; summary?: string | null; description?: string | null }

function Communities() {
  const [q, setQ] = useState('');
  const [parent, setParent] = useState<C | null>(null);
  const [rows, setRows] = useState<C[] | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api.get<{ items: C[] }>(`/cc/xp/communities?${new URLSearchParams({ ...(q ? { q } : {}), ...(parent ? { parent: parent.id } : {}) })}`).then((r) => setRows(r.items)).catch(() => setRows([])), [q, parent]);
  useEffect(() => { void load(); }, [load]);
  const status = async (c: C, s: string) => {
    const reason = s === 'PUBLISHED' ? undefined : (await askText(`Reason for ${s.toLowerCase()} (shown in the audit log):`)) ?? undefined;
    try { await api.post(`/cc/xp/communities/${c.slug}/status`, { status: s, reason }); setMsg(`${c.name}: ${s.toLowerCase()}.`); await load(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); }
  };
  const appoint = async (c: C) => {
    const username = (await askText(`Username of the member to appoint in ${c.name}:`));
    if (!username) return;
    const role = (await askConfirm('OK = Admin, Cancel = Moderator')) ? 'ADMIN' : 'MODERATOR';
    try { await api.post(`/cc/xp/communities/${c.slug}/appoint`, { username, role }); setMsg(`@${username.replace(/^@/, '')} is now ${role.toLowerCase()} of ${c.name}.`); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); }
  };
  return (
    <Panel title={parent ? `Groups in ${parent.name}` : 'Main communities'}>
      <p className="text-sm text-ink-soft">Main communities are owned by the Enhakkore account. Appoint admins and moderators here; open a community to manage its groups. On each community’s page, admins also see the member list with Promote / Demote / Remove.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {parent && <button type="button" onClick={() => setParent(null)} className={btn.secondary}>← All communities</button>}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" className="field max-w-xs" aria-label="Search communities" />
      </div>
      {msg && <p role="status" className="mt-2 text-sm font-semibold">{msg}</p>}
      {rows === null ? <p className="mt-3 text-sm">Loading…</p> : (
        <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label="Experiences table">
          <table className="w-full min-w-[46rem] text-left text-sm">
            <thead><tr className="text-ink-muted"><th className="py-2">Name</th><th>Category</th><th>Country</th><th>Members</th>{!parent && <th>Groups</th>}<th>Status</th><th>Actions</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="py-2 font-semibold"><Link href={`/experiences/communities/${c.slug}`} className="underline">{c.name}</Link>{c.official ? ' ✓' : ''}</td>
                  <td>{c.category ?? '—'}</td><td>{c.region ?? c.country ?? '—'}</td><td>{c.members}</td>{!parent && <td>{c.groups ? <button type="button" className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-[#ddd] bg-white px-3 text-xs font-semibold text-[#0b0e16] hover:border-[#0b0e16]" onClick={() => setParent(c)}>{c.groups}</button> : 0}</td>}<td>{c.status}</td>
                  <td className="flex flex-wrap gap-1 py-2">
                    <button type="button" onClick={() => void appoint(c)} className="chip">Appoint</button>
                    <button type="button" onClick={async () => { const summary = (await askText(`Short description of ${c.name} (shown on cards):`, c.summary ?? '')); if (summary === null) return; const description = (await askText('Full description (About):', c.description ?? '')); if (description === null) return; try { await api.post(`/cc/xp/communities/${c.slug}/details`, { summary, description }); setMsg('Description saved.'); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); } }} className="chip">Description</button>
                    <button type="button" onClick={async () => { const url = (await askText('Cover photo address (an uploaded photo, or a freely licensed one). Leave empty to let Enhakkore pick one automatically.', '')); if (url === null) return; const credit = url ? (await askText('Photo credit (photographer and licence), if any:', '')) ?? undefined : undefined; try { await api.post(`/cc/xp/communities/${c.slug}/cover`, { url, credit }); setMsg('Cover updated.'); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); } }} className="chip">Cover photo</button>
                    {c.status === 'PUBLISHED' ? <button type="button" onClick={() => void status(c, 'SUSPENDED')} className="chip">Suspend</button> : <button type="button" onClick={() => void status(c, 'PUBLISHED')} className="chip">Restore</button>}
                    <button type="button" onClick={async () => { if ((await askConfirm(`Archive ${c.name}? It disappears from the site; nothing is deleted.`))) void status(c, 'ARCHIVED'); }} className="chip">Archive</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

interface S { id: string; section: string; interest: string; name: string; country: string | null; reason: string; details: string | null; status: string; createdAt: string; by: string }

function Suggestions() {
  const [rows, setRows] = useState<S[] | null>(null);
  const [filter, setFilter] = useState('PENDING');
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api.get<{ items: S[] }>(`/cc/xp/suggestions${filter ? `?status=${filter}` : ''}`).then((r) => setRows(r.items)).catch(() => setRows([])), [filter]);
  useEffect(() => { void load(); }, [load]);
  const decide = async (s: S, decision: 'ACCEPT' | 'REJECT' | 'DUPLICATE') => {
    const note = decision === 'ACCEPT' ? undefined : (await askText('Note for the member (optional):')) ?? undefined;
    const name = decision === 'ACCEPT' ? (await askText('Community name', s.name)) ?? undefined : undefined;
    try { await api.post(`/cc/xp/suggestions/${s.id}`, { decision, note, name }); setMsg(decision === 'ACCEPT' ? `Created “${name ?? s.name}”.` : 'Done.'); await load(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); }
  };
  return (
    <Panel title="Community suggestions">
      <p className="text-sm text-ink-soft">Members suggest communities; nothing is created until you accept. Accepting creates a main community owned by the Enhakkore account.</p>
      <div className="mt-3 flex gap-2">{['PENDING', 'ACCEPTED', 'REJECTED', 'DUPLICATE', ''].map((f) => <button key={f || 'all'} type="button" onClick={() => setFilter(f)} className={`chip ${filter === f ? 'chip-active' : ''}`}>{f || 'All'}</button>)}</div>
      {msg && <p role="status" className="mt-2 text-sm font-semibold">{msg}</p>}
      {rows === null ? <p className="mt-3 text-sm">Loading…</p> : rows.length === 0 ? <p className="mt-3 text-sm text-ink-muted">Nothing here.</p> : (
        <ul className="mt-3 space-y-3">
          {rows.map((s) => (
            <li key={s.id} className="rounded-xl border border-line p-3 text-sm">
              <p className="font-semibold">{s.name} <span className="font-normal text-ink-muted">· {s.interest} · {s.section} · {s.country ?? '🌍 Worldwide'} · by {s.by} · {new Date(s.createdAt).toLocaleDateString()}</span></p>
              <p className="mt-1">{s.reason}</p>
              {s.details && <p className="mt-1 text-ink-muted">{s.details}</p>}
              {s.status === 'PENDING' ? (
                <div className="mt-2 flex flex-wrap gap-2"><button type="button" onClick={() => void decide(s, 'ACCEPT')} className={btn.primary}>Accept & create</button><button type="button" onClick={() => void decide(s, 'DUPLICATE')} className={btn.secondary}>Duplicate</button><button type="button" onClick={() => void decide(s, 'REJECT')} className={btn.secondary}>Reject</button></div>
              ) : <p className="mt-1 text-xs font-bold">{s.status}</p>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

interface Club { id: string; slug: string; name: string; country: string | null; countryCode: string | null; verified: boolean; status: string; logoUrl: string | null; sportId: string | null; description: string | null; website: string | null; founded: number | null; stadium: string | null; leagues: string[]; supporterCommunities: number }
interface League { slug: string; name: string; shortName: string | null }

function Clubs() {
  const [rows, setRows] = useState<Club[] | null>(null);
  const [leagues, setLeagues] = useState<League[]>([]);
  const [edit, setEdit] = useState<Partial<Club> | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api.get<{ items: Club[] }>('/cc/xp/clubs').then((r) => setRows(r.items)).catch(() => setRows([])), []);
  useEffect(() => { void load(); void api.get<{ items: League[] }>('/public/xp/leagues').then((r) => setLeagues(r.items)).catch(() => undefined); }, [load]);
  const save = async () => {
    if (!edit?.name) return;
    const body = { name: edit.name, countryCode: edit.countryCode ?? '', logoUrl: edit.logoUrl ?? '', description: edit.description ?? undefined, website: edit.website ?? '', founded: edit.founded ?? undefined, stadium: edit.stadium ?? undefined, verified: !!edit.verified, status: edit.status ?? 'DRAFT', leagues: edit.leagues ?? [] };
    try { if (edit.id) await api.patch(`/cc/xp/clubs/${edit.id}`, body); else await api.post('/cc/xp/clubs', body); setEdit(null); setMsg('Saved.'); await load(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); }
  };
  const supporters = async (c: Club) => {
    const list = (await askText('Country groups to create (two-letter codes, comma separated), e.g. TZ, KE, NG, GB', 'TZ, KE, UG, NG'));
    if (list === null) return;
    try { const r = await api.post<{ slug: string; created: number }>(`/cc/xp/clubs/${c.id}/supporters`, { countries: list.split(/[,\s]+/).filter(Boolean) }); setMsg(`Supporter community ready (+${r.created} country groups).`); await load(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); }
  };
  return (
    <Panel title="Teams & Clubs">
      <p className="text-sm text-ink-soft">Only verified, published clubs appear on the site. Members cannot create club listings. Supporter communities are fan communities, not official club pages.</p>
      <div className="mt-3"><button type="button" onClick={() => setEdit({ status: 'DRAFT', leagues: [] })} className={btn.primary}>Add a club</button></div>
      {msg && <p role="status" className="mt-2 text-sm font-semibold">{msg}</p>}
      {edit && (
        <div className="mt-3 grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm font-semibold">Official name<input className="field" value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          <label className="grid gap-1 text-sm font-semibold">Country<Select className="field" value={edit.countryCode ?? ''} onChange={(e) => setEdit({ ...edit, countryCode: e.target.value })}><option value="">—</option>{COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</Select></label>
          <label className="grid gap-1 text-sm font-semibold">Logo URL<input className="field" value={edit.logoUrl ?? ''} onChange={(e) => setEdit({ ...edit, logoUrl: e.target.value })} placeholder="Only with the club’s permission" /></label>
          <label className="grid gap-1 text-sm font-semibold">Official website<input className="field" value={edit.website ?? ''} onChange={(e) => setEdit({ ...edit, website: e.target.value })} /></label>
          <label className="grid gap-1 text-sm font-semibold">Founded<input className="field" type="number" value={edit.founded ?? ''} onChange={(e) => setEdit({ ...edit, founded: e.target.value ? Number(e.target.value) : null })} /></label>
          <label className="grid gap-1 text-sm font-semibold">Home ground<input className="field" value={edit.stadium ?? ''} onChange={(e) => setEdit({ ...edit, stadium: e.target.value })} /></label>
          <label className="grid gap-1 text-sm font-semibold sm:col-span-2">Description<textarea className="field" rows={3} value={edit.description ?? ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></label>
          <fieldset className="sm:col-span-2"><legend className="text-sm font-semibold">Leagues & competitions</legend><div className="mt-1 flex flex-wrap gap-2">{leagues.map((l) => <label key={l.slug} className={`chip cursor-pointer ${edit.leagues?.includes(l.slug) ? 'chip-active' : ''}`}><input type="checkbox" className="sr-only" checked={!!edit.leagues?.includes(l.slug)} onChange={(e) => setEdit({ ...edit, leagues: e.target.checked ? [...(edit.leagues ?? []), l.slug] : (edit.leagues ?? []).filter((x) => x !== l.slug) })} />{l.shortName ?? l.name}</label>)}</div></fieldset>
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-5 w-5" checked={!!edit.verified} onChange={(e) => setEdit({ ...edit, verified: e.target.checked })} /> Verified (identity checked)</label>
          <label className="grid gap-1 text-sm font-semibold">Status<Select className="field" value={edit.status ?? 'DRAFT'} onChange={(e) => setEdit({ ...edit, status: e.target.value })}><option value="DRAFT">Draft</option><option value="PUBLISHED">Published</option><option value="ARCHIVED">Archived</option></Select></label>
          <div className="flex gap-2 sm:col-span-2"><button type="button" onClick={() => void save()} className={btn.primary}>Save</button><button type="button" onClick={() => setEdit(null)} className={btn.secondary}>Cancel</button></div>
        </div>
      )}
      {rows === null ? <p className="mt-3 text-sm">Loading…</p> : rows.length === 0 ? <p className="mt-3 text-sm text-ink-muted">No clubs yet.</p> : (
        <ul className="mt-3 divide-y divide-line text-sm">
          {rows.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span><strong>{c.name}</strong> <span className="text-ink-muted">· {c.country ?? '—'} · {c.leagues.join(', ') || 'no league'} · {c.verified ? 'verified' : 'not verified'} · {c.status}{c.supporterCommunities ? ' · has supporters' : ''}</span></span>
              <span className="flex gap-1"><button type="button" onClick={() => setEdit(c)} className="chip">Edit</button><button type="button" onClick={() => void supporters(c)} className="chip">Supporter community</button></span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

interface G { slug: string; title: string; status: string; visibility: string; startsAt: string; host: string; going: number; reports: number; moderationNote: string | null }

function Nightlife() {
  const [rows, setRows] = useState<G[] | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api.get<{ items: G[] }>('/cc/xp/gatherings').then((r) => setRows(r.items)).catch(() => setRows([])), []);
  useEffect(() => { void load(); }, [load]);
  const moderate = async (g: G, status: string) => {
    const note = status === 'PUBLISHED' ? undefined : (await askText('Reason (sent to the host):')) ?? undefined;
    try { await api.post(`/cc/xp/gatherings/${g.slug}/moderate`, { status, note }); setMsg('Done.'); await load(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); }
  };
  return (
    <Panel title="Social & Nightlife">
      <p className="text-sm text-ink-soft">Members publish without prior approval. Review reports and hide or remove listings that break the rules. Hosts are told.</p>
      {msg && <p role="status" className="mt-2 text-sm font-semibold">{msg}</p>}
      {rows === null ? <p className="mt-3 text-sm">Loading…</p> : rows.length === 0 ? <p className="mt-3 text-sm text-ink-muted">Nothing published yet.</p> : (
        <ul className="mt-3 divide-y divide-line text-sm">
          {rows.map((g) => (
            <li key={g.slug} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span><Link href={`/experiences/nightlife/${g.slug}`} className="font-semibold underline">{g.title}</Link> <span className="text-ink-muted">· {g.host} · {new Date(g.startsAt).toLocaleDateString()} · {g.visibility.toLowerCase()} · {g.going} going · {g.status}</span>{g.reports > 0 && <span className="ml-1 rounded-full bg-danger px-2 text-xs font-bold text-white">{g.reports} report{g.reports === 1 ? '' : 's'}</span>}</span>
              <span className="flex gap-1">{g.status === 'PUBLISHED' ? <><button type="button" onClick={() => void moderate(g, 'HIDDEN')} className="chip">Hide</button><button type="button" onClick={() => void moderate(g, 'REMOVED')} className="chip">Remove</button></> : <button type="button" onClick={() => void moderate(g, 'PUBLISHED')} className="chip">Restore</button>}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Defaults() {
  const [state, setState] = useState<{ countries: string[]; done: number; total: number; communities: number; groups: number; lastRunAt: string | null; lastError: string | null } | null>(null);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api.get<NonNullable<typeof state>>('/cc/xp/defaults').then((r) => { setState(r); setText(r.countries.join(', ')); }).catch(() => undefined), []);
  useEffect(() => { void load(); }, [load]);
  return (
    <Panel title="National communities">
      <p className="text-sm text-ink-soft">In each country listed, Enhakkore runs one community per sport (Football, Running & Jogging, Basketball, Tennis, Volleyball, Cycling, Swimming, Gym & Fitness) and one for Movies, each with a group for every state or region. They are created in the background, start empty and are owned by the Enhakkore account.</p>
      {state && <p className="mt-2 text-sm"><strong>{state.communities}</strong> communities and <strong>{state.groups}</strong> groups so far · {state.done}/{state.total} done{state.lastRunAt ? ` · last run ${new Date(state.lastRunAt).toLocaleString()}` : ''}{state.lastError ? <span className="text-danger"> · {state.lastError}</span> : null}</p>}
      <label className="mt-3 grid gap-1 text-sm font-semibold">Countries (two-letter codes)<input className="field" value={text} onChange={(e) => setText(e.target.value)} /></label>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={async () => { try { await api.put('/cc/xp/defaults', { countries: text.split(/[,\s]+/).filter(Boolean) }); setMsg('Saved. New countries are created in the background.'); await load(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); } }} className={btn.primary}>Save countries</button>
        <button type="button" onClick={async () => { try { const r = await api.post<{ result: { created: number; groups: number; remaining: number }; global?: { created: number; groups: number; remaining: number } }>('/cc/xp/defaults/run'); setMsg(`Created ${r.result.created} communities and ${r.result.groups} groups; ${r.result.remaining} to go.${r.global ? ` Worldwide (games, entertainment, courses): ${r.global.created} created, ${r.global.groups} groups, ${r.global.remaining} to go.` : ''}`); await load(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); } }} className={btn.secondary}>Create the next ones now</button>
      </div>
      {msg && <p role="status" className="mt-2 text-sm font-semibold">{msg}</p>}
    </Panel>
  );
}

interface A { id: string; slug: string; title: string; featured: boolean; status: string; startsAt: string | null; category: string | null; section: string | null; group: string | null; joined: number }

/** Featured Activities on Sports & Fitness are picked here, never automatically. */
function Activities() {
  const [rows, setRows] = useState<A[] | null>(null);
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api.get<{ items: A[] }>(`/cc/xp/activities${q ? `?q=${encodeURIComponent(q)}` : ''}`).then((r) => setRows(r.items)).catch(() => setRows([])), [q]);
  useEffect(() => { const t = setTimeout(() => void load(), 250); return () => clearTimeout(t); }, [load]);
  const toggle = async (a: A) => { try { await api.post(`/cc/xp/activities/${a.id}/feature`, { featured: !a.featured }); setMsg(a.featured ? `${a.title} is no longer featured.` : `${a.title} is now featured.`); await load(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); } };
  return (
    <Panel title="Activities">
      <p className="text-sm text-ink-soft">Featured activities appear in the Featured row of their section (for example Sports &amp; Fitness). Only real, published activities can be featured.</p>
      <input className="field mt-3" type="search" placeholder="Search activities" aria-label="Search activities" value={q} onChange={(e) => setQ(e.target.value)} />
      {msg && <p role="status" className="mt-2 text-sm font-semibold">{msg}</p>}
      {rows === null ? <p className="mt-3 text-sm">Loading…</p> : rows.length === 0 ? <p className="mt-3 text-sm text-ink-muted">No activities yet.</p> : (
        <ul className="mt-3 divide-y divide-line text-sm">
          {rows.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span><Link href={`/activities/${a.slug}`} className="font-semibold underline">{a.title}</Link> <span className="text-ink-muted">· {a.category ?? '—'}{a.group ? ` · ${a.group}` : ''} · {a.startsAt ? new Date(a.startsAt).toLocaleDateString() : 'no date'} · {a.joined} joined · {a.status}</span>{a.featured && <span className="ml-1 rounded-full bg-[#d4b07a] px-2 text-xs font-bold text-[#0b0d14]">Featured</span>}</span>
              <button type="button" onClick={() => void toggle(a)} className="chip">{a.featured ? 'Unfeature' : 'Feature'}</button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Teams & Clubs shows live data from the sports provider; this says whether it is connected. */
function LiveSportsStatus() {
  const [s, setS] = useState<{ connected: boolean; provider: string } | null>(null);
  const [probe, setProbe] = useState<string>('');
  useEffect(() => { void api.get<{ connected: boolean; provider: string }>('/public/sports/status').then(setS).catch(() => setS(null)); }, []);
  const test = async () => {
    setProbe('Checking…');
    try { const r = await api.get<{ available: boolean; reason?: string; items?: unknown[] }>('/public/sports/live'); setProbe(r.available ? `Connected. ${r.items?.length ?? 0} live matches right now.` : `Not available: ${r.reason ?? 'unknown reason'}`); } catch { setProbe('The check failed.'); }
  };
  return (
    <Panel title="Live sports (Teams & Clubs)">
      <p className="text-sm text-ink-soft">Teams &amp; Clubs shows live scores, fixtures, results, standings, teams and squads from {s?.provider ?? 'API-Football'} (api-sports.io). Nothing is entered by hand and nothing is shown when the service is not connected. Fan communities are managed under Communities, not here.</p>
      <p className="mt-3 text-sm font-semibold">Status: {s === null ? '…' : s.connected ? <span className="text-success">connected</span> : <span className="text-danger">not connected</span>}</p>
      {s && !s.connected && <p className="mt-2 text-sm">To connect: create an account at api-sports.io, choose a plan that covers the competitions you follow, then add the key as <code>API_FOOTBALL_KEY</code> in the API service’s environment settings on Render and redeploy. Never paste the key in chat or email.</p>}
      <div className="mt-3"><button type="button" onClick={() => void test()} className={btn.secondary}>Test the connection</button></div>
      {probe && <p role="status" className="mt-2 text-sm">{probe}</p>}
    </Panel>
  );
}

/** Worldwide club communities: one per club in every team sport, with logos kept by Enhakkore. */
function WorldClubs() {
  const [s, setS] = useState<{ sports: string[]; allSports: string[]; leaguesDone: number; leaguesLeft: number; loaded: boolean; clubs: number; communities: number; logos: number; lastRunAt: string | null; lastError: string | null; paidKey: boolean } | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get<NonNullable<typeof s>>('/cc/xp/world-clubs').then(setS).catch(() => undefined), []);
  useEffect(() => { void load(); }, [load]);
  if (!s) return null;
  const toggle = async (sport: string) => {
    const sports = s.sports.includes(sport) ? s.sports.filter((x) => x !== sport) : [...s.sports, sport];
    try { await api.put('/cc/xp/world-clubs', { sports }); await load(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); }
  };
  return (
    <Panel title="Worldwide club communities">
      <p className="text-sm text-ink-soft">Enhakkore creates one worldwide fan community for every club in the sports you choose, with the club’s badge saved on our own servers. You own them all; add admins from each community’s Members tab. Clubs come from TheSportsDB, a few leagues every few minutes while the site is running.</p>
      <p className="mt-2 text-sm"><strong>{s.clubs.toLocaleString()}</strong> clubs · <strong>{s.communities.toLocaleString()}</strong> communities · {s.leaguesDone} leagues done{s.loaded ? `, ${s.leaguesLeft} to go` : ''}{s.lastRunAt ? ` · last run ${new Date(s.lastRunAt).toLocaleString()}` : ''}{s.lastError ? <span className="text-danger"> · {s.lastError}</span> : null}</p>
      {!s.paidKey && <p className="mt-1 text-xs text-ink-muted">Using the free TheSportsDB key, which returns only part of each league’s teams. For every team, add a paid key as THESPORTSDB_KEY on the API service (Render).</p>}
      <div className="mt-3 flex flex-wrap gap-2">{s.allSports.map((sport) => <button key={sport} type="button" onClick={() => void toggle(sport)} className={`chip ${s.sports.includes(sport) ? 'chip-active' : ''}`}>{sport === 'Soccer' ? 'Football' : sport}</button>)}</div>
      <div className="mt-3"><button type="button" disabled={busy} onClick={async () => { setBusy(true); try { const r = await api.post<{ leaguesDone: number; leaguesLeft: number; lastError: string | null }>('/cc/xp/world-clubs/run'); setMsg(r.lastError ? `Stopped: ${r.lastError}` : `Done ${r.leaguesDone} leagues; ${r.leaguesLeft} to go.`); await load(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); } finally { setBusy(false); } }} className={btn.secondary}>{busy ? 'Working…' : 'Import the next leagues now'}</button></div>
      {msg && <p role="status" className="mt-2 text-sm font-semibold">{msg}</p>}
    </Panel>
  );
}

/** What the sexual-content filter caught in community, group and trip chats (each catch waits in the review queue). */
function Safety() {
  const [d, setD] = useState<{ imageCheck: boolean; items: { id: string; at: string; reason: string; member: string; chat: string | null }[] } | null>(null);
  useEffect(() => { void api.get<NonNullable<typeof d>>('/cc/xp/safety').then(setD).catch(() => undefined); }, []);
  const label: Record<string, string> = { SEXUAL_IMAGE: 'Sexual photo', SEXUAL_TEXT: 'Explicit words', SEXUAL_LINK: 'Adult website link' };
  return (
    <Panel title="Safety filter">
      <p className="text-sm text-ink-soft">Sexual content in community, group, activity, event and trip chats is held before anyone sees it and waits for a moderator in Content moderation → Review queue. It reaches the chat only if approved. The sender is told it is waiting for review. Nobody is removed automatically: removing a member is a moderator’s decision. Explicit words and adult-site links are always checked.</p>
      {d && <p className={`mt-2 text-sm font-semibold ${d.imageCheck ? 'text-success' : 'text-danger'}`}>Photo checking: {d.imageCheck ? 'on (AI image check)' : 'off — needs ANTHROPIC_API_KEY on the API service; until then photos rely on member reports'}</p>}
      {d === null ? <p className="mt-3 text-sm">Loading…</p> : d.items.length === 0 ? <p className="mt-3 text-sm text-ink-muted">Nothing caught yet.</p> : (
        <ul className="mt-3 divide-y divide-line text-sm">{d.items.map((r) => <li key={r.id} className="py-2"><strong>{r.member}</strong> <span className="text-ink-muted">· {label[r.reason] ?? r.reason} · {r.chat ?? 'chat'} · {new Date(r.at).toLocaleString()}</span></li>)}</ul>
      )}
    </Panel>
  );
}

/** Local competitions created by members: feature, hide or restore them. */
function LocalCompetitionsAdmin() {
  const [rows, setRows] = useState<{ slug: string; name: string; kindLabel: string; status: string; featured: boolean; teams: number | null; matches: number; organiser: string | null; href: string }[] | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api.get<{ items: NonNullable<typeof rows> }>('/cc/sports/competitions').then((r) => setRows(r.items)).catch(() => setRows([])), []);
  useEffect(() => { void load(); }, [load]);
  const act = async (slug: string, body: Record<string, unknown>) => { try { await api.post(`/cc/sports/competitions/${slug}/moderate`, body); setMsg('Done.'); await load(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed.'); } };
  return (
    <Panel title="Local competitions">
      <p className="text-sm text-ink-soft">Club cups, school and college tournaments, community cups and challenges created by members. They go live at once; feature the good ones (shown first under Popular Competitions) and hide any that break the rules.</p>
      {msg && <p role="status" className="mt-2 text-sm font-semibold">{msg}</p>}
      {rows === null ? <p className="mt-3 text-sm">Loading…</p> : rows.length === 0 ? <p className="mt-3 text-sm text-ink-muted">None yet.</p> : (
        <ul className="mt-3 divide-y divide-line text-sm">{rows.map((c) => (
          <li key={c.slug} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span><Link href={c.href} className="font-semibold underline">{c.name}</Link> <span className="text-ink-muted">· {c.kindLabel} · {c.teams ?? 0} teams · {c.matches} matches · by {c.organiser ?? '—'} · {c.status.toLowerCase()}{c.featured ? ' · featured' : ''}</span></span>
            <span className="flex gap-1">
              <button type="button" className="chip" onClick={() => void act(c.slug, { featured: !c.featured })}>{c.featured ? 'Unfeature' : 'Feature'}</button>
              {c.status === 'HIDDEN' || c.status === 'ARCHIVED' ? <button type="button" className="chip" onClick={() => void act(c.slug, { status: 'PUBLISHED' })}>Restore</button> : <button type="button" className="chip" onClick={() => void act(c.slug, { status: 'HIDDEN' })}>Hide</button>}
            </span>
          </li>
        ))}</ul>
      )}
    </Panel>
  );
}
