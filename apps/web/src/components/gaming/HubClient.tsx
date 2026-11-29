'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { uploadFile } from '@/lib/upload';
import { DarkEmpty, FIELD, GHOST_BTN, GOLD_BTN, GameEmblem, GamingCardView, GuildLogo, PANEL, type GamingCardData, type MatchCardData } from './HubUI';

/* ------------------------------------------------------------------ */
/* Shared bits                                                         */
/* ------------------------------------------------------------------ */

export interface HubGame { id: string; name: string; slug: string; supportsGuilds: boolean; modes: { key: string; label: string }[]; playerIdLabel: string; playerIdRequired: boolean; guildIdLabel: string; statFields: { key: string; label: string }[]; coverImage: string | null }

/** A game's uploaded artwork when there is some, otherwise its emblem. */
export function GameIcon({ game, size = 36 }: { game: { name: string; slug: string; coverImage: string | null }; size?: number }) {
  if (!game.coverImage) return <GameEmblem slug={game.slug} name={game.name} size={size} />;
  return <GuildLogo name={game.name} logoUrl={game.coverImage} size={size} />;
}

/**
 * The games in the hub: a small list, remembered for this visit (and on this
 * device for a few hours), so forms open at once instead of waiting.
 */
const GAMES_CACHE_KEY = 'enhakkore.games.v2';
let gamesMemory: HubGame[] | null = null;
function cachedGames(): HubGame[] | null {
  if (gamesMemory) return gamesMemory;
  try {
    const raw = JSON.parse(window.localStorage.getItem(GAMES_CACHE_KEY) ?? 'null') as { at: number; games: HubGame[] } | null;
    if (raw && Date.now() - raw.at < 6 * 3600_000) return (gamesMemory = raw.games);
  } catch {
    /* no copy */
  }
  return null;
}
export function useHubGames() {
  const [games, setGames] = useState<HubGame[] | null>(null);
  useEffect(() => {
    const known = cachedGames();
    if (known) setGames(known);
    api
      .get<{ games: HubGame[] }>('/public/gaming/game-settings', { token: null })
      .then((d) => {
        gamesMemory = d.games;
        setGames(d.games);
        try { window.localStorage.setItem(GAMES_CACHE_KEY, JSON.stringify({ at: Date.now(), games: d.games })); } catch { /* storage unavailable */ }
      })
      .catch(() => setGames((v) => v ?? []));
  }, []);
  return games;
}

const message = (caught: unknown, fallback: string) => (caught instanceof ApiError ? Object.values(caught.fields)[0] ?? caught.message : fallback);

function SignInFirst({ next, text }: { next: string; text: string }) {
  return (
    <div className={`${PANEL} p-5 text-center`}>
      <p className="font-semibold text-white">{text}</p>
      <p className="mt-1 text-sm text-white/60">One Enhakkore account for everything — no separate gaming account.</p>
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        <Link href={`/signin?next=${encodeURIComponent(next)}`} className={GOLD_BTN}>Sign in</Link>
        <Link href={`/join?next=${encodeURIComponent(next)}`} className={GHOST_BTN}>Create a free account</Link>
      </div>
    </div>
  );
}

/** Upload one picture; shows progress and returns its address (public) or asset (private). */
function UploadButton({ kind, label, onDone, accept = 'image/jpeg,image/png,image/webp', busyLabel = 'Uploading…' }: { kind: 'GAMING_CARD' | 'GAMING_EVIDENCE'; label: string; onDone: (file: { url: string | null; assetId: string; format: string; fileName: string }) => void; accept?: string; busyLabel?: string }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col gap-1">
      <label className={`${GHOST_BTN} cursor-pointer`}>
        <input
          type="file"
          accept={accept}
          className="sr-only"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            setError(null);
            setProgress(0);
            try {
              const stored = await uploadFile(kind, file, setProgress);
              onDone({ url: stored.url, assetId: stored.assetId, format: stored.format, fileName: stored.fileName });
            } catch (caught) {
              setError(message(caught, 'That upload did not work. Try a smaller picture.'));
            } finally {
              setProgress(null);
            }
          }}
        />
        {progress !== null ? `${busyLabel} ${Math.round(progress * 100)}%` : label}
      </label>
      {error && <span role="alert" className="text-xs text-[#ff9b9b]">{error}</span>}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Gaming cards (Account Centre → Gaming → Cards)                      */
/* ------------------------------------------------------------------ */

