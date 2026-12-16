import Link from 'next/link';
import type { ReactNode } from 'react';
import { SmartImage } from '@/components/public/SmartImage';
import { GameEmblem as GameEmblemInline, GameEmblemArt } from './GameEmblem';
export { GameEmblem } from './GameEmblem';

/**
 * Shared look for the Gaming Hub — the "game zone": neon cyan, magenta and
 * lime on near-black, a faint grid and glow (see `.zone` in globals.css).
 * Everything here only displays records it is given — nothing is invented.
 */

export const HUB_BG = 'zone zone-bg';
export const PANEL = 'zone-card';
export const GOLD_BTN = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-zone-cyan px-5 text-[0.95rem] font-bold uppercase tracking-wider text-zone-bg shadow-[0_0_20px_rgba(212,176,122,.45)] transition hover:bg-zone-cyan-soft hover:shadow-[0_0_28px_rgba(212,176,122,.7)] disabled:opacity-50 disabled:shadow-none';
export const GHOST_BTN = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-zone-pink/60 px-5 text-sm font-semibold text-white transition hover:bg-zone-pink/10 hover:shadow-[0_0_16px_rgba(212,176,122,.35)] disabled:opacity-50';
export const FIELD = 'h-11 w-full rounded-xl border border-white/15 bg-zone-field px-3 text-sm text-white placeholder:text-white/40 focus:border-zone-cyan focus:outline-none';

export interface GameTileData { id?: string; name: string; slug: string; coverImage: string | null; supportsGuilds?: boolean; players?: number; guilds?: number; group?: string | null }
export interface GuildCardData { slug: string; name: string; logoUrl: string | null; verified: boolean; game: { name: string; slug: string } | null; modes: string[]; members: number; foundedOn: string | null; recruiting: boolean; city: string | null; country: string | null; points: number | null; position: number | null }
export interface MatchCardData { id: string; kind: 'PLAYER' | 'GUILD'; status: string; game: { name: string; slug: string } | null; modeLabel: string | null; scheduledAt: string | null; home: { name: string; slug?: string; logoUrl?: string | null; avatarUrl?: string | null } | null; away: { name: string; slug?: string; logoUrl?: string | null; avatarUrl?: string | null } | null; published: boolean; streamUrl: string | null; resultStatus: string; homeScore: number | null; awayScore: number | null }

/** A stable accent per game, so a game without uploaded artwork still has its own colour. */
export function gameHue(slug: string) {
  let h = 0;
  for (const c of slug) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
const initials = (name: string) => name.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w[0] ?? '')).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

export function GameArt({ name, slug, coverImage, className = '' }: { name: string; slug: string; coverImage: string | null; className?: string }) {
  return (
    <div className={`relative overflow-hidden bg-zone-panel ${className}`}>
      {coverImage ? <SmartImage src={coverImage} alt="" fill sizes="(max-width:768px) 45vw, 220px" className="object-cover" /> : <GameEmblemArt slug={slug} name={name} />}
      <div className="absolute inset-0 bg-gradient-to-t from-zone-bg via-zone-bg/10 to-transparent" />
    </div>
  );
}

export function GameTile({ game }: { game: GameTileData }) {
  return (
    <Link href={`/experiences/gaming/games/${game.slug}`} className="zone-card group block overflow-hidden hover:-translate-y-0.5 focus-visible:border-zone-cyan">
      <GameArt name={game.name} slug={game.slug} coverImage={game.coverImage} className="aspect-[4/5]" />
      <div className="-mt-12 relative px-3 pb-3">
        <p className="line-clamp-2 text-[0.95rem] font-bold uppercase leading-tight tracking-wide text-white">{game.name}</p>
        <p className="mt-0.5 text-[0.6875rem] text-white/60">
          {typeof game.players === 'number' ? `${game.players} player card${game.players === 1 ? '' : 's'}` : game.group ?? ''}
          {game.supportsGuilds && typeof game.guilds === 'number' ? ` · ${game.guilds} guild${game.guilds === 1 ? '' : 's'}` : ''}
        </p>
      </div>
    </Link>
  );
}

