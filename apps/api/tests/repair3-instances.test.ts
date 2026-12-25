/**
 * Repair 3 correction 2: one open report per member per item, also when several API servers share one
 * database. Three separate server processes are started on the test database; the same member then sends the
 * same report to all three at the same moment, several times each. Exactly one open report may result, and
 * every other answer must say "already reported". Repeated for several items, and for a reported message.
 *
 * Before this, the check was a queue inside one server process: separate servers each saved a report.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { prisma } from './helpers';
import { openAccessDesk, uniq, type Desk } from './acDesk';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8).toLowerCase();
const servers: { child: ChildProcess; port: number }[] = [];
const SERVERS = 3;
const EACH = 4;

function startServer(): Promise<{ child: ChildProcess; port: number }> {
  const child = spawn(process.execPath, ['--import', 'tsx', path.join(__dirname, 'fixtures/report-server.ts')], { cwd: path.join(__dirname, '..'), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start: ${out}`)), 60_000);
    child.stdout!.on('data', (chunk) => {
      out += String(chunk);
      const port = /PORT (\d+)/.exec(out)?.[1];
      if (port) { clearTimeout(timer); resolve({ child, port: Number(port) }); }
    });
    child.stderr!.on('data', (chunk) => { out += String(chunk); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}: ${out}`)); });
  });
}

/** The same report, sent to every server at once, EACH times per server. */
async function burst(token: string, body: Record<string, unknown>, url = '/api/community/reports') {
  const shots = servers.flatMap(({ port }) => Array.from({ length: EACH }, () => () =>
    fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
      .then(async (r) => ({ port, status: r.status, body: (await r.json()) as any }))));
  return Promise.all(shots.map((shot) => shot()));
}

describe('Repair 3 correction 2 · one open report across several API servers', () => {
  before(async () => {
    d = await openAccessDesk();
    for (let i = 0; i < SERVERS; i++) servers.push(await startServer());
    assert.equal(new Set(servers.map((s) => s.child.pid)).size, SERVERS, 'separate processes');
    assert.equal(new Set(servers.map((s) => s.port)).size, SERVERS, 'separate ports');
  });
  after(async () => {
    for (const { child } of servers) child.kill('SIGTERM');
    await d.api.close();
  });

  test(`the same report sent ${SERVERS * EACH} times at once to ${SERVERS} servers: one report, the rest "already reported"`, async () => {
    const reporter = await d.api.register(`zr3irep${T}`);
    for (let round = 0; round < 5; round++) {
      const place = await prisma.place.create({ data: { slug: `zr3i-${round}-${uniq()}`.toLowerCase(), name: `R3 instances ${round} ${T}`, status: 'PUBLISHED', latitude: -3.3, longitude: 36.6 } });
      const answers = await burst(reporter.token, { targetType: 'PLACE', targetId: place.id, reason: 'Spam or scam' });
      const statuses = answers.map((a) => a.status).sort();
      assert.ok(answers.every((a) => a.status === 201 || (a.status === 200 && a.body.alreadyReported === true)), `round ${round}: ${JSON.stringify(statuses)}`);
      assert.equal(answers.filter((a) => a.status === 201).length, 1, `round ${round}: one saved, answers ${JSON.stringify(statuses)}`);
      assert.equal(await prisma.report.count({ where: { reporterId: reporter.id, targetType: 'PLACE', targetId: place.id } }), 1, `round ${round}: one report in the database`);
      console.log(`ROUND ${round} servers=${servers.map((s) => s.port).join(',')} answers=${JSON.stringify(statuses)}`);
    }
  });

  test('a reported private message sent to every server at once: one report with its sealed copy', async () => {
    const reporter = await d.api.register(`zr3imsg${T}`);
    const author = await d.api.register(`zr3iaut${T}`);
    const dm = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Direct', requestStatus: 'ACCEPTED', members: { create: [{ userId: author.id }, { userId: reporter.id }] } } as never });
    const message = await prisma.message.create({ data: { conversationId: dm.id, userId: author.id, body: `instances ${uniq()}` } });
    const answers = await burst(reporter.token, { messageId: message.id, reason: 'Spam' }, `/api/messages/${dm.id}/report`);
    assert.equal(answers.filter((a) => a.status === 201).length, 1, JSON.stringify(answers.map((a) => a.status)));
    assert.equal(await prisma.report.count({ where: { reporterId: reporter.id, targetId: message.id } }), 1);
  });

  test('two different members reporting the same item at once both count', async () => {
    const [a, b] = [await d.api.register(`zr3ia${T}`), await d.api.register(`zr3ib${T}`)];
    const place = await prisma.place.create({ data: { slug: `zr3i-two-${uniq()}`.toLowerCase(), name: `R3 instances two ${T}`, status: 'PUBLISHED', latitude: -3.3, longitude: 36.6 } });
    await Promise.all([burst(a.token, { targetType: 'PLACE', targetId: place.id, reason: 'Spam or scam' }), burst(b.token, { targetType: 'PLACE', targetId: place.id, reason: 'Spam or scam' })]);
    assert.equal(await prisma.report.count({ where: { targetType: 'PLACE', targetId: place.id } }), 2);
  });

  test('after the report is closed, the member can report the item again (once)', async () => {
    const reporter = await d.api.register(`zr3iagain${T}`);
    const place = await prisma.place.create({ data: { slug: `zr3i-again-${uniq()}`.toLowerCase(), name: `R3 instances again ${T}`, status: 'PUBLISHED', latitude: -3.3, longitude: 36.6 } });
    await burst(reporter.token, { targetType: 'PLACE', targetId: place.id, reason: 'Spam or scam' });
    const first = await prisma.report.findFirstOrThrow({ where: { reporterId: reporter.id, targetId: place.id } });
    assert.equal((await d.api.request('POST', `/cc/moderation/reports/${first.id}`, { token: d.owner, body: { status: 'DISMISSED', note: 'Not a problem' } })).status, 200);
    const again = await burst(reporter.token, { targetType: 'PLACE', targetId: place.id, reason: 'Spam or scam' });
    assert.equal(again.filter((a) => a.status === 201).length, 1);
    assert.equal(await prisma.report.count({ where: { reporterId: reporter.id, targetId: place.id, status: 'OPEN' } }), 1);
  });
});
