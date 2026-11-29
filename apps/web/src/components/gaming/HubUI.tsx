import Link from 'next/link';
import type { ReactNode } from 'react';
import { SmartImage } from '@/components/public/SmartImage';

/**
 * Shared look for the Gaming Hub: deep navy and near-black, Enhakkore gold for
 * the important actions, with controlled purple and electric-blue accents.
 * Everything here only displays records it is given — nothing is invented.
 */

export const HUB_BG = 'bg-[#070b1f]';
export const PANEL = 'rounded-2xl border border-white/10 bg-[#0e1533]/80';
export const GOLD_BTN = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-clay-400 px-5 text-sm font-bold text-[#0b0f24] transition hover:bg-[#f3c766] disabled:opacity-50';
export const GHOST_BTN = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-white/25 px-5 text-sm font-semibold text-white transition hover:bg-white/10 disabled:opacity-50';
export const FIELD = 'h-11 w-full rounded-xl border border-white/15 bg-[#0b1230] px-3 text-sm text-white placeholder:text-white/40 focus:border-clay-400 focus:outline-none';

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
  const hue = gameHue(slug);
  return (
    <div className={`relative overflow-hidden ${className}`} style={{ background: `radial-gradient(120% 90% at 20% 10%, hsl(${hue} 85% 55% / .55), transparent 60%), linear-gradient(135deg, hsl(${(hue + 40) % 360} 70% 22%), #0b0f24 75%)` }}>
      {coverImage ? (
        <SmartImage src={coverImage} alt="" fill sizes="(max-width:768px) 45vw, 220px" className="object-cover" />
      ) : (
        <span aria-hidden className="absolute inset-0 flex items-center justify-center font-display text-4xl tracking-wider text-white/85 drop-shadow-[0_2px_12px_rgba(0,0,0,.6)]">{initials(name)}</span>
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-[#070b1f] via-transparent to-transparent" />
    </div>
  );
}

export function GameTile({ game }: { game: GameTileData }) {
  return (
    <Link href={`/experiences/gaming/games/${game.slug}`} className="group block overflow-hidden rounded-2xl border border-white/10 bg-[#0e1533] transition hover:-translate-y-0.5 hover:border-clay-400/70 focus-visible:border-clay-400">
      <GameArt name={game.name} slug={game.slug} coverImage={game.coverImage} className="aspect-[4/5]" />
      <div className="-mt-12 relative px-3 pb-3">
        <p className="line-clamp-2 text-sm font-bold leading-tight text-white">{game.name}</p>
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
        {kicker && <p className="text-[0.6875rem] font-bold uppercase tracking-[0.16em] text-[#8f7bff]">{kicker}</p>}
        <h2 className="text-[1.15rem] font-bold text-white md:text-2xl">{title}</h2>
      </div>
      {href && <Link href={href} className="inline-flex min-h-10 shrink-0 items-center text-sm font-semibold text-clay-400 hover:underline">{more} →</Link>}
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
    <span className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-clay-400/40 bg-gradient-to-br from-[#2a1f5e] to-[#0b0f24] font-bold text-clay-400" style={{ width: size, height: size, fontSize: size / 2.8 }}>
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
    <Link href={`/experiences/gaming/groups/${guild.slug}`} className={`${PANEL} flex gap-3 p-3 transition hover:border-clay-400/60`}>
      <GuildLogo name={guild.name} logoUrl={guild.logoUrl} size={56} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 font-bold text-white">
          <span className="truncate">{guild.name}</span>
          {guild.verified && <span title="Verified by Enhakkore" aria-label="Verified" className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#2f7bff] text-[0.625rem] text-white">✓</span>}
        </p>
        <p className="mt-0.5 text-xs text-white/65">{[guild.game?.name, guild.modes.length ? guild.modes.join(' · ') : null].filter(Boolean).join(' · ')}</p>
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[0.6875rem] text-white/55">
          <span>👥 {guild.members}</span>
          {age(guild.foundedOn) && <span>⏳ {age(guild.foundedOn)}</span>}
          {place && <span>📍 {place}</span>}
          {guild.position ? <span className="text-clay-400">#{guild.position} · {guild.points} pts</span> : null}
          <span className={guild.recruiting ? 'text-[#4ade80]' : ''}>{guild.recruiting ? 'Recruiting' : 'Not recruiting'}</span>
        </p>
      </div>
    </Link>
  );
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Time to be agreed');

export function MatchCard({ match }: { match: MatchCardData }) {
  const side = (s: MatchCardData['home']) => (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-1 text-center">
      <GuildLogo name={s?.name ?? '?'} logoUrl={s?.logoUrl ?? s?.avatarUrl ?? null} size={44} />
      <span className="line-clamp-2 text-xs font-semibold text-white">{s?.name ?? '—'}</span>
    </div>
  );
  const counted = ['CONFIRMED', 'VERIFIED'].includes(match.resultStatus);
  return (
    <Link href={`/experiences/gaming/matches/${match.id}`} className={`${PANEL} block p-3 transition hover:border-[#8f7bff]/70`}>
      <p className="text-center text-[0.6875rem] font-bold uppercase tracking-wider text-[#8f7bff]">{[match.game?.name, match.modeLabel].filter(Boolean).join(' · ')}</p>
      <div className="mt-2 flex items-center gap-2">
        {side(match.home)}
        <span className="shrink-0 rounded-lg bg-black/30 px-2 py-1 font-display text-lg text-clay-400">{counted ? `${match.homeScore}–${match.awayScore}` : 'VS'}</span>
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
  if (ms <= 0) return <p className="mt-1 text-center text-[0.6875rem] font-semibold text-[#4ade80]">Started — waiting for the result</p>;
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return <p className="mt-1 text-center text-[0.6875rem] font-semibold text-clay-400">Starts in {d ? `${d}d ` : ''}{h}h {m}m</p>;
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
    <article className="relative overflow-hidden rounded-3xl border border-white/15 p-4 text-white shadow-[0_10px_40px_rgba(0,0,0,.35)]" style={{ background: `radial-gradient(120% 80% at 100% 0%, hsl(${hue} 85% 50% / .35), transparent 55%), linear-gradient(160deg, #141b45, #070b1f 70%)` }} aria-label={`${card.game.name} gaming card of ${card.owner?.name ?? 'a player'}`}>
      <p className="font-display text-lg uppercase tracking-wider text-white/90">{card.game.name}</p>
      <div className="mt-3 flex items-center gap-3">
        <span className="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl border-2 border-clay-400/70 bg-[#0b0f24]">
          {card.photoUrl ? <SmartImage src={card.photoUrl} alt="" fill sizes="80px" className="object-cover" /> : <span aria-hidden className="flex h-full items-center justify-center text-3xl">🎮</span>}
        </span>
        <div className="min-w-0">
          <p className="truncate text-lg font-bold">{card.owner?.username ? `@${card.owner.username}` : card.owner?.name}</p>
          <p className="truncate text-sm text-white/80">{card.gameUsername}</p>
          {card.playerId && <p className="mt-0.5 text-[0.6875rem] text-white/60">{card.playerIdLabel}: <span className="font-mono text-white/85">{card.playerId}</span></p>}
        </div>
      </div>
      {card.game.supportsGuilds && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-clay-400/30 bg-black/25 px-3 py-2">
          {card.guild ? (
            <>
              <GuildLogo name={card.guild.name} logoUrl={card.guild.logoUrl} size={32} />
              <div className="min-w-0 flex-1">
                <Link href={`/experiences/gaming/groups/${card.guild.slug}`} className="block truncate text-sm font-bold text-clay-400 hover:underline">{card.guild.name}</Link>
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