export function SectionHead({ title, href, more = 'See all', kicker }: { title: string; href?: string; more?: string; kicker?: string }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3">
      <div>
        {kicker && <p className="text-[0.6875rem] font-bold uppercase tracking-[0.16em] text-zone-pink">{kicker}</p>}
        <h2 className="text-[1.15rem] font-bold text-white md:text-2xl">{title}</h2>
      </div>
      {href && <Link href={href} className="inline-flex min-h-10 shrink-0 items-center text-sm font-semibold text-zone-cyan hover:underline">{more} →</Link>}
    </div>
  );
}

export function DarkEmpty({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.03] p-5 text-center">
      <p className="font-semibold text-white">{title}</p>
      {body && <p className="mx-auto mt-1 max-w-md text-sm text-white/60">{body}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function GuildLogo({ name, logoUrl, size = 48 }: { name: string; logoUrl: string | null; size?: number }) {
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-zone-cyan/40 bg-gradient-to-br from-[#111521] to-zone-bg font-bold text-zone-cyan" style={{ width: size, height: size, fontSize: size / 2.8 }}>
      {logoUrl ? <SmartImage src={logoUrl} alt="" fill sizes={`${size}px`} className="object-cover" /> : <span aria-hidden>{initials(name)}</span>}
    </span>
  );
}

const age = (foundedOn: string | null) => {
  if (!foundedOn) return null;
  const years = (Date.now() - new Date(foundedOn).getTime()) / (365.25 * 86_400_000);
  return years < 1 ? 'Newly formed' : `${Math.floor(years)}+ year${Math.floor(years) === 1 ? '' : 's'}`;
};

export function GuildCard({ guild }: { guild: GuildCardData }) {
  const place = [guild.city, guild.country].filter(Boolean).join(', ');
  return (
    <Link href={`/experiences/gaming/groups/${guild.slug}`} className={`${PANEL} flex gap-3 p-3 transition hover:border-zone-cyan/60`}>
      <GuildLogo name={guild.name} logoUrl={guild.logoUrl} size={56} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 font-bold text-white">
          <span className="truncate">{guild.name}</span>
          {guild.verified && <span title="Verified by Enhakkore" aria-label="Verified" className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-ds-primary text-[0.625rem] text-ds-primary-ink">✓</span>}
        </p>
        <p className="mt-0.5 text-xs text-white/65">{[guild.game?.name, guild.modes.length ? guild.modes.join(' · ') : null].filter(Boolean).join(' · ')}</p>
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[0.6875rem] text-white/55">
          <span>👥 {guild.members}</span>
          {age(guild.foundedOn) && <span>⏳ {age(guild.foundedOn)}</span>}
          {place && <span>📍 {place}</span>}
          {guild.position ? <span className="text-zone-cyan">#{guild.position} · {guild.points} pts</span> : null}
          <span className={guild.recruiting ? 'text-zone-lime' : ''}>{guild.recruiting ? 'Recruiting' : 'Not recruiting'}</span>
        </p>
      </div>
    </Link>
  );
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' }) : 'Time to be agreed');

export function MatchCard({ match }: { match: MatchCardData }) {
  const side = (s: MatchCardData['home']) => (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-1 text-center">
      <GuildLogo name={s?.name ?? '?'} logoUrl={s?.logoUrl ?? s?.avatarUrl ?? null} size={44} />
      <span className="line-clamp-2 text-xs font-semibold text-white">{s?.name ?? '—'}</span>
    </div>
  );
  const counted = ['CONFIRMED', 'VERIFIED'].includes(match.resultStatus);
  return (
    <Link href={`/experiences/gaming/matches/${match.id}`} className={`${PANEL} block p-3 transition hover:border-zone-pink/70`}>
      <p className="text-center text-[0.6875rem] font-bold uppercase tracking-wider text-zone-pink">{[match.game?.name, match.modeLabel].filter(Boolean).join(' · ')}</p>
      <div className="mt-2 flex items-center gap-2">
        {side(match.home)}
        <span className="shrink-0 rounded-lg bg-black/30 px-2 py-1 font-display text-lg text-zone-cyan">{counted ? `${match.homeScore}–${match.awayScore}` : 'VS'}</span>
        {side(match.away)}
      </div>
      <p className="mt-2 text-center text-xs text-white/65">{counted ? (match.resultStatus === 'VERIFIED' ? 'Result verified by Enhakkore' : 'Result confirmed by both sides') : when(match.scheduledAt)}</p>
      {!counted && match.scheduledAt && <Countdown to={match.scheduledAt} />}
    </Link>
  );
}

/** Text countdown, rendered on the server and refreshed on each visit; it never decides a winner. */
export function Countdown({ to }: { to: string }) {
  const ms = new Date(to).getTime() - Date.now();
  // The text depends on the current minute, which can differ between the server and the browser.
  if (ms <= 0) return <p suppressHydrationWarning className="mt-1 text-center text-[0.6875rem] font-semibold text-zone-lime">Started — waiting for the result</p>;
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return <p suppressHydrationWarning className="mt-1 text-center text-[0.6875rem] font-semibold text-zone-cyan">Starts in {d ? `${d}d ` : ''}{h}h {m}m</p>;
}

export interface GamingCardData {
  id: string;
  game: { id: string; name: string; slug: string; coverImage: string | null; supportsGuilds: boolean };
  owner: { id: string; name: string; username: string | null; city: string | null; country: string | null } | null;
  isMine: boolean;
  gameUsername: string;
  playerId: string | null;
  playerIdLabel: string;
  photoUrl: string | null;
  usesAccountPhoto: boolean;
  screenshotUrl: string | null;
  stats: { key: string; label: string; value: string }[];
  guild: { name: string; slug: string; logoUrl: string | null; role: string; roleLabel: string } | null;
  record: { played: number; wins: number; draws: number; losses: number };
}

/** The member's gaming card for one game. The guild part is read from current membership. */
export function GamingCardView({ card, footer }: { card: GamingCardData; footer?: ReactNode }) {
  const hue = gameHue(card.game.slug);
  return (
    <article className="relative overflow-hidden rounded-3xl border border-white/15 p-4 text-white shadow-[0_10px_40px_rgba(0,0,0,.35)]" style={{ background: `radial-gradient(120% 80% at 100% 0%, hsl(${hue} 85% 50% / .35), transparent 55%), linear-gradient(160deg, #111521, #07090f 70%)` }} aria-label={`${card.game.name} gaming card of ${card.owner?.name ?? 'a player'}`}>
      <p className="flex items-center gap-2 font-display text-lg uppercase tracking-wider text-white/90"><GameEmblemInline slug={card.game.slug} name={card.game.name} />{card.game.name}</p>
      <div className="mt-3 flex items-center gap-3">
        <span className="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl border-2 border-zone-cyan/70 bg-zone-bg">
          {card.photoUrl ? <SmartImage src={card.photoUrl} alt="" fill sizes="80px" className="object-cover" /> : <span aria-hidden className="flex h-full items-center justify-center text-3xl">🎮</span>}
        </span>
        <div className="min-w-0">
          <p className="truncate text-lg font-bold">{card.owner?.username ? `@${card.owner.username}` : card.owner?.name}</p>
          <p className="truncate text-sm text-white/80">{card.gameUsername}</p>
          {card.playerId && <p className="mt-0.5 text-[0.6875rem] text-white/60">{card.playerIdLabel}: <span className="font-mono text-white/85">{card.playerId}</span></p>}
        </div>
      </div>
      {card.game.supportsGuilds && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-zone-cyan/30 bg-black/25 px-3 py-2">
          {card.guild ? (
            <>
              <GuildLogo name={card.guild.name} logoUrl={card.guild.logoUrl} size={32} />
              <div className="min-w-0 flex-1">
                <Link href={`/experiences/gaming/groups/${card.guild.slug}`} className="block truncate text-sm font-bold text-zone-cyan hover:underline">{card.guild.name}</Link>
                <p className="text-[0.6875rem] text-white/70">{card.guild.roleLabel}</p>
              </div>
              {card.guild.role === 'OWNER' && <span aria-hidden>👑</span>}
            </>
          ) : (
            <p className="text-xs text-white/60">No active guild</p>
          )}
        </div>
      )}
      <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
        {card.stats.slice(0, 3).map((s) => (
          <div key={s.key} className="rounded-xl bg-white/5 py-2">
            <dt className="text-[0.625rem] uppercase tracking-wide text-white/55">{s.label}</dt>
            <dd className="text-base font-bold">{s.value}</dd>
          </div>
        ))}
      </dl>
      {card.stats.length > 0 && <p className="mt-1 text-[0.625rem] text-white/45">Statistics as stated by the player.</p>}
      <p className="mt-2 text-xs text-white/70">Enhakkore matches: <strong className="text-white">{card.record.wins}W · {card.record.draws}D · {card.record.losses}L</strong> <span className="text-white/45">(counted results only)</span></p>
      {footer && <div className="mt-3">{footer}</div>}
    </article>
  );
}

export interface GameCommunityData { slug: string; name: string; summary: string | null; coverImage: string | null; members: number; groups?: number; official?: boolean; joinMode?: string; game: { name: string; slug: string; group?: string | null } | null }

/** A game's community, in the same tile as every community on Experiences: picture, name, genre and real member count. */
export function GameCommunityCard({ c }: { c: GameCommunityData }) {
  return (
    <Link href={`/experiences/communities/${c.slug}`} prefetch={false} className="flex items-center gap-3 rounded-2xl bg-ds-surface-raised p-3 text-ds-ink shadow-[0_6px_20px_-14px_rgba(0,0,0,0.4)] ring-1 ring-black/5 transition hover:-translate-y-0.5">
      <GameArt name={c.game?.name ?? c.name} slug={c.game?.slug ?? c.slug} coverImage={c.coverImage} className="h-16 w-16 shrink-0 overflow-hidden rounded-xl" />
      <span className="min-w-0">
        <span className="flex items-center gap-1 text-[1rem] font-bold leading-tight">
          <span className="truncate">{c.name}</span>
          {c.official && <span title="Verified community" aria-label="Verified community" className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-ds-primary text-[0.6rem] text-ds-primary-ink">✓</span>}
        </span>
        <span className="block truncate text-[0.8125rem] text-ds-ink-muted">{[c.game?.group, 'Worldwide'].filter(Boolean).join(' · ')}</span>
        <span className="block text-[0.8125rem] font-semibold text-ds-ink">👥 {c.members.toLocaleString()} member{c.members === 1 ? '' : 's'}{c.groups ? ` · ${c.groups} groups` : ''}</span>
      </span>
    </Link>
  );
}

/** A Gaming Hub area that opens later: shows the real count and what unlocks it. */
export function LockedTile({ icon, title, members, threshold }: { icon: string; title: string; members: number; threshold: number }) {
  const pct = Math.min(100, Math.round((members / Math.max(1, threshold)) * 100));
  return (
    <div className="flex h-full min-h-[6.5rem] flex-col justify-between rounded-2xl border border-white/10 bg-zone-panel/60 p-3 text-white/70" aria-label={`${title} — opens at ${threshold.toLocaleString()} members`}>
      <span className="flex items-center justify-between text-2xl"><span aria-hidden>{icon}</span><span aria-hidden className="text-base">🔒</span></span>
      <span>
        <span className="block text-sm font-bold leading-tight text-white">{title}</span>
        <span className="block text-[0.6875rem]">Opens at {threshold.toLocaleString()} members</span>
        <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-white/10"><span className="block h-full bg-zone-cyan" style={{ width: `${pct}%` }} /></span>
      </span>
    </div>
  );
}
