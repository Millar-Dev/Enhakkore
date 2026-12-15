/* eslint-disable no-console */
/**
 * LOCAL PREVIEW FIXTURE — never for a shared or production database.
 *
 * Prepares a private SQLite database for screenshots of the website redesign:
 *
 *   1. creates / updates the schema (prisma db push; --reset wipes it first),
 *   2. loads the existing demonstration seed (prisma/seed.ts — every record it
 *      creates is flagged isDemo: true and shows the "Demo" marking),
 *   3. runs the normal bootstrap (prisma/bootstrap.ts: countries, cities,
 *      categories, the real Arusha trip, the real Mkuranga impact project,
 *      researched places…) with all outbound network blocked.
 *
 * It adds, invents or edits no records of its own, and does not change what
 * the API returns: endpoints that exclude demo records (Explore, the
 * Experiences showcase) keep excluding them.
 *
 * Safety: it refuses to run unless DATABASE_URL is a `file:` URL whose file
 * sits inside this worktree, and never with NODE_ENV=production.
 *
 *   cd apps/api
 *   DATABASE_URL="file:$PWD/prisma/wr/preview.db" npx tsx scripts/preview-fixture.ts [--reset]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';

const API_DIR = path.resolve(__dirname, '..');
const ROOT = realpathSync(path.resolve(API_DIR, '../..'));
const PRISMA_DIR = path.join(API_DIR, 'prisma');

function fail(message: string): never {
  console.error(`\n[preview-fixture] REFUSED: ${message}\n`);
  process.exit(2);
}

function databasePath(): string {
  if (process.env.NODE_ENV === 'production') fail('NODE_ENV is "production".');
  const url = process.env.DATABASE_URL;
  if (!url) fail('DATABASE_URL is not set. Pass a file: URL inside the worktree, e.g. file:$PWD/prisma/wr/preview.db');
  if (!url.startsWith('file:')) fail(`DATABASE_URL must be a local SQLite file: URL (got a "${url.split(':')[0]}:" URL).`);
  const raw = url.slice('file:'.length).split('?')[0]!;
  if (!raw) fail('DATABASE_URL has no file path.');
  // Prisma resolves relative SQLite paths against the schema's folder.
  const file = path.isAbsolute(raw) ? raw : path.resolve(PRISMA_DIR, raw);
  if (!path.resolve(file).startsWith(`${ROOT}${path.sep}`)) fail(`the database file ${path.resolve(file)} is outside this worktree (${ROOT}).`);
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true });
  const real = path.join(realpathSync(dir), path.basename(file));
  const inside = real.startsWith(`${ROOT}${path.sep}`);
  if (!inside) fail(`the database file ${real} is outside this worktree (${ROOT}).`);
  if (!/\.db$/i.test(real)) fail('the database file must end in .db');
  return real;
}

const file = databasePath();
const reset = process.argv.includes('--reset');
const env: NodeJS.ProcessEnv = {
  ...process.env,
  DATABASE_URL: `file:${file}`,
  NODE_ENV: 'development',
  // Network-heavy jobs stay off for anything this starts.
  PLACES_AUTO_IMPORT: 'off',
  WORLD_CLUBS: 'off',
  KEEP_AWAKE: 'off',
};
for (const key of ['GOOGLE_MAPS_API_KEY', 'ANTHROPIC_API_KEY', 'API_FOOTBALL_KEY', 'THESPORTSDB_KEY', 'CLOUDINARY_URL', 'RESEND_API_KEY', 'OWNER_EMAIL', 'OWNER_PASSWORD']) delete env[key];

const run = (cmd: string, args: string[], extra: NodeJS.ProcessEnv = {}) => {
  console.log(`\n[preview-fixture] $ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd: API_DIR, stdio: 'inherit', env: { ...env, ...extra } });
};

console.log(`[preview-fixture] private preview database: ${file}${existsSync(file) ? '' : ' (new)'}`);
run('npx', ['prisma', 'db', 'push', '--skip-generate', ...(reset ? ['--force-reset'] : [])]);
run('npx', ['prisma', 'generate']);
run('npx', ['tsx', 'prisma/seed.ts']);
run('npx', ['tsx', 'prisma/bootstrap.ts'], { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require ${path.join(API_DIR, 'scripts/preview-no-network.cjs')}`.trim() });

// A short inventory, so the screenshots can be read honestly.
async function inventory() {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: `file:${file}` } } });
  try {
    const rows: [string, () => Promise<number>, () => Promise<number>][] = [
      ['activities', () => prisma.activity.count({ where: { isDemo: true } }), () => prisma.activity.count({ where: { isDemo: false } })],
      ['events', () => prisma.event.count({ where: { isDemo: true } }), () => prisma.event.count({ where: { isDemo: false } })],
      ['communities', () => prisma.community.count({ where: { isDemo: true } }), () => prisma.community.count({ where: { isDemo: false } })],
      ['places', () => prisma.place.count({ where: { isDemo: true } }), () => prisma.place.count({ where: { isDemo: false } })],
      ['trips', () => prisma.trip.count({ where: { isDemo: true } }), () => prisma.trip.count({ where: { isDemo: false } })],
      ['impact projects', () => prisma.impactProject.count({ where: { isDemo: true } }), () => prisma.impactProject.count({ where: { isDemo: false } })],
    ];
    console.log('\n[preview-fixture] records (demo / real):');
    for (const [name, demo, real] of rows) console.log(`  ${name.padEnd(16)} ${String(await demo()).padStart(3)} / ${await real()}`);
  } finally {
    await prisma.$disconnect();
  }
}
inventory()
  .then(() => console.log('\n[preview-fixture] done. Demo records keep isDemo: true and show the Demo marking wherever the API returns them.'))
  .catch((error) => { console.error(error); process.exit(1); });