export function MyGamingCards() {
  const games = useHubGames();
  const { user } = useSession();
  const [cards, setCards] = useState<GamingCardData[] | null>(null);
  const [editing, setEditing] = useState<{ gameId: string; card?: GamingCardData } | null>(null);
  const load = useCallback(() => api.get<{ items: GamingCardData[] }>('/gaming/cards/mine').then((d) => setCards(d.items)).catch(() => setCards([])), []);
  useEffect(() => void load(), [load]);
  // Deep links: ?new=1&game=<id> opens the editor straight away.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('new') && cards && !editing) {
      const gameId = params.get('game') ?? '';
      const existing = cards.find((c) => c.game.id === gameId);
      setEditing({ gameId, card: existing });
      // Only once: after saving, the list shows instead of reopening the editor.
      window.history.replaceState(null, '', '/account/gaming?tab=cards');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards]);

  if (editing) {
    return <CardEditor games={games ?? []} initial={editing} avatar={user?.avatarUrl ?? null} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />;
  }
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-white/70">One card per game, all on your one Enhakkore account. Guild details appear automatically from your current guild.</p>
        <button type="button" onClick={() => setEditing({ gameId: '' })} className={GOLD_BTN}>＋ Create game profile</button>
      </div>
      {cards === null ? <p className="text-sm text-white/60">Loading your cards…</p> : cards.length === 0 ? (
        <DarkEmpty title="No gaming cards yet" body="Create a card for each game you play: pick the game, add your in-game name and ID, and a screenshot of your profile." />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((card) => (
            <li key={card.id}>
              <GamingCardView card={card} footer={<div className="flex gap-2"><button type="button" onClick={() => setEditing({ gameId: card.game.id, card })} className={`${GHOST_BTN} flex-1`}>Edit card</button><Link href={`/experiences/gaming/games/${card.game.slug}`} className={`${GHOST_BTN} flex-1`}>Game hub</Link></div>} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CardEditor({ games, initial, avatar, onCancel, onSaved }: { games: HubGame[]; initial: { gameId: string; card?: GamingCardData }; avatar: string | null; onCancel: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(initial.gameId ? 2 : 1);
  const [gameId, setGameId] = useState(initial.gameId);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState({ gameUsername: initial.card?.gameUsername ?? '', playerId: initial.card?.playerId ?? '', screenshotUrl: initial.card?.screenshotUrl ?? '', photoUrl: initial.card && !initial.card.usesAccountPhoto ? initial.card.photoUrl ?? '' : '', stats: Object.fromEntries((initial.card?.stats ?? []).map((s) => [s.key, s.value])) as Record<string, string> });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const game = games.find((g) => g.id === gameId);
  const shown = games.filter((g) => !search || g.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className={`${PANEL} p-4`}>
      <ol className="mb-4 flex items-center gap-2 text-xs" aria-label="Steps">
        {['Game', 'Details', 'Preview'].map((label, i) => (
          <li key={label} className={`flex items-center gap-1.5 ${step === i + 1 ? 'font-bold text-zone-cyan' : 'text-white/55'}`}><span className={`flex h-6 w-6 items-center justify-center rounded-full ${step >= i + 1 ? 'bg-zone-cyan text-zone-bg' : 'bg-white/10'}`}>{i + 1}</span>{label}</li>
        ))}
      </ol>
      {step === 1 && (
        <div>
          <h2 className="text-lg font-bold text-white">Select game</h2>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search more games…" className={`${FIELD} mt-2`} aria-label="Search games" />
          {games.length === 0 ? <p className="mt-3 text-sm text-white/60">Loading games…</p> : (
            <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {shown.map((g) => (
                <li key={g.id}><button type="button" aria-pressed={gameId === g.id} onClick={() => setGameId(g.id)} className={`flex min-h-14 w-full items-center gap-2 rounded-xl border p-2 text-left text-sm font-semibold text-white ${gameId === g.id ? 'border-zone-cyan bg-zone-cyan/15' : 'border-white/15 hover:border-white/40'}`}><GameIcon game={g} size={36} />{g.name}</button></li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex justify-between gap-2"><button type="button" onClick={onCancel} className={GHOST_BTN}>Cancel</button><button type="button" disabled={!gameId} onClick={() => setStep(2)} className={GOLD_BTN}>Next →</button></div>
        </div>
      )}
      {step === 2 && game && (
        <form onSubmit={(e) => { e.preventDefault(); setStep(3); }} className="grid gap-3">
          <h2 className="text-lg font-bold text-white">{game.name} details</h2>
          <label className="grid gap-1 text-sm font-semibold text-white">Your name in {game.name}<input required maxLength={40} value={form.gameUsername} onChange={(e) => setForm({ ...form, gameUsername: e.target.value })} className={FIELD} /></label>
          <label className="grid gap-1 text-sm font-semibold text-white">{game.playerIdLabel}{game.playerIdRequired ? '' : ' (optional)'}<input required={game.playerIdRequired} maxLength={40} value={form.playerId} onChange={(e) => setForm({ ...form, playerId: e.target.value })} className={FIELD} inputMode="text" /></label>
          <div className="grid gap-1 text-sm text-white">
            <span className="font-semibold">Screenshot of your in-game profile</span>
            <span className="text-xs text-white/60">It shows on your card so others can recognise you. Do not include private messages or payment details.</span>
            <div className="flex flex-wrap items-center gap-2">
              <UploadButton kind="GAMING_CARD" label={form.screenshotUrl ? 'Replace screenshot' : 'Upload screenshot'} onDone={(f) => setForm((v) => ({ ...v, screenshotUrl: f.url ?? '' }))} />
              {form.screenshotUrl && <span className="text-xs text-zone-lime">✓ Screenshot added</span>}
            </div>
          </div>
          <fieldset className="grid gap-2 text-sm text-white">
            <legend className="font-semibold">Photo on the card</legend>
            <label className="flex min-h-11 items-center gap-2"><input type="radio" name="photo" checked={!form.photoUrl} onChange={() => setForm({ ...form, photoUrl: '' })} className="h-5 w-5" /> My Enhakkore profile photo{avatar ? '' : ' (you have none yet)'}</label>
            <div className="flex flex-wrap items-center gap-2"><UploadButton kind="GAMING_CARD" label="Upload a different photo" onDone={(f) => setForm((v) => ({ ...v, photoUrl: f.url ?? '' }))} />{form.photoUrl && <span className="text-xs text-zone-lime">✓ New photo chosen</span>}</div>
          </fieldset>
          {game.statFields.length > 0 && (
            <fieldset className="grid gap-2 text-sm text-white">
              <legend className="font-semibold">Statistics (optional)</legend>
              <p className="text-xs text-white/60">Shown as “stated by the player”. Enhakkore match results are added automatically.</p>
              <div className="grid grid-cols-3 gap-2">{game.statFields.map((f) => <label key={f.key} className="grid gap-1 text-xs">{f.label}<input maxLength={20} value={form.stats[f.key] ?? ''} onChange={(e) => setForm({ ...form, stats: { ...form.stats, [f.key]: e.target.value } })} className={FIELD} /></label>)}</div>
            </fieldset>
          )}
          <div className="flex justify-between gap-2"><button type="button" onClick={() => (initial.gameId ? onCancel() : setStep(1))} className={GHOST_BTN}>← Back</button><button className={GOLD_BTN}>Preview →</button></div>
        </form>
      )}
      {step === 3 && game && (
        <div className="grid gap-3">
          <h2 className="text-lg font-bold text-white">Preview</h2>
          <div className="max-w-sm">
            <GamingCardView card={{ id: 'preview', game: { id: game.id, name: game.name, slug: game.slug, coverImage: game.coverImage, supportsGuilds: game.supportsGuilds }, owner: null, isMine: true, gameUsername: form.gameUsername, playerId: form.playerId || null, playerIdLabel: game.playerIdLabel, photoUrl: form.photoUrl || avatar, usesAccountPhoto: !form.photoUrl, screenshotUrl: form.screenshotUrl || null, stats: game.statFields.filter((f) => form.stats[f.key]).map((f) => ({ key: f.key, label: f.label, value: form.stats[f.key]! })), guild: initial.card?.guild ?? null, record: initial.card?.record ?? { played: 0, wins: 0, draws: 0, losses: 0 } }} />
          </div>
          {game.supportsGuilds && <p className="text-xs text-white/60">Your guild and title are added from your guild membership — they cannot be typed in here.</p>}
          {error && <p role="alert" className="text-sm text-[#ff9b9b]">{error}</p>}
          <div className="flex justify-between gap-2">
            <button type="button" onClick={() => setStep(2)} className={GHOST_BTN}>← Edit</button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await api.put('/gaming/cards', { gameId: game.id, gameUsername: form.gameUsername, playerId: form.playerId, screenshotUrl: form.screenshotUrl, photoUrl: form.photoUrl, stats: form.stats });
                  onSaved();
                } catch (caught) {
                  setError(message(caught, 'The card could not be saved.'));
                } finally {
                  setBusy(false);
                }
              }}
              className={GOLD_BTN}
            >
              {busy ? 'Saving…' : 'Save card'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Guild registration                                                  */
/* ------------------------------------------------------------------ */

export function GuildRegister() {
  const { status } = useSession();
  const params = useSearchParams();
  const router = useRouter();
  const games = useHubGames();
  const guildGames = (games ?? []).filter((g) => g.supportsGuilds);
  const [countries, setCountries] = useState<{ id: string; name: string }[]>([]);
  const [step, setStep] = useState(1);
  const [form, setForm] = useState({ gameId: params.get('game') ?? '', guildName: '', gameGuildId: '', applicantPlayerId: '', applicantUsername: '', applicantRole: 'LEADER' as 'LEADER' | 'ELDER', countryId: '', city: '', modes: [] as string[], foundedOn: '', logoUrl: '', note: '' });
  const [evidence, setEvidence] = useState<{ assetId: string; format: string; name: string; kind: 'GUILD' | 'PROFILE' | 'OTHER' }[]>([]);
  const [members, setMembers] = useState<{ username: string; name: string | null; found: boolean | null }[]>([]);
  const [memberInput, setMemberInput] = useState('');
  const addMembers = (raw: string) => {
    const names = raw.split(/[\s,;]+/).map((u) => u.trim().replace(/^@/, '').toLowerCase()).filter((u) => /^[a-z0-9._]{2,20}$/.test(u));
    const fresh = names.filter((u, i) => names.indexOf(u) === i && !members.some((m) => m.username === u)).slice(0, 100 - members.length);
    if (!fresh.length) return;
    setMembers((list) => [...list, ...fresh.map((username) => ({ username, name: null, found: null }))]);
    setMemberInput('');
    for (const username of fresh) {
      api.get<{ name?: string; displayName?: string }>(`/public/u/${username}`)
        .then((p) => setMembers((list) => list.map((m) => (m.username === username ? { ...m, found: true, name: p.displayName ?? p.name ?? null } : m))))
        .catch(() => setMembers((list) => list.map((m) => (m.username === username ? { ...m, found: false } : m))));
    }
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => void api.get<{ id: string; name: string }[]>('/public/countries', { token: null }).then(setCountries).catch(() => undefined), []);
  const game = guildGames.find((g) => g.id === form.gameId);
  const set = (k: keyof typeof form, v: string | string[]) => setForm((f) => ({ ...f, [k]: v }));

  if (status === 'loading') return <p className="text-sm text-white/60">Loading…</p>;
  if (status !== 'authenticated') return <SignInFirst next="/experiences/gaming/guilds/register" text="Sign in to register your guild." />;
  if (done) {
    return (
      <div className={`${PANEL} p-5`}>
        <p className="text-lg font-bold text-white">Application sent ✓</p>
        <p className="mt-1 text-sm text-white/70">The gaming team checks the screenshots and your role. Your guild is listed as verified only after approval — you will get a notification either way. Once approved, open the guild page to recruit: share the invite link or add players by username.</p>
        <div className="mt-3 flex flex-wrap gap-2"><Link href="/account/gaming?tab=guilds" className={GOLD_BTN}>See my applications</Link><Link href="/experiences/gaming/guilds" className={GHOST_BTN}>Guild Directory</Link></div>
      </div>
    );
  }
  const step1ok = form.gameId && form.guildName.trim().length >= 2 && form.gameGuildId.trim().length >= 3 && form.applicantPlayerId.trim().length >= 3;
  const step2ok = evidence.some((e) => e.kind === 'GUILD') && evidence.some((e) => e.kind === 'PROFILE');
  return (
    <div className={`${PANEL} p-4`}>
      <ol className="mb-4 flex items-center gap-2 text-xs" aria-label="Steps">
        {['Details', 'Verification', 'Members', 'Review'].map((label, i) => (
          <li key={label} className={`flex items-center gap-1.5 ${step === i + 1 ? 'font-bold text-zone-cyan' : 'text-white/55'}`}><span className={`flex h-6 w-6 items-center justify-center rounded-full ${step >= i + 1 ? 'bg-zone-cyan text-zone-bg' : 'bg-white/10'}`}>{i + 1}</span>{label}</li>
        ))}
      </ol>
      {step === 1 && (
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (step1ok) setStep(2); }}>
          <p className="rounded-xl border border-zone-cyan/30 bg-zone-cyan/10 p-3 text-xs text-white/85">For guilds that already exist in the game. Only the Guild Leader, or an Elder the Leader authorised, may apply. Each in-game guild can be registered once.</p>
          <label className="grid gap-1 text-sm font-semibold text-white">Game
            <select required aria-label="Game" value={form.gameId} onChange={(e) => set('gameId', e.target.value)} className={FIELD}>
              <option value="">{games === null ? 'Loading games…' : 'Choose the game'}</option>
              {guildGames.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-semibold text-white">Guild name<input required minLength={2} maxLength={60} value={form.guildName} onChange={(e) => set('guildName', e.target.value)} className={FIELD} /></label>
            <label className="grid gap-1 text-sm font-semibold text-white">{game?.guildIdLabel ?? 'Guild ID'} (as shown in the game)<input required minLength={3} maxLength={40} value={form.gameGuildId} onChange={(e) => set('gameGuildId', e.target.value)} className={FIELD} /></label>
            <label className="grid gap-1 text-sm font-semibold text-white">Your {game?.playerIdLabel ?? 'player ID'}<input required minLength={3} maxLength={40} value={form.applicantPlayerId} onChange={(e) => set('applicantPlayerId', e.target.value)} className={FIELD} /></label>
            <label className="grid gap-1 text-sm font-semibold text-white">Your in-game name<input maxLength={40} value={form.applicantUsername} onChange={(e) => set('applicantUsername', e.target.value)} className={FIELD} /></label>
          </div>
          <fieldset className="grid gap-2 text-sm text-white">
            <legend className="font-semibold">Your role in the guild</legend>
            <label className="flex min-h-11 items-center gap-2"><input type="radio" checked={form.applicantRole === 'LEADER'} onChange={() => set('applicantRole', 'LEADER')} className="h-5 w-5" /> Guild Leader</label>
            <label className="flex min-h-11 items-center gap-2"><input type="radio" checked={form.applicantRole === 'ELDER'} onChange={() => set('applicantRole', 'ELDER')} className="h-5 w-5" /> Elder, authorised by the Leader</label>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="grid gap-1 text-sm font-semibold text-white">Country<select value={form.countryId} onChange={(e) => set('countryId', e.target.value)} className={FIELD}><option value="">Choose</option>{countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label className="grid gap-1 text-sm font-semibold text-white">City or region (optional)<input maxLength={80} value={form.city} onChange={(e) => set('city', e.target.value)} className={FIELD} /></label>
            <label className="grid gap-1 text-sm font-semibold text-white">Founded (month)<input type="month" value={form.foundedOn} onChange={(e) => set('foundedOn', e.target.value)} className={FIELD} /></label>
          </div>
          {game && game.modes.length > 0 && (
            <fieldset className="text-sm text-white">
              <legend className="font-semibold">Competition modes</legend>
              <div className="mt-1 flex flex-wrap gap-2">{game.modes.map((m) => <label key={m.key} className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-full border px-3 ${form.modes.includes(m.key) ? 'border-zone-cyan bg-zone-cyan/15' : 'border-white/20'}`}><input type="checkbox" checked={form.modes.includes(m.key)} onChange={(e) => set('modes', e.target.checked ? [...form.modes, m.key] : form.modes.filter((x) => x !== m.key))} className="h-4 w-4" />{m.label}</label>)}</div>
            </fieldset>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm text-white">
            <UploadButton kind="GAMING_CARD" label={form.logoUrl ? 'Replace guild logo' : 'Upload guild logo (optional)'} onDone={(f) => set('logoUrl', f.url ?? '')} />
            {form.logoUrl && <span className="text-xs text-zone-lime">✓ Logo added</span>}
          </div>
          <div className="flex justify-end"><button disabled={!step1ok} className={GOLD_BTN}>Next →</button></div>
        </form>
      )}
      {step === 2 && (
        <div className="grid gap-3 text-white">
          <h2 className="text-lg font-bold">Verification screenshots</h2>
          <p className="text-sm text-white/70">These stay private: only the Enhakkore gaming team can open them.</p>
          {([['GUILD', 'Screenshot of the guild in the game', 'It must show the guild name, Guild ID and the leadership.'], ['PROFILE', 'Screenshot of your own profile', 'It must show your player ID and your role in the guild.'], ['OTHER', 'Anything else (optional)', 'For example a message from the Leader authorising you.']] as const).map(([kind, title, hint]) => (
            <div key={kind} className="rounded-xl border border-white/10 p-3">
              <p className="font-semibold">{title}</p>
              <p className="text-xs text-white/60">{hint}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <UploadButton kind="GAMING_EVIDENCE" label="Upload" accept="image/jpeg,image/png,image/webp,application/pdf" onDone={(f) => setEvidence((list) => [...list, { assetId: f.assetId, format: f.format, name: f.fileName || title, kind }])} />
                {evidence.filter((e) => e.kind === kind).map((e) => <span key={e.assetId} className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-1 text-xs">✓ {e.name.slice(0, 24)}<button type="button" aria-label="Remove" onClick={() => setEvidence((list) => list.filter((x) => x.assetId !== e.assetId))} className="px-1 text-white/70">✕</button></span>)}
              </div>
            </div>
          ))}
          <div className="flex justify-between gap-2"><button type="button" onClick={() => setStep(1)} className={GHOST_BTN}>← Back</button><button type="button" disabled={!step2ok} onClick={() => setStep(3)} className={GOLD_BTN}>Next →</button></div>
        </div>
      )}
      {step === 3 && (
        <div className="grid gap-3 text-white">
          <h2 className="text-lg font-bold">Register your members <span className="text-sm font-normal text-white/60">(optional)</span></h2>
          <p className="text-sm text-white/70">Add the Enhakkore usernames of your guild members. They get an invitation as soon as the guild is approved and join in one tap. You can also do this later: after approval the guild page has an invite link and “Add players”.</p>
          <form onSubmit={(e) => { e.preventDefault(); addMembers(memberInput); }} className="flex gap-2">
            <input value={memberInput} onChange={(e) => setMemberInput(e.target.value)} onPaste={(e) => { const text = e.clipboardData.getData('text'); if (/[\s,;]/.test(text.trim())) { e.preventDefault(); addMembers(text); } }} placeholder="@username (paste a list to add many)" aria-label="Member username" autoComplete="off" className={FIELD} />
            <button className={GOLD_BTN}>Add</button>
          </form>
          {members.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {members.map((m) => (
                <li key={m.username} className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-sm ${m.found === false ? 'border-[#ff6b8a]/60 text-[#ffb3c2]' : m.found ? 'border-zone-lime/50' : 'border-white/20'}`}>
                  <span>@{m.username}</span>
                  <span className="text-xs text-white/60">{m.found === null ? '…' : m.found ? `✓ ${m.name ?? 'found'}` : 'not on Enhakkore yet'}</span>
                  <button type="button" aria-label={`Remove @${m.username}`} onClick={() => setMembers((list) => list.filter((x) => x.username !== m.username))} className="px-1 text-white/70">✕</button>
                </li>
              ))}
            </ul>
          )}
          {members.some((m) => m.found === false) && <p className="text-xs text-white/60">Members not on Enhakkore yet can sign up for free and join with your invite link after approval.</p>}
          <div className="flex justify-between gap-2"><button type="button" onClick={() => setStep(2)} className={GHOST_BTN}>← Back</button><button type="button" onClick={() => setStep(4)} className={GOLD_BTN}>{members.length ? 'Next →' : 'Skip for now →'}</button></div>
        </div>
      )}
      {step === 4 && (
        <div className="grid gap-3 text-white">
          <h2 className="text-lg font-bold">Review and submit</h2>
          <dl className="grid gap-1 text-sm sm:grid-cols-2">
            {[['Game', game?.name], ['Guild', form.guildName], [game?.guildIdLabel ?? 'Guild ID', form.gameGuildId], ['Your role', form.applicantRole === 'LEADER' ? 'Guild Leader' : 'Authorised Elder'], ['Your ID', form.applicantPlayerId], ['Country', countries.find((c) => c.id === form.countryId)?.name ?? '—'], ['Modes', form.modes.join(', ') || '—'], ['Screenshots', String(evidence.length)], ['Members to invite', String(members.filter((m) => m.found !== false).length)]].map(([k, v]) => <div key={k} className="flex justify-between gap-2 border-b border-white/10 py-1"><dt className="text-white/60">{k}</dt><dd className="text-right font-semibold">{v}</dd></div>)}
          </dl>
          <label className="grid gap-1 text-sm font-semibold">Note for the gaming team (optional)<textarea maxLength={1500} rows={3} value={form.note} onChange={(e) => set('note', e.target.value)} className={`${FIELD} h-auto py-2`} /></label>
          {error && <p role="alert" className="text-sm text-[#ff9b9b]">{error}</p>}
          <div className="flex justify-between gap-2">
            <button type="button" onClick={() => setStep(3)} className={GHOST_BTN}>← Back</button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await api.post('/gaming/guild-applications', { ...form, evidence, inviteUsernames: members.filter((m) => m.found !== false).map((m) => m.username) });
                  setDone(true);
                } catch (caught) {
                  setError(message(caught, 'The application could not be sent.'));
                  if (caught instanceof ApiError && caught.code === 'guild_registered') setTimeout(() => router.push('/experiences/gaming/guilds'), 4000);
                } finally {
                  setBusy(false);
                }
              }}
              className={GOLD_BTN}
            >
              {busy ? 'Sending…' : 'Submit application'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Match Finder                                                        */
/* ------------------------------------------------------------------ */

export function MatchFinder() {
  const { status } = useSession();
  const params = useSearchParams();
  const router = useRouter();
  const games = useHubGames();
  const [game, setGame] = useState(params.get('game') ?? '');
  const [filters, setFilters] = useState({ q: '', country: '', city: '' });
  const [players, setPlayers] = useState<GamingCardData[] | null>(null);
  const [modes, setModes] = useState<{ key: string; label: string }[]>([]);
  const [challenge, setChallenge] = useState<GamingCardData | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const search = useCallback(async () => {
    if (!game || status !== 'authenticated') return;
    setPlayers(null);
    try {
      const d = await api.get<{ items: GamingCardData[]; game: { modes: { key: string; label: string }[] } }>(`/gaming/players?game=${game}&q=${encodeURIComponent(filters.q)}&country=${encodeURIComponent(filters.country)}&city=${encodeURIComponent(filters.city)}`);
      setPlayers(d.items);
      setModes(d.game.modes);
    } catch {
      setPlayers([]);
    }
  }, [game, filters, status]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void search(), [game, status]);

  if (status === 'loading') return <p className="text-sm text-white/60">Loading…</p>;
  if (status !== 'authenticated') return <SignInFirst next="/experiences/gaming/match-finder" text="Sign in to find players and send challenges." />;
  const selected = games?.find((g) => g.slug === game);
  return (
    <div className="grid gap-4">
      <form onSubmit={(e) => { e.preventDefault(); void search(); }} className={`${PANEL} grid gap-2 p-3 md:grid-cols-5`}>
        <label className="md:col-span-1"><span className="sr-only">Game</span>
          <select value={game} onChange={(e) => { setGame(e.target.value); router.replace(`/experiences/gaming/match-finder?game=${e.target.value}`); }} className={FIELD}>
            <option value="">Choose a game</option>
            {(games ?? []).map((g) => <option key={g.slug} value={g.slug}>{g.name}</option>)}
          </select>
        </label>
        <label><span className="sr-only">Name or ID</span><input value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} placeholder="Game name, ID or @username" className={FIELD} /></label>
        <label><span className="sr-only">Country</span><input value={filters.country} onChange={(e) => setFilters({ ...filters, country: e.target.value })} placeholder="Country" className={FIELD} /></label>
        <label><span className="sr-only">City</span><input value={filters.city} onChange={(e) => setFilters({ ...filters, city: e.target.value })} placeholder="City" className={FIELD} /></label>
        <button disabled={!game} className={GOLD_BTN}>Search players</button>
      </form>
      {notice && <p role="status" className="rounded-xl bg-[#22c55e]/15 p-3 text-sm text-[#bbf7d0]">{notice}</p>}
      {!game ? <DarkEmpty title="Choose a game to see players" body="Players appear here once they create a gaming card for that game. Only the city and country they chose are shown — never an exact location." /> : players === null ? <p className="text-sm text-white/60">Looking for players…</p> : players.length === 0 ? (
        <DarkEmpty title={`No ${selected?.name ?? ''} players match yet`} body="Invite friends to create their gaming card, or try a wider search." action={<Link href={`/account/gaming?tab=cards&new=1&game=${selected?.id ?? ''}`} className="text-sm font-semibold text-zone-cyan underline">Create your own card</Link>} />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {players.map((p) => (
            <li key={p.id}><GamingCardView card={p} footer={<div className="flex items-center justify-between gap-2"><span className="text-xs text-white/60">📍 {[p.owner?.city, p.owner?.country].filter(Boolean).join(', ') || 'Location not shared'}</span><button type="button" onClick={() => setChallenge(p)} className={GOLD_BTN}>⚔️ Challenge</button></div>} /></li>
          ))}
        </ul>
      )}
      {challenge && <ChallengeDialog card={challenge} modes={modes} onClose={() => setChallenge(null)} onSent={(id) => { setChallenge(null); setNotice('Challenge sent. You will be notified when they answer.'); router.push(`/experiences/gaming/matches/${id}`); }} />}
    </div>
  );
}

function ChallengeDialog({ card, modes, onClose, onSent }: { card: GamingCardData; modes: { key: string; label: string }[]; onClose: () => void; onSent: (id: string) => void }) {
  const [form, setForm] = useState({ mode: modes[0]?.key ?? '', proposedAt: '', message: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div role="dialog" aria-modal="true" aria-label={`Challenge ${card.gameUsername}`} className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 p-3 sm:items-center">
      <div className="w-full max-w-md rounded-2xl border border-white/15 bg-zone-panel p-4 text-white">
        <p className="text-lg font-bold">Challenge {card.gameUsername}</p>
        <p className="text-xs text-white/60">{card.game.name}</p>
        <div className="mt-3 grid gap-3">
          {modes.length > 0 && <label className="grid gap-1 text-sm font-semibold">Mode<select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })} className={FIELD}>{modes.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select></label>}
          <label className="grid gap-1 text-sm font-semibold">Proposed time (optional)<input type="datetime-local" value={form.proposedAt} onChange={(e) => setForm({ ...form, proposedAt: e.target.value })} className={FIELD} /></label>
          <label className="grid gap-1 text-sm font-semibold">Message (optional)<input maxLength={300} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} className={FIELD} placeholder="GG? Best of 3" /></label>
          {error && <p role="alert" className="text-sm text-[#ff9b9b]">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className={GHOST_BTN}>Cancel</button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  const r = await api.post<{ id: string }>('/gaming/challenges', { kind: 'PLAYER', gameId: card.game.id, opponentCardId: card.id, mode: form.mode, proposedAt: form.proposedAt ? new Date(form.proposedAt).toISOString() : '', message: form.message });
                  onSent(r.id);
                } catch (caught) {
                  setError(message(caught, 'The challenge could not be sent.'));
                  if (caught instanceof ApiError && caught.code === 'card_needed') setTimeout(() => (window.location.href = `/account/gaming?tab=cards&new=1&game=${card.game.id}`), 2500);
                } finally {
                  setBusy(false);
                }
              }}
              className={GOLD_BTN}
            >
              {busy ? 'Sending…' : 'Send challenge'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* A match                                                             */
/* ------------------------------------------------------------------ */

interface MatchDetailData {
  match: MatchCardData;
  details: null | {
    mySide: 'HOME' | 'AWAY' | null; onRoster: boolean; message: string | null; proposedAt: string | null; proposedByMe: boolean; homePublishOk: boolean; awayPublishOk: boolean; streamUrl: string | null;
    reportedSide: string | null; reportedHomeScore: number | null; reportedAwayScore: number | null; disputeNote: string | null; evidenceCount: number; conversationId: string | null;
    roster: { side: string; userId: string; name: string }[]; modes: { key: string; label: string }[];
  };
}

export function MatchDetail({ id }: { id: string }) {
  const { status } = useSession();
  const [data, setData] = useState<MatchDetailData | null | 'missing'>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [score, setScore] = useState({ home: '', away: '' });
  const [proposal, setProposal] = useState('');
  const [members, setMembers] = useState<{ userId: string; name: string }[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [evidence, setEvidence] = useState<{ assetId: string; format: string; name: string }[]>([]);
  const load = useCallback(() => api.get<MatchDetailData>(`/public/gaming/challenges/${id}`).then(setData).catch(() => setData('missing')), [id]);
  useEffect(() => {
    if (status !== 'loading') void load();
  }, [load, status]);
  const d = data && data !== 'missing' ? data : null;
  const mySide = d?.details?.mySide ?? null;
  // Guild matches: the side's active members, to pick the players from.
  useEffect(() => {
    if (!d || d.match.kind !== 'GUILD' || !mySide) return;
    const slug = mySide === 'HOME' ? d.match.home?.slug : d.match.away?.slug;
    if (!slug) return;
    api.get<{ members: { userId: string; name: string }[] }>(`/public/gaming/groups/${slug}`).then((g) => setMembers(g.members)).catch(() => undefined);
    setPicked(d.details!.roster.filter((r) => r.side === mySide).map((r) => r.userId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d?.match.id, mySide]);

  const act = async (path: string, body: unknown, done: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const r = await api.post<{ chatId?: string | null }>(`/gaming/challenges/${id}/${path}`, body);
      setNotice(done);
      if (r && r.chatId) window.location.href = `/account/chats/${r.chatId}`;
      else await load();
    } catch (caught) {
      setNotice(message(caught, 'That did not work.'));
    } finally {
      setBusy(false);
    }
  };

  if (data === null) return <p className="text-sm text-white/60">Loading the match…</p>;
  if (data === 'missing' || !d) return <DarkEmpty title="This match is not available" body="It may be private to the two sides, or it was removed." />;
  const m = d.match;
  const x = d.details;
  const counted = ['CONFIRMED', 'VERIFIED'].includes(m.resultStatus);
  const sideName = (s: string | null) => (s === 'HOME' ? m.home?.name : s === 'AWAY' ? m.away?.name : '');
  return (
    <div className="grid gap-4">
      <div className={`${PANEL} p-4`}>
        <p className="text-center text-xs font-bold uppercase tracking-wider text-zone-pink">{[m.game?.name, m.modeLabel, m.kind === 'GUILD' ? 'Guild vs guild' : 'Match Finder'].filter(Boolean).join(' · ')}</p>
        <div className="mt-3 flex items-center gap-3">
          {[m.home, m.away].map((s, i) => (
            <div key={i} className={`flex flex-1 flex-col items-center gap-1 text-center ${i === 1 ? 'order-3' : ''}`}>
              <GuildLogo name={s?.name ?? '?'} logoUrl={s?.logoUrl ?? s?.avatarUrl ?? null} size={64} />
              {m.kind === 'GUILD' && s?.slug ? <Link href={`/experiences/gaming/groups/${s.slug}`} className="inline-flex min-h-10 items-center font-bold text-white hover:underline">{s.name}</Link> : <span className="font-bold text-white">{s?.name}</span>}
            </div>
          ))}
          <span className="order-2 rounded-xl bg-black/30 px-3 py-2 font-display text-2xl text-zone-cyan">{counted ? `${m.homeScore}–${m.awayScore}` : 'VS'}</span>
        </div>
        <p className="mt-3 text-center text-sm text-white/75">
          {m.status === 'PENDING' ? 'Waiting for the challenge to be accepted' : m.status === 'DECLINED' ? 'Challenge declined' : m.status === 'CANCELLED' ? 'Cancelled' : counted ? (m.resultStatus === 'VERIFIED' ? 'Result verified by the Enhakkore gaming team' : 'Result confirmed by both sides') : m.scheduledAt ? new Date(m.scheduledAt).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : 'Time to be agreed'}
        </p>
        {m.streamUrl && <p className="mt-2 text-center"><a href={m.streamUrl} target="_blank" rel="noreferrer noopener" className="text-sm font-semibold text-zone-cyan underline">Watch the stream ↗</a></p>}
        {m.resultStatus === 'VOID' && <p className="mt-2 text-center text-xs text-white/60">The gaming team voided this result; it does not count.</p>}
      </div>

      {notice && <p role="status" className="rounded-xl bg-white/10 p-3 text-sm text-white">{notice}</p>}

      {x && (
        <div className="grid gap-3">
          {x.message && <p className="rounded-xl bg-white/5 p-3 text-sm text-white/80">“{x.message}”</p>}
          {x.conversationId && <Link href={`/account/chats/${x.conversationId}`} className={GOLD_BTN}>💬 Open the match chat</Link>}

          {m.status === 'PENDING' && mySide === 'AWAY' && (
            <div className={`${PANEL} flex flex-wrap items-center justify-between gap-2 p-3`}>
              <p className="text-sm text-white">{x.proposedAt ? `Proposed time: ${new Date(x.proposedAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Accept to open the match chat and agree the time.'}</p>
              <div className="flex gap-2"><button disabled={busy} onClick={() => act('respond', { accept: false }, 'Declined.')} className={GHOST_BTN}>Decline</button><button disabled={busy} onClick={() => act('respond', { accept: true }, 'Accepted.')} className={GOLD_BTN}>Accept</button></div>
            </div>
          )}
          {m.status === 'PENDING' && mySide === 'HOME' && <p className="text-sm text-white/70">Waiting for the other side to answer.</p>}

          {m.status === 'ACCEPTED' && mySide && (
            <>
              <div className={`${PANEL} grid gap-2 p-3`}>
                <p className="font-semibold text-white">Match time</p>
                {x.proposedAt && !x.proposedByMe && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zone-cyan/10 p-2 text-sm text-white"><span>New time proposed: {new Date(x.proposedAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span><button disabled={busy} onClick={() => act('schedule', { agree: true }, 'Time agreed.')} className={GOLD_BTN}>Agree</button></div>}
                {x.proposedAt && x.proposedByMe && <p className="text-xs text-white/60">You proposed {new Date(x.proposedAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} — waiting for the other side.</p>}
                <div className="flex flex-wrap gap-2"><input type="datetime-local" value={proposal} onChange={(e) => setProposal(e.target.value)} className={`${FIELD} max-w-xs`} aria-label="Propose a time" /><button disabled={busy || !proposal} onClick={() => act('schedule', { proposedAt: new Date(proposal).toISOString() }, 'Time proposed.')} className={GHOST_BTN}>Propose time</button></div>
              </div>

              {m.kind === 'GUILD' && (
                <div className={`${PANEL} grid gap-2 p-3`}>
                  <p className="font-semibold text-white">Your players <span className="text-xs font-normal text-white/60">(private to the two guilds)</span></p>
                  {members.length === 0 ? <p className="text-xs text-white/60">Loading your guild’s members…</p> : (
                    <div className="flex flex-wrap gap-2">{members.map((mm) => <label key={mm.userId} className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm text-white ${picked.includes(mm.userId) ? 'border-zone-cyan bg-zone-cyan/15' : 'border-white/20'}`}><input type="checkbox" checked={picked.includes(mm.userId)} onChange={(e) => setPicked(e.target.checked ? [...picked, mm.userId] : picked.filter((p) => p !== mm.userId))} className="h-4 w-4" />{mm.name}</label>)}</div>
                  )}
                  <button disabled={busy} onClick={() => act('roster', { userIds: picked }, 'Players saved. They were added to the match chat.')} className={`${GHOST_BTN} justify-self-start`}>Save players</button>
                  {x.roster.length > 0 && <p className="text-xs text-white/60">Picked: {x.roster.map((r) => `${r.name} (${sideName(r.side)})`).join(', ')}</p>}
                  <div className="mt-1 flex flex-wrap items-center gap-2 border-t border-white/10 pt-2 text-sm text-white">
                    <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={mySide === 'HOME' ? x.homePublishOk : x.awayPublishOk} onChange={(e) => act('publish', { ok: e.target.checked }, e.target.checked ? 'You agreed to publish the match card.' : 'Publishing withdrawn.')} className="h-5 w-5" /> Show the public match card</label>
                    <span className="text-xs text-white/60">{m.published ? 'Public now.' : 'Public once both guilds agree and the time is set.'}</span>
                  </div>
                </div>
              )}

              {!counted && (
                <div className={`${PANEL} grid gap-2 p-3`}>
                  <p className="font-semibold text-white">Result</p>
                  {m.resultStatus === 'REPORTED' && x.reportedSide !== mySide && (
                    <div className="grid gap-2 rounded-xl bg-zone-cyan/10 p-2 text-sm text-white">
                      <p>{sideName(x.reportedSide)} reported <strong>{x.reportedHomeScore}–{x.reportedAwayScore}</strong> ({m.home?.name} first).</p>
                      <div className="flex gap-2"><button disabled={busy} onClick={() => act('confirm', { agree: true }, 'Confirmed. The result counts.')} className={GOLD_BTN}>Confirm</button><button disabled={busy} onClick={() => { const note = window.prompt('Why is the score wrong? The gaming team will review it.') ?? ''; if (note) void act('confirm', { agree: false, note }, 'Disputed. The gaming team will review.'); }} className={GHOST_BTN}>Dispute</button></div>
                    </div>
                  )}
                  {m.resultStatus === 'REPORTED' && x.reportedSide === mySide && <p className="text-xs text-white/60">You reported {x.reportedHomeScore}–{x.reportedAwayScore}. Waiting for the other side to confirm.</p>}
                  {m.resultStatus === 'DISPUTED' && <p className="text-sm text-[#ffb4b4]">Disputed — the gaming team is reviewing the evidence. {x.disputeNote}</p>}
                  {['NONE', 'REPORTED'].includes(m.resultStatus) && (
                    <div className="grid gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-sm text-white">
                        <label className="flex items-center gap-1">{m.home?.name}<input inputMode="numeric" value={score.home} onChange={(e) => setScore({ ...score, home: e.target.value.replace(/\D/g, '') })} className={`${FIELD} w-16`} aria-label={`${m.home?.name} score`} /></label>
                        <span>–</span>
                        <label className="flex items-center gap-1"><input inputMode="numeric" value={score.away} onChange={(e) => setScore({ ...score, away: e.target.value.replace(/\D/g, '') })} className={`${FIELD} w-16`} aria-label={`${m.away?.name} score`} />{m.away?.name}</label>
                      </div>
                      <div className="flex flex-wrap items-center gap-2"><UploadButton kind="GAMING_EVIDENCE" label="Add a result screenshot" onDone={(f) => setEvidence((l) => [...l, { assetId: f.assetId, format: f.format, name: f.fileName }])} />{evidence.length > 0 && <span className="text-xs text-zone-lime">✓ {evidence.length} file{evidence.length === 1 ? '' : 's'}</span>}</div>
                      <button disabled={busy || score.home === '' || score.away === ''} onClick={() => act('result', { homeScore: Number(score.home), awayScore: Number(score.away), evidence }, 'Result sent to the other side.')} className={`${GOLD_BTN} justify-self-start`}>Report result</button>
                      <p className="text-xs text-white/55">A result counts only when the other side confirms it, or the gaming team verifies it. A countdown ending never decides a winner.</p>
                    </div>
                  )}
                </div>
              )}
              <button disabled={busy} onClick={() => window.confirm('Cancel this match?') && act('cancel', {}, 'Cancelled.')} className="justify-self-start text-sm text-white/60 underline">Cancel the match</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Account Centre lists                                                */
/* ------------------------------------------------------------------ */

interface MyMatch extends MatchCardData { mySide: 'HOME' | 'AWAY' | null; needsMe: boolean }

export function MyMatches({ kind }: { kind: 'PLAYER' | 'GUILD' }) {
  const [items, setItems] = useState<MyMatch[] | null>(null);
  useEffect(() => void api.get<{ items: MyMatch[] }>('/gaming/challenges/mine').then((d) => setItems(d.items.filter((m) => m.kind === kind))).catch(() => setItems([])), [kind]);
  if (items === null) return <p className="text-sm text-white/60">Loading…</p>;
  if (!items.length) return <DarkEmpty title={kind === 'PLAYER' ? 'No match requests yet' : 'No guild competitions yet'} body={kind === 'PLAYER' ? 'Find a player in Match Finder and send a challenge.' : 'Guild Leaders, and Elders allowed to run competitions, challenge other verified guilds from the guild’s page.'} action={kind === 'PLAYER' ? <Link href="/experiences/gaming/match-finder" className="text-sm font-semibold text-zone-cyan underline">Open Match Finder</Link> : <Link href="/experiences/gaming/guilds" className="text-sm font-semibold text-zone-cyan underline">Guild Directory</Link>} />;
  const label = (m: MyMatch) => (m.status === 'PENDING' ? (m.mySide === 'AWAY' ? 'Waiting for your answer' : 'Waiting for them') : m.status === 'ACCEPTED' ? (m.resultStatus === 'REPORTED' ? 'Result to confirm' : m.resultStatus === 'DISPUTED' ? 'Disputed' : 'Accepted') : m.status === 'COMPLETED' ? (m.resultStatus === 'VOID' ? 'Voided' : 'Completed') : m.status === 'DECLINED' ? 'Declined' : 'Cancelled');
  return (
    <ul className="grid gap-2">
      {items.map((m) => (
        <li key={m.id}>
          <Link href={`/experiences/gaming/matches/${m.id}`} className={`${PANEL} flex items-center gap-3 p-3 hover:border-zone-cyan/60`}>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-white">{m.home?.name} vs {m.away?.name}</span>
              <span className="block text-xs text-white/60">{[m.game?.name, m.modeLabel].filter(Boolean).join(' · ')}{m.scheduledAt ? ` · ${new Date(m.scheduledAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}</span>
            </span>
            <span className={`shrink-0 rounded-full px-2.5 py-1 text-[0.6875rem] font-bold ${m.needsMe ? 'bg-zone-cyan text-zone-bg' : 'bg-white/10 text-white/80'}`}>{label(m)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

interface Overview {
  cards: { id: string; game: { name: string; slug: string }; gameUsername: string }[];
  groups: { slug: string; name: string; kind: string; verified: boolean; logoUrl: string | null; game: string | null; status: string; role: string; roleLabel: string; leftAt: string | null }[];
  communities: { slug: string; name: string; game: string | null; status: string }[];
}

export function MyGuilds() {
  const [data, setData] = useState<Overview | null>(null);
  const [apps, setApps] = useState<{ id: string; guildName: string; gameGuildId: string; game: { name: string }; status: string; reviewNote: string | null; guildSlug: string | null }[] | null>(null);
  useEffect(() => {
    void api.get<Overview>('/gaming/me').then(setData).catch(() => undefined);
    void api.get<{ items: NonNullable<typeof apps> }>('/gaming/guild-applications/mine').then((d) => setApps(d.items)).catch(() => setApps([]));
  }, []);
  const active = useMemo(() => data?.groups.filter((g) => ['ACTIVE', 'PENDING', 'INVITED'].includes(g.status)) ?? [], [data]);
  const past = useMemo(() => data?.groups.filter((g) => ['LEFT', 'REMOVED', 'TRANSFERRED'].includes(g.status)) ?? [], [data]);
  const STATUS: Record<string, string> = { PENDING: 'Under review', MORE_INFO: 'More evidence needed', APPROVED: 'Approved', REJECTED: 'Not approved', WITHDRAWN: 'Withdrawn' };
  return (
    <div className="grid gap-6">
      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold text-white">My guilds, squads & teams</h2><Link href="/experiences/gaming/guilds" className="inline-flex min-h-10 items-center text-sm font-semibold text-zone-cyan">Find a guild →</Link></div>
        {data === null ? <p className="text-sm text-white/60">Loading…</p> : active.length === 0 ? <DarkEmpty title="You are not in a guild yet" body="Find a verified guild for your game and ask to join." /> : (
          <ul className="grid gap-2">{active.map((g) => <li key={g.slug}><Link href={`/experiences/gaming/groups/${g.slug}`} className={`${PANEL} flex items-center gap-3 p-3 hover:border-zone-cyan/60`}><GuildLogo name={g.name} logoUrl={g.logoUrl} size={40} /><span className="min-w-0 flex-1"><span className="block truncate font-semibold text-white">{g.name}{g.verified && <span className="ml-1 text-[#7fb2ff]">✓</span>}</span><span className="block text-xs text-white/60">{g.game ?? ''}</span></span><span className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-xs text-white">{g.status === 'ACTIVE' ? g.roleLabel : g.status === 'PENDING' ? 'Request sent' : 'Invited'}</span></Link></li>)}</ul>
        )}
      </section>
      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold text-white">Guild registrations</h2><Link href="/experiences/gaming/guilds/register" className="inline-flex min-h-10 items-center text-sm font-semibold text-zone-cyan">Register a guild →</Link></div>
        {apps === null ? <p className="text-sm text-white/60">Loading…</p> : apps.length === 0 ? <p className="text-sm text-white/60">You have not registered a guild.</p> : (
          <ul className="grid gap-2">{apps.map((a) => <li key={a.id} className={`${PANEL} p-3 text-sm text-white`}><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">{a.guildName} <span className="text-xs font-normal text-white/60">{a.game.name} · {a.gameGuildId}</span></span><span className="rounded-full bg-white/10 px-2.5 py-1 text-xs">{STATUS[a.status] ?? a.status}</span></div>{a.reviewNote && <p className="mt-1 text-xs text-white/70">Gaming team: {a.reviewNote}</p>}{a.status === 'MORE_INFO' && <MoreEvidence id={a.id} onDone={() => setApps((l) => l?.map((x) => (x.id === a.id ? { ...x, status: 'PENDING' } : x)) ?? null)} />}{a.guildSlug && <Link href={`/experiences/gaming/groups/${a.guildSlug}`} className="mt-1 inline-flex min-h-10 items-center text-xs font-semibold text-zone-cyan">Open the guild →</Link>}</li>)}</ul>
        )}
      </section>
      {(data?.communities.length ?? 0) > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-bold text-white">My gaming communities</h2>
          <ul className="grid gap-2">{data!.communities.map((c) => <li key={c.slug}><Link href={`/experiences/communities/${c.slug}`} className={`${PANEL} flex items-center justify-between gap-2 p-3 text-white hover:border-[#2f7bff]/60`}><span>{c.name} <span className="text-xs text-white/60">{c.game}</span></span><span className="text-xs text-white/70">{c.status === 'ACTIVE' ? 'Member' : 'Request sent'}</span></Link></li>)}</ul>
        </section>
      )}
      {past.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-bold text-white">History</h2>
          <ul className="grid gap-1 text-sm text-white/70">{past.map((g) => <li key={g.slug} className="flex justify-between gap-2 border-b border-white/10 py-1.5"><span>{g.name}</span><span className="text-xs">{g.status === 'REMOVED' ? 'Removed' : g.status === 'TRANSFERRED' ? 'Moved to another guild' : 'Left'}{g.leftAt ? ` · ${new Date(g.leftAt).toLocaleDateString('en-GB')}` : ''}</span></li>)}</ul>
        </section>
      )}
    </div>
  );
}

function MoreEvidence({ id, onDone }: { id: string; onDone: () => void }) {
  const [files, setFiles] = useState<{ assetId: string; format: string; name: string; kind: 'OTHER' }[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mt-2 grid gap-2 rounded-xl bg-white/5 p-2">
      <div className="flex flex-wrap items-center gap-2"><UploadButton kind="GAMING_EVIDENCE" label="Add a screenshot" accept="image/jpeg,image/png,image/webp,application/pdf" onDone={(f) => setFiles((l) => [...l, { assetId: f.assetId, format: f.format, name: f.fileName, kind: 'OTHER' }])} />{files.length > 0 && <span className="text-xs text-zone-lime">✓ {files.length}</span>}</div>
      <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1500} placeholder="Reply to the gaming team" className={FIELD} />
      {error && <p className="text-xs text-[#ff9b9b]">{error}</p>}
      <button type="button" disabled={!files.length && !note} onClick={async () => { try { await api.patch(`/gaming/guild-applications/${id}`, { evidence: files, note: note || undefined }); onDone(); } catch (caught) { setError(message(caught, 'Could not send.')); } }} className={`${GOLD_BTN} justify-self-start`}>Send to the gaming team</button>
    </div>
  );
}

interface ChatItem { id: string | null; title: string; href: string; category: string; game: string | null; archived: boolean; unreadCount: number; lastMessage: { body: string; createdAt: string; author?: { name: string } } | null }

const CHAT_FILTERS = [
  { key: 'ALL', label: 'All' },
  { key: 'GUILD', label: 'Guilds', match: ['GUILD', 'TEAM'] },
  { key: 'TOURNAMENT', label: 'Tournaments', match: ['TOURNAMENT'] },
  { key: 'COMPETITION', label: 'Competitions', match: ['COMPETITION'] },
  { key: 'COMMUNITY', label: 'Communities', match: ['COMMUNITY', 'STUDY_GROUP'] },
  { key: 'ACTIVITY', label: 'Activities & sessions', match: ['SESSION', 'ACTIVITY'] },
  { key: 'MATCH', label: 'Matches', match: ['MATCH', 'GAMING_TEMP'] },
  { key: 'UNREAD', label: 'Unread' },
  { key: 'ARCHIVED', label: 'Archived' },
] as const;
const CHAT_ICON: Record<string, string> = { GUILD: '🛡️', TEAM: '🛡️', TOURNAMENT: '🏆', COMPETITION: '⚔️', COMMUNITY: '👥', MATCH: '🎮', GAMING_TEMP: '⏱️', SESSION: '🕹️', ACTIVITY: '📅' };

/** Account Centre → Gaming Hub → Chats: every gaming conversation the member can open, in one list. */
export function GamingChats() {
  const [items, setItems] = useState<ChatItem[] | null>(null);
  const [filter, setFilter] = useState<(typeof CHAT_FILTERS)[number]['key']>('ALL');
  const [q, setQ] = useState('');
  useEffect(() => {
    const load = () => api.get<{ items: ChatItem[] }>('/experience-chats?type=GAMING').then((d) => setItems(d.items)).catch(() => setItems((v) => v ?? []));
    void load();
    const t = window.setInterval(load, 15_000);
    return () => window.clearInterval(t);
  }, []);
  const shown = (items ?? []).filter((c) => {
    if (q && !c.title.toLowerCase().includes(q.toLowerCase()) && !(c.game ?? '').toLowerCase().includes(q.toLowerCase())) return false;
    if (filter === 'ARCHIVED') return c.archived;
    if (c.archived) return false;
    if (filter === 'UNREAD') return c.unreadCount > 0;
    const f = CHAT_FILTERS.find((x) => x.key === filter);
    return !f || !('match' in f) || (f.match as readonly string[]).includes(c.category);
  });
  const unread = (items ?? []).filter((c) => !c.archived).reduce((n, c) => n + c.unreadCount, 0);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-white/70">{unread ? `${unread} unread` : 'All caught up'}</p><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats" aria-label="Search chats" className={`${FIELD} max-w-xs`} /></div>
      <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1">{CHAT_FILTERS.map((f) => <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)} className={`min-h-10 shrink-0 rounded-full border px-3 text-sm ${filter === f.key ? 'border-zone-cyan bg-zone-cyan font-bold text-zone-bg' : 'border-white/20 text-white/85'}`}>{f.label}</button>)}</div>
      {items === null ? <p className="text-sm text-white/60">Loading your chats…</p> : shown.length === 0 ? <DarkEmpty title={filter === 'ARCHIVED' ? 'No archived chats' : 'No gaming chats here yet'} body="Join a guild, a tournament, a gaming session or community, or accept a match — its chat appears here straight away." /> : (
        <ul className="grid gap-2">
          {shown.map((c) => (
            <li key={`${c.category}:${c.id ?? c.href}`}>
              <Link href={c.id ? `/account/chats/${c.id}` : c.href} className={`${PANEL} flex items-center gap-3 p-3 hover:border-zone-cyan/60`}>
                <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zone-panel2 text-lg">{CHAT_ICON[c.category] ?? '🎮'}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2"><span className="truncate font-semibold text-white">{c.title}</span>{c.lastMessage && <span className="shrink-0 text-[0.6875rem] text-white/50">{new Date(c.lastMessage.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>}</span>
                  <span className="flex items-center justify-between gap-2"><span className="truncate text-xs text-white/60">{c.archived ? 'You left — read-only history' : c.lastMessage ? `${c.lastMessage.author?.name ? `${c.lastMessage.author.name}: ` : ''}${c.lastMessage.body}` : [c.game, 'No messages yet'].filter(Boolean).join(' · ')}</span>{c.unreadCount > 0 && <span className="shrink-0 rounded-full bg-zone-cyan px-2 text-[0.6875rem] font-bold text-zone-bg">{c.unreadCount}</span>}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Start a gaming community                                            */
/* ------------------------------------------------------------------ */

export function StartGamingCommunity({ games, preset }: { games: { id: string; name: string; slug: string }[]; preset?: string }) {
  const { status, user } = useSession();
  const router = useRouter();
  const [form, setForm] = useState({ categoryId: games.find((g) => g.slug === preset)?.id ?? '', name: '', description: '', country: user?.country ?? '', city: user?.city ?? '', mode: 'ONLINE', joinMode: 'INSTANT', contactName: user?.name ?? '', contactPhone: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (status !== 'authenticated') return <SignInFirst next="/experiences/gaming/communities#start" text="Sign in to start a gaming community." />;
  return (
    <form
      className={`${PANEL} grid gap-3 p-4`}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const r = await api.post<{ slug: string }>('/community/groups', { kind: 'COMMUNITY', ...form });
          router.push(`/experiences/communities/${r.slug}`);
        } catch (caught) {
          setError(message(caught, 'The community could not be created.'));
          setBusy(false);
        }
      }}
    >
      <p className="text-sm text-white/70">Communities need no guild verification. They go live at once, and you are their admin.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-semibold text-white">Game<select required value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} className={FIELD}><option value="">Choose the game</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
        <label className="grid gap-1 text-sm font-semibold text-white">Name<input required minLength={4} maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={FIELD} placeholder="Dar eFootball Players" /></label>
      </div>
      <label className="grid gap-1 text-sm font-semibold text-white">What is it about?<textarea required minLength={20} maxLength={4000} rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={`${FIELD} h-auto py-2`} placeholder="Weekly online friendlies, tips and local meet-ups." /></label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1 text-sm font-semibold text-white">Country<input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className={FIELD} /></label>
        <label className="grid gap-1 text-sm font-semibold text-white">City<input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className={FIELD} /></label>
        <label className="grid gap-1 text-sm font-semibold text-white">Plays<select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })} className={FIELD}><option value="ONLINE">Online</option><option value="IN_PERSON">In person</option><option value="BOTH">Both</option></select></label>
      </div>
      <label className="grid gap-1 text-sm font-semibold text-white">When someone taps Join<select value={form.joinMode} onChange={(e) => setForm({ ...form, joinMode: e.target.value })} className={FIELD}><option value="INSTANT">Accept automatically — straight to the community chat</option><option value="APPROVAL">I approve each person first</option></select></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-semibold text-white">Your full name (team only)<input required minLength={2} value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} className={FIELD} /></label>
        <label className="grid gap-1 text-sm font-semibold text-white">Your phone (team only, never shown)<input required minLength={7} type="tel" value={form.contactPhone} onChange={(e) => setForm({ ...form, contactPhone: e.target.value })} className={FIELD} /></label>
      </div>
      {error && <p role="alert" className="text-sm text-[#ff9b9b]">{error}</p>}
      <button disabled={busy} className={`${GOLD_BTN} justify-self-start`}>{busy ? 'Creating…' : 'Start the community'}</button>
    </form>
  );
}
