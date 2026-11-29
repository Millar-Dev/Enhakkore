/**
 * The default background of the sign-in pages: an original illustration of a
 * crowd enjoying an evening together — string lights, a warm glow, people with
 * arms raised and phones up. It is drawn here (no stock photo) and is meant to
 * be seen softly, behind a dark fade. The team can replace it with a real
 * photo of the community in Settings → Pages.
 *
 * Positions come from a fixed seed, so the server and the browser draw the
 * same scene.
 */

function rng(seed: number) {
  let t = seed;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

type Pose = 'up' | 'one' | 'phone' | 'down' | 'wave';

function Person({ x, base, s, pose, fill }: { x: number; base: number; s: number; pose: Pose; fill: string }) {
  const headY = base - 92 * s;
  const shoulderY = base - 76 * s;
  const w = 15 * s;
  const arm = { stroke: fill, strokeWidth: 8 * s, strokeLinecap: 'round' as const, fill: 'none' };
  const left = x - w + 3 * s;
  const right = x + w - 3 * s;
  const arms: Record<Pose, React.ReactNode> = {
    up: <><path d={`M${left} ${shoulderY} L${x - 26 * s} ${shoulderY - 42 * s}`} {...arm} /><path d={`M${right} ${shoulderY} L${x + 26 * s} ${shoulderY - 42 * s}`} {...arm} /></>,
    one: <><path d={`M${right} ${shoulderY} L${x + 22 * s} ${shoulderY - 46 * s}`} {...arm} /><path d={`M${left} ${shoulderY} L${x - 18 * s} ${shoulderY + 34 * s}`} {...arm} /></>,
    phone: <><path d={`M${right} ${shoulderY} L${x + 18 * s} ${shoulderY - 40 * s}`} {...arm} /><rect x={x + 12 * s} y={shoulderY - 58 * s} width={9 * s} height={15 * s} rx={2 * s} fill="#cfe8ff" opacity={0.9} /><path d={`M${left} ${shoulderY} L${x - 18 * s} ${shoulderY + 34 * s}`} {...arm} /></>,
    down: <><path d={`M${left} ${shoulderY} L${x - 19 * s} ${shoulderY + 36 * s}`} {...arm} /><path d={`M${right} ${shoulderY} L${x + 19 * s} ${shoulderY + 36 * s}`} {...arm} /></>,
    wave: <><path d={`M${left} ${shoulderY} L${x - 34 * s} ${shoulderY - 20 * s} L${x - 38 * s} ${shoulderY - 44 * s}`} {...arm} /><path d={`M${right} ${shoulderY} L${x + 19 * s} ${shoulderY + 36 * s}`} {...arm} /></>,
  };
  return (
    <g>
      {arms[pose]}
      <path d={`M${x - w} ${base} L${x - w} ${shoulderY + 8 * s} Q${x - w} ${shoulderY} ${x - w + 8 * s} ${shoulderY} L${x + w - 8 * s} ${shoulderY} Q${x + w} ${shoulderY} ${x + w} ${shoulderY + 8 * s} L${x + w} ${base} Z`} fill={fill} />
      <circle cx={x} cy={headY} r={10.5 * s} fill={fill} />
    </g>
  );
}

const POSES: Pose[] = ['up', 'one', 'phone', 'down', 'wave', 'up', 'down', 'phone', 'one', 'down'];

export function CommunityScene({ className = '' }: { className?: string }) {
  const r = rng(20261129);
  const W = 1600;
  const H = 1000;
  const lights = Array.from({ length: 46 }, (_, i) => {
    const x = (i / 45) * W;
    const sag = (line: number) => 120 + line * 90 + Math.sin((i / 45) * Math.PI) * 70;
    return { x, y1: sag(0), y2: sag(1) + 30, hue: [38, 28, 330, 190, 48][i % 5] };
  });
  const bokeh = Array.from({ length: 34 }, () => ({ x: r() * W, y: 80 + r() * 520, rr: 8 + r() * 36, hue: [35, 20, 320, 200, 50][Math.floor(r() * 5)], o: 0.15 + r() * 0.35 }));
  const rows = [
    { count: 26, base: 760, s: 0.9, fill: '#2a2140', jitter: 24 },
    { count: 20, base: 870, s: 1.25, fill: '#191428', jitter: 30 },
    { count: 13, base: 1040, s: 1.9, fill: '#0b0910', jitter: 40 },
  ];
  const people = rows.flatMap((row, ri) =>
    Array.from({ length: row.count }, (_, i) => ({
      key: `${ri}-${i}`,
      x: ((i + 0.5) / row.count) * W + (r() - 0.5) * row.jitter,
      base: row.base + (r() - 0.5) * 20,
      s: row.s * (0.9 + r() * 0.2),
      pose: POSES[Math.floor(r() * POSES.length)]!,
      fill: row.fill,
    })),
  );
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" className={className} aria-hidden>
      <defs>
        <linearGradient id="cs-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#120d2a" />
          <stop offset="0.45" stopColor="#3b1d4a" />
          <stop offset="0.75" stopColor="#a4462f" />
          <stop offset="1" stopColor="#e88a3a" />
        </linearGradient>
        <radialGradient id="cs-glow" cx="0.5" cy="0.82" r="0.55">
          <stop offset="0" stopColor="#ffb347" stopOpacity="0.75" />
          <stop offset="1" stopColor="#ffb347" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width={W} height={H} fill="url(#cs-sky)" />
      <rect width={W} height={H} fill="url(#cs-glow)" />
      {bokeh.map((b, i) => <circle key={i} cx={b.x} cy={b.y} r={b.rr} fill={`hsl(${b.hue} 90% 65%)`} opacity={b.o} />)}
      {[0, 1].map((line) => (
        <g key={line}>
          <path d={`M0 ${120 + line * 90} Q${W / 2} ${120 + line * 90 + 140} ${W} ${120 + line * 90}`} stroke="#000" strokeOpacity="0.35" strokeWidth="2" fill="none" />
          {lights.map((l, i) => <circle key={i} cx={l.x} cy={line ? l.y2 : l.y1} r={5} fill={`hsl(${l.hue} 100% 72%)`} />)}
        </g>
      ))}
      {people.map(({ key, ...p }) => <Person key={key} {...p} />)}
    </svg>
  );
}
