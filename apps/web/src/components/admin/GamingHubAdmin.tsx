'use client';

import { askConfirm, askText } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { useState } from 'react';
import { Panel } from '@/components/admin/AdminShell';
import { ApiError, api } from '@/lib/api';
import { uploadFile } from '@/lib/upload';
import { useApi } from '@/lib/useApi';

/**
 * Admin → Gaming (R12): game directory, guild applications, verified guilds,
 * matches and disputes, ranking rules. Opening any evidence is recorded in the
 * audit log; private match chats are not shown here.
 */

const errText = (caught: unknown) => (caught instanceof ApiError ? Object.values(caught.fields)[0] ?? caught.message : 'That did not work.');
const btn = 'inline-flex h-10 items-center rounded-full px-3 text-sm font-semibold';

interface Mode { key: string; label: string }
interface GameRow { id: string; name: string; slug: string; group: string | null; description: string | null; sortOrder: number; enabled: boolean; featured: boolean; coverImage: string | null; supportsGuilds: boolean; modes: Mode[]; playerIdLabel: string; playerIdRequired: boolean; guildIdLabel: string; statFields: Mode[]; counts: { cards: number; guilds: number; tournaments: number } }

const pairs = (list: Mode[]) => list.map((m) => `${m.key}=${m.label}`).join('\n');
const parsePairs = (text: string, upper: boolean) =>
  text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [k, ...rest] = l.split('=');
    const key = (k ?? '').trim();
    return { key: upper ? key.toUpperCase().replace(/[^A-Z0-9_]/g, '_') : key.replace(/[^a-zA-Z0-9_]/g, '_'), label: rest.join('=').trim() || key };
  });

