/**
 * Game emblems: an original, stylised icon per game — a motif players connect
 * with the game (a flame, a parachute, a crosshair, a ball…) in the colours the
 * game is known for. These are our own simple drawings, not the games' logos
 * or artwork; the team can upload real cover art for a game in the control
 * centre, and that is shown instead.
 */

type Glyph = 'flame' | 'parachute' | 'crosshair' | 'sword' | 'ball' | 'hammer' | 'star' | 'fist' | 'hoop' | 'belt' | 'target' | 'crown' | 'shield' | 'cube' | 'bolt' | 'eight' | 'bean' | 'blocks' | 'gem' | 'skull' | 'pad';

interface Look { glyph: Glyph; from: string; to: string; glow: string }

/** By slug first, then by words in the name, so games the team adds later still get a fitting emblem. */
const BY_SLUG: Record<string, Look> = {
  'free-fire': { glyph: 'flame', from: '#ff8a00', to: '#d7141f', glow: '#ffb020' },
  'pubg-mobile': { glyph: 'parachute', from: '#f2a900', to: '#4f4a2e', glow: '#ffcc33' },
  'call-of-duty-mobile': { glyph: 'crosshair', from: '#6b7a3a', to: '#14170c', glow: '#c8ff5a' },
  'call-of-duty': { glyph: 'crosshair', from: '#59612f', to: '#0e0f08', glow: '#d6ff6b' },
  'mobile-legends': { glyph: 'sword', from: '#2f6bff', to: '#2a0f5c', glow: '#ffd166' },
  'honor-of-kings': { glyph: 'sword', from: '#d4352b', to: '#3d0d0a', glow: '#ffcf5a' },
  efootball: { glyph: 'ball', from: '#1f4fff', to: '#06123d', glow: '#58e1ff' },
  'ea-sports-fc': { glyph: 'ball', from: '#16a34a', to: '#04210f', glow: '#b6ff3b' },
  'ea-sports-fc-mobile': { glyph: 'ball', from: '#0ea5a4', to: '#04222a', glow: '#7dffe3' },
  'dream-league-soccer': { glyph: 'ball', from: '#0891b2', to: '#082f49', glow: '#67e8f9' },
  fortnite: { glyph: 'hammer', from: '#7c3aed', to: '#0b2a6b', glow: '#4cc9ff' },
  'brawl-stars': { glyph: 'skull', from: '#ffc400', to: '#3b1a00', glow: '#ff5ad1' },
  tekken: { glyph: 'fist', from: '#e11d48', to: '#1a0610', glow: '#ff9f43' },
  'mortal-kombat': { glyph: 'fist', from: '#b45309', to: '#120a02', glow: '#ffd25a' },
  'nba-2k': { glyph: 'hoop', from: '#f97316', to: '#1c1917', glow: '#ffb169' },
  'wwe-2k': { glyph: 'belt', from: '#b91c1c', to: '#111111', glow: '#f5c84c' },
  wwe: { glyph: 'belt', from: '#b91c1c', to: '#111111', glow: '#f5c84c' },
  'delta-force': { glyph: 'target', from: '#15803d', to: '#0a1a10', glow: '#7cff9b' },
  'blood-strike': { glyph: 'target', from: '#dc2626', to: '#160404', glow: '#ff6b6b' },
  valorant: { glyph: 'bolt', from: '#ff4655', to: '#1b0b12', glow: '#ff8e97' },
  'clash-royale': { glyph: 'crown', from: '#2563eb', to: '#1e1b4b', glow: '#ffd23f' },
  'clash-of-clans': { glyph: 'shield', from: '#ca8a04', to: '#3b2405', glow: '#ffe066' },
  '8-ball-pool': { glyph: 'eight', from: '#047857', to: '#022c1e', glow: '#6ee7b7' },
  'stumble-guys': { glyph: 'bean', from: '#ec4899', to: '#3b0a6e', glow: '#ffe14d' },
  roblox: { glyph: 'cube', from: '#64748b', to: '#0f172a', glow: '#e2e8f0' },
  minecraft: { glyph: 'blocks', from: '#4d7c0f', to: '#3f2a14', glow: '#a3e635' },
  'genshin-impact': { glyph: 'gem', from: '#0ea5e9', to: '#1e1b4b', glow: '#fde68a' },
};

const BY_WORD: [RegExp, Glyph][] = [
  [/fire|flame|blaze/i, 'flame'], [/pubg|battleground|royale$/i, 'parachute'], [/duty|warzone|shoot|strike|force|ops/i, 'crosshair'],
  [/legend|kings|arena|dota|league of/i, 'sword'], [/fc|football|soccer|fifa|pes/i, 'ball'], [/nba|basket/i, 'hoop'],
  [/tekken|kombat|fight|street|smash/i, 'fist'], [/wwe|wrestl/i, 'belt'], [/clash|royal|chess/i, 'crown'], [/craft|block/i, 'blocks'],
  [/pool|billiard|8 ball/i, 'eight'], [/race|racing|asphalt|kart|speed/i, 'bolt'], [/star/i, 'star'],
];