export function GamesAdmin() {
  const { data, reload } = useApi<{ items: GameRow[] }>('/cc/gaming/games');
  const [openId, setOpenId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  return (
    <Panel title="Game directory">
      <p className="mb-3 text-sm text-ink-muted">Each game gets its own hub page. Choose whether it has guilds (eFootball does not — it shows Gaming Communities), its competition modes, what it calls a player ID, and which statistics members may show on their card.</p>
      {msg && <p className="mb-3 rounded-xl bg-sand p-2 text-sm">{msg}</p>}
      <form className="mb-4 flex flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); try { await api.post('/cc/gaming/games', { name: newName }); setNewName(''); setMsg('Game added. Open it below to set it up.'); reload(); } catch (caught) { setMsg(errText(caught)); } }}>
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Add a game — e.g. Clash Royale" className="field max-w-xs" aria-label="New game name" />
        <button disabled={newName.trim().length < 2} className={`${btn} bg-acacia-600 text-white disabled:opacity-50`}>Add game</button>
      </form>
      <ul className="grid gap-2">
        {!data ? <li className="text-sm text-ink-muted">Loading…</li> : data.items.map((g) => (
          <li key={g.id} className="rounded-xl border border-line p-3 text-sm">
            <button type="button" onClick={() => setOpenId(openId === g.id ? null : g.id)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 text-left">
              <span><strong>{g.name}</strong> <span className="text-ink-muted">{g.supportsGuilds ? '· guilds' : '· no guilds'} · {g.modes.length} modes · {g.counts.cards} cards · {g.counts.guilds} verified guilds</span></span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${g.enabled ? 'bg-[#e8f5ec] text-[#1b6b3a]' : 'bg-sand text-ink-muted'}`}>{g.enabled ? 'Enabled' : 'Disabled'}</span>
            </button>
            {openId === g.id && <GameForm game={g} onSaved={(m) => { setMsg(m); reload(); }} />}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function GameForm({ game, onSaved }: { game: GameRow; onSaved: (msg: string) => void }) {
  const [f, setF] = useState({ name: game.name, group: game.group ?? '', description: game.description ?? '', sortOrder: game.sortOrder, enabled: game.enabled, featured: game.featured, coverImage: game.coverImage ?? '', supportsGuilds: game.supportsGuilds, modes: pairs(game.modes), playerIdLabel: game.playerIdLabel, playerIdRequired: game.playerIdRequired, guildIdLabel: game.guildIdLabel, statFields: pairs(game.statFields) });
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  return (
    <div className="mt-3 grid gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1 font-semibold">Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className="field" /></label>
        <label className="grid gap-1 font-semibold">Group<input value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })} className="field" placeholder="Mobile" /></label>
        <label className="grid gap-1 font-semibold">Order<input type="number" value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: Number(e.target.value) })} className="field" /></label>
      </div>
      <label className="grid gap-1 font-semibold">Description<textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} className="field" /></label>
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} className="h-5 w-5" /> Enabled</label>
        <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={f.featured} onChange={(e) => setF({ ...f, featured: e.target.checked })} className="h-5 w-5" /> Featured</label>
        <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={f.supportsGuilds} onChange={(e) => setF({ ...f, supportsGuilds: e.target.checked })} className="h-5 w-5" /> Has guilds</label>
        <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={f.playerIdRequired} onChange={(e) => setF({ ...f, playerIdRequired: e.target.checked })} className="h-5 w-5" /> Player ID required</label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 font-semibold">What the game calls a player ID<input value={f.playerIdLabel} onChange={(e) => setF({ ...f, playerIdLabel: e.target.value })} className="field" /></label>
        <label className="grid gap-1 font-semibold">What it calls a guild ID<input value={f.guildIdLabel} onChange={(e) => setF({ ...f, guildIdLabel: e.target.value })} className="field" /></label>
        <label className="grid gap-1 font-semibold">Competition modes<span className="text-xs font-normal text-ink-muted">One per line: KEY=Label, e.g. CS=Clash Squad</span><textarea rows={4} value={f.modes} onChange={(e) => setF({ ...f, modes: e.target.value })} className="field font-mono text-xs" /></label>
        <label className="grid gap-1 font-semibold">Card statistics<span className="text-xs font-normal text-ink-muted">One per line: key=Label, e.g. kd=K/D</span><textarea rows={4} value={f.statFields} onChange={(e) => setF({ ...f, statFields: e.target.value })} className="field font-mono text-xs" /></label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className={`${btn} cursor-pointer border border-line`}>
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; setUploading(true); try { const s = await uploadFile('GAMING_CARD', file); setF((v) => ({ ...v, coverImage: s.url ?? '' })); } catch (caught) { setError(errText(caught)); } finally { setUploading(false); } }} />
          {uploading ? 'Uploading…' : f.coverImage ? 'Replace artwork' : 'Upload artwork'}
        </label>
        {f.coverImage && <span className="text-xs text-ink-muted">Artwork set. Use artwork you have the right to publish.</span>}
        {f.coverImage && <button type="button" onClick={() => setF({ ...f, coverImage: '' })} className="text-xs underline">Remove</button>}
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button type="button" className={`${btn} justify-self-start bg-acacia-600 text-white`} onClick={async () => {
        setError(null);
        try {
          await api.patch(`/cc/gaming/games/${game.id}`, { ...f, modes: parsePairs(f.modes, true), statFields: parsePairs(f.statFields, false) });
          onSaved(`${f.name} saved.`);
        } catch (caught) { setError(errText(caught)); }
      }}>Save</button>
      <Link href={`/experiences/gaming/games/${game.slug}`} className="text-xs underline">Open its hub page ↗</Link>
    </div>
  );
}

interface AppRow { id: string; game: { name: string; slug: string }; guildName: string; gameGuildId: string; applicantRole: string; applicantPlayerId: string; applicantUsername: string | null; inviteUsernames?: string[]; applicant: { id: string; name: string; username: string | null; email: string } | null; country: string | null; city: string | null; modes: string[]; foundedOn: string | null; logoUrl: string | null; note: string | null; evidence: { index: number; name: string; kind: string }[]; status: string; reviewNote: string | null; createdAt: string; duplicates: { listed: { name: string; slug: string } | null; otherApplications: { id: string; guildName: string; gameGuildId: string; status: string }[] } }
const APP_STATUS: Record<string, string> = { PENDING: 'Pending', MORE_INFO: 'More evidence requested', APPROVED: 'Approved', REJECTED: 'Rejected', WITHDRAWN: 'Withdrawn' };

export function GuildApplicationsAdmin({ initialId }: { initialId?: string | null }) {
  const [status, setStatus] = useState('PENDING');
  const { data, reload } = useApi<{ items: AppRow[] }>(`/cc/gaming/guild-applications?status=${status}`);
  const [openId, setOpenId] = useState<string | null>(initialId ?? null);
  const [msg, setMsg] = useState<string | null>(null);
  async function decide(id: string, decision: 'APPROVE' | 'REJECT' | 'MORE_INFO') {
    const note = (await askText(decision === 'APPROVE' ? 'Note (optional):' : 'Reason for the applicant (required):')) ?? '';
    if (decision !== 'APPROVE' && !note) return;
    try {
      await api.post(`/cc/gaming/guild-applications/${id}/decision`, { decision, note: note || undefined });
      setMsg(decision === 'APPROVE' ? 'Approved — the guild is verified and listed.' : decision === 'REJECT' ? 'Rejected.' : 'More evidence requested.');
      reload();
    } catch (caught) { setMsg(errText(caught)); }
  }
  async function open(id: string, index: number) {
    const r = await api.get<{ url: string }>(`/cc/gaming/guild-applications/${id}/evidence/${index}`).catch(() => null);
    if (r?.url) window.open(r.url, '_blank', 'noopener');
  }
  return (
    <Panel title="Guild applications">
      <p className="mb-3 text-sm text-ink-muted">Approve only when the screenshots show this guild (name and Guild ID) and the applicant’s ID and role in it. Each in-game guild can be listed once. Opening a screenshot is recorded.</p>
      <div className="mb-3 flex flex-wrap gap-2">{['PENDING', 'MORE_INFO', 'APPROVED', 'REJECTED', ''].map((s) => <button key={s} type="button" onClick={() => setStatus(s)} className={`chip ${status === s ? 'chip-active' : ''}`}>{s ? APP_STATUS[s] : 'All'}</button>)}</div>
      {msg && <p className="mb-3 rounded-xl bg-sand p-2 text-sm">{msg}</p>}
      <ul className="grid gap-3">
        {!data ? <li className="text-sm text-ink-muted">Loading…</li> : data.items.length === 0 ? <li className="text-sm text-ink-muted">No applications here.</li> : data.items.map((a) => (
          <li key={a.id} className="rounded-xl border border-line p-4 text-sm">
            <button type="button" onClick={() => setOpenId(openId === a.id ? null : a.id)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 text-left">
              <span><strong>{a.guildName}</strong> · {a.game.name} · ID {a.gameGuildId}</span>
              <span className="font-bold">{APP_STATUS[a.status] ?? a.status}{a.duplicates.listed ? ' · ⚠ already listed' : ''}</span>
            </button>
            {openId === a.id && (
              <div className="mt-3 grid gap-2">
                <p>Applicant: <strong>{a.applicant?.username ? `@${a.applicant.username}` : a.applicant?.name}</strong> ({a.applicant?.email}) — {a.applicantRole === 'LEADER' ? 'Guild Leader' : 'Authorised Elder'} · player ID {a.applicantPlayerId}{a.applicantUsername ? ` · in-game ${a.applicantUsername}` : ''}</p>
                {a.inviteUsernames && a.inviteUsernames.length > 0 && <p>Members to invite on approval ({a.inviteUsernames.length}): {a.inviteUsernames.map((u) => `@${u}`).join(', ')}</p>}
                <p>{[a.city, a.country].filter(Boolean).join(', ') || 'No location'} · modes {a.modes.join(', ') || '—'} · founded {a.foundedOn ? new Date(a.foundedOn).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : '—'}</p>
                {a.note && <p className="whitespace-pre-line rounded-lg bg-sand p-2">{a.note}</p>}
                <p>Evidence: {a.evidence.map((e) => <button key={e.index} type="button" onClick={() => open(a.id, e.index)} className="mr-2 underline">📎 {e.kind === 'GUILD' ? 'Guild' : e.kind === 'PROFILE' ? 'Profile' : 'Other'}: {e.name}</button>)}</p>
                {a.duplicates.listed && <p className="rounded-lg bg-[#fff1f1] p-2 text-danger">This in-game guild is already listed as <Link href={`/experiences/gaming/groups/${a.duplicates.listed.slug}`} className="underline">{a.duplicates.listed.name}</Link>.</p>}
                {a.duplicates.otherApplications.length > 0 && <p className="rounded-lg bg-[#fff8e6] p-2">Similar applications: {a.duplicates.otherApplications.map((o) => `${o.guildName} (${o.gameGuildId}, ${APP_STATUS[o.status] ?? o.status})`).join(' · ')}</p>}
                {a.reviewNote && <p className="text-ink-muted">Last note: {a.reviewNote}</p>}
                {['PENDING', 'MORE_INFO'].includes(a.status) && (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => decide(a.id, 'APPROVE')} disabled={!!a.duplicates.listed} className={`${btn} bg-acacia-600 text-white disabled:opacity-50`}>Approve & verify</button>
                    <button type="button" onClick={() => decide(a.id, 'MORE_INFO')} className={`${btn} border border-line`}>Request more evidence</button>
                    <button type="button" onClick={() => decide(a.id, 'REJECT')} className={`${btn} border border-line text-danger`}>Reject</button>
                  </div>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

interface GuildRow { id: string; slug: string; name: string; game: string | null; gameGuildId: string | null; status: string; verification: string; members: { userId: string; name: string; role: string; status: string; leftAt: string | null }[] }

export function VerifiedGuildsAdmin() {
  const [q, setQ] = useState('');
  const { data, reload } = useApi<{ items: GuildRow[] }>(`/cc/gaming/guilds?q=${encodeURIComponent(q)}`);
  const [openId, setOpenId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  async function act(id: string, action: 'suspend' | 'restore' | 'set-leader', userId?: string) {
    const note = action === 'suspend' ? (await askText('Reason (shown to the guild’s leaders):')) ?? '' : undefined;
    if (action === 'suspend' && !note) return;
    try { await api.post(`/cc/gaming/guilds/${id}/action`, { action, userId, note }); setMsg('Done.'); reload(); } catch (caught) { setMsg(errText(caught)); }
  }
  const ROLE: Record<string, string> = { OWNER: 'Leader', CAPTAIN: 'Elder', MEMBER: 'Member' };
  return (
    <Panel title="Verified guilds">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or Guild ID" className="field mb-3 max-w-xs" aria-label="Search guilds" />
      {msg && <p className="mb-3 rounded-xl bg-sand p-2 text-sm">{msg}</p>}
      <ul className="grid gap-2">
        {!data ? <li className="text-sm text-ink-muted">Loading…</li> : data.items.length === 0 ? <li className="text-sm text-ink-muted">No verified guilds yet.</li> : data.items.map((g) => (
          <li key={g.id} className="rounded-xl border border-line p-3 text-sm">
            <button type="button" onClick={() => setOpenId(openId === g.id ? null : g.id)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 text-left"><span><strong>{g.name}</strong> · {g.game} · ID {g.gameGuildId}</span><span className="font-bold">{g.status === 'SUSPENDED' ? 'Suspended' : `${g.members.filter((m) => m.status === 'ACTIVE').length} active`}</span></button>
            {openId === g.id && (
              <div className="mt-3 grid gap-2">
                <ul className="grid gap-1">{g.members.map((m) => <li key={m.userId} className="flex flex-wrap justify-between gap-2 rounded-lg bg-sand px-2 py-1"><span>{m.name} — {m.status === 'ACTIVE' ? ROLE[m.role] : `${m.status.toLowerCase()}${m.leftAt ? ` ${new Date(m.leftAt).toLocaleDateString('en-GB')}` : ''}`}</span>{m.status === 'ACTIVE' && m.role !== 'OWNER' && <button type="button" onClick={async () => (await askConfirm(`Record ${m.name} as the Guild Leader?`)) && act(g.id, 'set-leader', m.userId)} className="text-xs underline">Set as Leader</button>}</li>)}</ul>
                <div className="flex flex-wrap gap-2"><Link href={`/experiences/gaming/groups/${g.slug}`} className={`${btn} border border-line`}>Open page</Link>{g.status === 'SUSPENDED' ? <button type="button" onClick={() => act(g.id, 'restore')} className={`${btn} bg-acacia-600 text-white`}>Restore</button> : <button type="button" onClick={() => act(g.id, 'suspend')} className={`${btn} border border-line text-danger`}>Suspend</button>}</div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

interface MatchRow { id: string; kind: string; game: string; mode: string | null; status: string; scheduledAt: string | null; resultStatus: string; home: string; away: string; homeScore: number | null; awayScore: number | null; reportedSide: string | null; disputeNote: string | null; evidence: { index: number; name: string; side: string | null }[] }
const RESULT: Record<string, string> = { NONE: 'No result', REPORTED: 'Reported', CONFIRMED: 'Confirmed', DISPUTED: 'Disputed', VERIFIED: 'Verified', VOID: 'Void' };

export function MatchesAdmin({ initialId }: { initialId?: string | null }) {
  const [result, setResult] = useState('DISPUTED');
  const { data, reload } = useApi<{ items: MatchRow[] }>(`/cc/gaming/matches?result=${result}`);
  const [openId, setOpenId] = useState<string | null>(initialId ?? null);
  const [msg, setMsg] = useState<string | null>(null);
  async function verify(id: string, decision: 'VERIFY' | 'VOID') {
    let homeScore: number | undefined;
    let awayScore: number | undefined;
    if (decision === 'VERIFY') {
      const s = (await askText('Verified score, home–away (e.g. 2-1):')) ?? '';
      const m = s.match(/^(\d+)\D+(\d+)$/);
      if (!m) return;
      homeScore = Number(m[1]);
      awayScore = Number(m[2]);
    }
    const note = (await askText('Decision note (sent to both sides):')) ?? '';
    if (note.length < 3) return;
    try { await api.post(`/cc/gaming/matches/${id}/verify`, { decision, homeScore, awayScore, note }); setMsg('Decision recorded.'); reload(); } catch (caught) { setMsg(errText(caught)); }
  }
  async function open(id: string, index: number) {
    const r = await api.get<{ url: string }>(`/cc/gaming/matches/${id}/evidence/${index}`).catch(() => null);
    if (r?.url) window.open(r.url, '_blank', 'noopener');
  }
  return (
    <Panel title="Matches & result disputes">
      <p className="mb-3 text-sm text-ink-muted">Only results both sides confirmed, or that you verify here, count in rankings. A countdown ending never decides a winner.</p>
      <div className="mb-3 flex flex-wrap gap-2">{['DISPUTED', 'REPORTED', 'CONFIRMED', 'VERIFIED', 'VOID', ''].map((s) => <button key={s} type="button" onClick={() => setResult(s)} className={`chip ${result === s ? 'chip-active' : ''}`}>{s ? RESULT[s] : 'All'}</button>)}</div>
      {msg && <p className="mb-3 rounded-xl bg-sand p-2 text-sm">{msg}</p>}
      <ul className="grid gap-2">
        {!data ? <li className="text-sm text-ink-muted">Loading…</li> : data.items.length === 0 ? <li className="text-sm text-ink-muted">Nothing here.</li> : data.items.map((m) => (
          <li key={m.id} className="rounded-xl border border-line p-3 text-sm">
            <button type="button" onClick={() => setOpenId(openId === m.id ? null : m.id)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 text-left"><span><strong>{m.home}</strong> vs <strong>{m.away}</strong> · {m.game}{m.mode ? ` · ${m.mode}` : ''} · {m.kind === 'GUILD' ? 'guild match' : 'Match Finder'}</span><span className="font-bold">{RESULT[m.resultStatus]}</span></button>
            {openId === m.id && (
              <div className="mt-3 grid gap-2">
                <p>Status {m.status.toLowerCase()} · {m.scheduledAt ? new Date(m.scheduledAt).toLocaleString('en-GB') : 'no agreed time'} · reported {m.homeScore ?? '–'}–{m.awayScore ?? '–'}{m.reportedSide ? ` by ${m.reportedSide === 'HOME' ? m.home : m.away}` : ''}</p>
                {m.disputeNote && <p className="whitespace-pre-line rounded-lg bg-[#fff8e6] p-2">{m.disputeNote}</p>}
                {m.evidence.length > 0 && <p>Evidence: {m.evidence.map((e) => <button key={e.index} type="button" onClick={() => open(m.id, e.index)} className="mr-2 underline">📎 {e.side ? `${e.side === 'HOME' ? m.home : m.away}: ` : ''}{e.name}</button>)}</p>}
                {!['CONFIRMED', 'VERIFIED'].includes(m.resultStatus) && m.status !== 'CANCELLED' && (
                  <div className="flex flex-wrap gap-2"><button type="button" onClick={() => verify(m.id, 'VERIFY')} className={`${btn} bg-acacia-600 text-white`}>Verify a score</button><button type="button" onClick={() => verify(m.id, 'VOID')} className={`${btn} border border-line text-danger`}>Void the result</button></div>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function RankingAdmin() {
  const { data, reload } = useApi<{ rules: { win: number; draw: number; loss: number; note: string } }>('/cc/gaming/ranking');
  const [f, setF] = useState<{ win: number; draw: number; loss: number; note: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const form = f ?? data?.rules ?? null;
  return (
    <Panel title="Ranking rules">
      {!form ? <p className="text-sm text-ink-muted">Loading…</p> : (
        <div className="grid gap-3 text-sm">
          <div className="grid grid-cols-3 gap-3 sm:max-w-md">
            {(['win', 'draw', 'loss'] as const).map((k) => <label key={k} className="grid gap-1 font-semibold capitalize">{k} points<input type="number" value={form[k]} onChange={(e) => setF({ ...form, [k]: Number(e.target.value) })} className="field" /></label>)}
          </div>
          <label className="grid gap-1 font-semibold">Methodology shown on the leaderboard<textarea rows={3} value={form.note} onChange={(e) => setF({ ...form, note: e.target.value })} className="field" /></label>
          {msg && <p className="rounded-xl bg-sand p-2">{msg}</p>}
          <button type="button" className={`${btn} justify-self-start bg-acacia-600 text-white`} onClick={async () => { try { await api.put('/cc/gaming/ranking', form); setMsg('Saved. Rankings recalculate from counted results.'); setF(null); reload(); } catch (caught) { setMsg(errText(caught)); } }}>Save</button>
        </div>
      )}
    </Panel>
  );
}