export function gameLook(slug: string, name = ''): Look {
  if (BY_SLUG[slug]) return BY_SLUG[slug];
  const glyph = BY_WORD.find(([re]) => re.test(name) || re.test(slug))?.[1] ?? 'pad';
  let h = 0;
  for (const c of slug) h = (h * 31 + c.charCodeAt(0)) % 360;
  return { glyph, from: `hsl(${h} 80% 50%)`, to: `hsl(${(h + 50) % 360} 70% 14%)`, glow: `hsl(${(h + 20) % 360} 100% 70%)` };
}

/** 64×64 drawings, white with a coloured glow. */
function GlyphPath({ glyph, glow }: { glyph: Glyph; glow: string }) {
  const s = { fill: 'none', stroke: '#fff', strokeWidth: 3.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (glyph) {
    case 'flame':
      return <><path d="M32 6c3 9 13 14 13 27a13 13 0 0 1-26 0c0-7 4-11 7-14 0 5 2 8 5 9-2-8 0-15 1-22z" fill="#fff" /><path d="M32 30c2 4 6 6 6 11a6 6 0 0 1-12 0c0-4 3-6 6-11z" fill={glow} /></>;
    case 'parachute':
      return <><path d="M8 28a24 18 0 0 1 48 0z" fill="#fff" /><path d="M8 28c4-3 8-3 12 0 4-3 8-3 12 0 4-3 8-3 12 0 4-3 8-3 12 0" {...s} stroke={glow} /><path d="M10 29l20 22M54 29L34 51M32 29v22" {...s} strokeWidth={2} /><rect x="27" y="49" width="10" height="9" rx="2" fill="#fff" /></>;
    case 'crosshair':
      return <><circle cx="32" cy="32" r="18" {...s} /><circle cx="32" cy="32" r="4" fill={glow} /><path d="M32 6v12M32 46v12M6 32h12M46 32h12" {...s} /></>;
    case 'sword':
      return <><path d="M44 8l12 0 0 12-24 24-12-12z" fill="#fff" /><path d="M20 32l12 12M14 38l12 12M12 52l6-6" {...s} stroke={glow} strokeWidth={4} /></>;
    case 'ball':
      return <><circle cx="32" cy="32" r="22" fill="#fff" /><path d="M32 21l9 6.5-3.5 10.5h-11L23 27.5z" fill="#111" /><path d="M32 10v11M41 27.5l10-3.5M37.5 38l6 9M26.5 38l-6 9M23 27.5l-10-3.5" stroke="#111" strokeWidth={2.2} /></>;
    case 'hammer':
      return <><path d="M14 16l16-8 12 12-8 6z" fill="#fff" /><path d="M30 24l22 26" {...s} strokeWidth={6} stroke={glow} /><path d="M30 24l22 26" {...s} strokeWidth={2} /></>;
    case 'star':
      return <path d="M32 6l7.6 16.4 17.9 2-13.3 12.2 3.7 17.6L32 45.4 16.1 54.2l3.7-17.6L6.5 24.4l17.9-2z" fill="#fff" stroke={glow} strokeWidth={2} />;
    case 'skull':
      return <><path d="M32 8c13 0 22 8 22 20 0 7-4 11-7 13v9H17v-9c-3-2-7-6-7-13 0-12 9-20 22-20z" fill="#fff" /><circle cx="23" cy="29" r="6" fill="#111" /><circle cx="41" cy="29" r="6" fill="#111" /><path d="M26 50v6M32 50v6M38 50v6" stroke="#111" strokeWidth={2.5} /><path d="M32 6l3 -2" stroke={glow} /></>;
    case 'fist':
      return <><rect x="14" y="20" width="36" height="22" rx="7" fill="#fff" /><path d="M24 20v10M33 20v10M42 20v10" stroke="#111" strokeWidth={2.4} /><path d="M18 42v14h26V42" fill="#fff" /><path d="M10 12l6 6M54 12l-6 6M32 6v8" {...s} stroke={glow} /></>;
    case 'hoop':
      return <><circle cx="32" cy="26" r="16" fill="#fff" /><path d="M16 26h32M32 10v32M21 14c6 6 6 18 0 24M43 14c-6 6-6 18 0 24" stroke="#111" strokeWidth={2} fill="none" /><path d="M18 48h28l-4 10H22z" {...s} stroke={glow} strokeWidth={2.6} /></>;
    case 'belt':
      return <><rect x="4" y="24" width="56" height="16" rx="5" fill="#fff" /><circle cx="32" cy="32" r="14" fill={glow} stroke="#fff" strokeWidth={3} /><path d="M32 23l2.6 5.6 6 .6-4.5 4 1.3 6L32 36l-5.4 3.2 1.3-6-4.5-4 6-.6z" fill="#fff" /></>;
    case 'target':
      return <><circle cx="32" cy="32" r="22" {...s} /><circle cx="32" cy="32" r="13" {...s} stroke={glow} /><circle cx="32" cy="32" r="4" fill="#fff" /><path d="M52 12L36 28" {...s} /><path d="M52 12l-1 7M52 12l-7 1" {...s} /></>;
    case 'crown':
      return <><path d="M8 46l4-26 12 12 8-18 8 18 12-12 4 26z" fill="#fff" /><rect x="8" y="48" width="48" height="7" rx="2" fill={glow} /><circle cx="32" cy="38" r="3.5" fill={glow} /></>;
    case 'shield':
      return <><path d="M32 6l22 8v16c0 14-9 23-22 28C19 53 10 44 10 30V14z" fill="#fff" /><path d="M22 28l10 10 12-16" {...s} stroke={glow} strokeWidth={5} /></>;
    case 'cube':
      return <><path d="M32 8l22 12v24L32 56 10 44V20z" fill="#fff" transform="rotate(12 32 32)" /><rect x="27" y="27" width="10" height="10" fill="#111" transform="rotate(12 32 32)" /></>;
    case 'blocks':
      return <><path d="M32 8l22 11-22 11-22-11z" fill={glow} /><path d="M10 19l22 11v26L10 45z" fill="#fff" /><path d="M54 19L32 30v26l22-11z" fill="#d4d4d4" /></>;
    case 'bolt':
      return <><path d="M36 6L14 36h14l-4 22 26-32H36z" fill="#fff" /><path d="M36 6L14 36h14" {...s} stroke={glow} strokeWidth={2} /></>;
    case 'eight':
      return <><circle cx="32" cy="32" r="23" fill="#111" stroke="#fff" strokeWidth={3} /><circle cx="32" cy="30" r="11" fill="#fff" /><text x="32" y="35.5" textAnchor="middle" fontSize="15" fontWeight="800" fontFamily="Arial, sans-serif" fill="#111">8</text><path d="M18 18a20 20 0 0 1 10-6" {...s} stroke={glow} /></>;
    case 'bean':
      return <><path d="M32 8c11 0 16 8 16 18v14c0 10-6 16-16 16s-16-6-16-16V26c0-10 5-18 16-18z" fill="#fff" /><rect x="20" y="20" width="24" height="12" rx="6" fill="#111" /><path d="M10 10l4 5M54 10l-4 5" {...s} stroke={glow} /></>;
    case 'gem':
      return <><path d="M32 6l18 18-18 34-18-34z" fill="#fff" /><path d="M14 24h36M32 6l-8 18 8 34 8-34z" stroke={glow} strokeWidth={2} fill="none" /></>;
    default:
      return <><path d="M14 22h36a10 10 0 0 1 10 10l-2 14a7 7 0 0 1-12 3l-5-6H23l-5 6a7 7 0 0 1-12-3L4 32a10 10 0 0 1 10-10z" fill="#fff" /><path d="M16 30v10M11 35h10" stroke="#111" strokeWidth={3} strokeLinecap="round" /><circle cx="44" cy="32" r="2.6" fill={glow} /><circle cx="50" cy="38" r="2.6" fill="#111" /></>;
  }
}

/** The emblem alone (square). */
export function GameEmblem({ slug, name, size = 48, className = '' }: { slug: string; name: string; size?: number; className?: string }) {
  const look = gameLook(slug, name);
  return (
    <span aria-hidden className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[22%] ${className}`} style={{ width: size, height: size, background: `linear-gradient(145deg, ${look.from}, ${look.to})`, boxShadow: `0 0 ${size / 4}px ${look.glow}55, inset 0 1px 0 rgb(255 255 255 / .25)` }}>
      <svg viewBox="0 0 64 64" width={size * 0.66} height={size * 0.66} style={{ filter: `drop-shadow(0 0 ${Math.max(2, size / 16)}px ${look.glow})` }}>
        <GlyphPath glyph={look.glyph} glow={look.glow} />
      </svg>
    </span>
  );
}

/** Full artwork for a tile when no cover image was uploaded: the game's colours, a light pattern and a big emblem. */
export function GameEmblemArt({ slug, name }: { slug: string; name: string }) {
  const look = gameLook(slug, name);
  return (
    <span aria-hidden className="absolute inset-0 flex items-center justify-center" style={{ background: `radial-gradient(90% 70% at 30% 15%, ${look.glow}55, transparent 60%), linear-gradient(160deg, ${look.from}, ${look.to} 78%)` }}>
      <span className="absolute inset-0 opacity-[0.16]" style={{ backgroundImage: 'repeating-linear-gradient(135deg, #fff 0 2px, transparent 2px 14px)' }} />
      <svg viewBox="0 0 64 64" className="relative h-[52%] w-[52%]" style={{ filter: `drop-shadow(0 0 10px ${look.glow}) drop-shadow(0 6px 10px rgb(0 0 0 / .45))` }}>
        <GlyphPath glyph={look.glyph} glow={look.glow} />
      </svg>
    </span>
  );
}
