import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';

/**
 * Repair 5, D-5: limits hold when people join at the same moment.
 * Audit evidence: session limit 2 took 9; gathering limit 2 took 4; a
 * tournament with 2 slots took 20; a team of 2 grew to 12; when 3 of 4 guests
 * left together, only 1 of 4 waiting moved up.
 */
let api: Api;
const stamp = Date.now().toString(36);
let n = 0;
const uid = () => `${stamp}${++n}`;
const DAY = 86_400_000;
/** PostgreSQL (production) answers every request; SQLite (tests only) may answer some "busy, try again" (503). */
const isPostgres = /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? '');
/** SQLite lets one writer through at a time, so fewer people keep its run short. */
const PEOPLE = isPostgres ? 20 : 6;
/** The limit is reached exactly on PostgreSQL; on SQLite some may be turned away as busy, but never more than the limit get in. */
const filled = (count: number, limit: number) => (isPostgres ? assert.equal(count, limit) : assert.ok(count >= 1 && count <= limit, `${count} of ${limit}`));
const allowed = (answers: { status: number; body: any }[], codes: number[]) =>
  assert.ok(answers.every((a) => codes.includes(a.status) || (!isPostgres && a.status === 503)), JSON.stringify(answers.map((a) => [a.status, a.body?.error?.code ?? a.body?.status])));
const members = (count: number) => Promise.all(Array.from({ length: count }, () => api.register('r5lim')));

before(async () => { api = await startApi(); });
after(async () => api.close());

describe('limits under simultaneous joins', () => {
  test('a session with 2 places registers at most 2', async () => {
    const activity = await prisma.activity.create({ data: { slug: `r5-ses-${uid()}`, title: 'Repair 5 sessions', description: 'd', organiserName: 'Host', status: 'PUBLISHED', recurrence: 'Every Saturday' } });
    const session = await prisma.activitySession.create({ data: { activityId: activity.id, startsAt: new Date(Date.now() + 5 * DAY), capacity: 2 } });
    const people = await members(PEOPLE);
    const answers = await Promise.all(people.map((m) => api.request('POST', `/community/sessions/${session.id}/register`, { token: m.token })));
    allowed(answers, [201, 409]);
    filled(await prisma.sessionRegistration.count({ where: { sessionId: session.id, status: 'REGISTERED' } }), 2);
    // A registered member asking again is told they are registered, and is sent nothing new.
    const winner = people[answers.findIndex((a) => a.status === 201)]!;
    const sent = await prisma.notification.count({ where: { userId: winner.id } });
    assert.equal((await api.request('POST', `/community/sessions/${session.id}/register`, { token: winner.token })).status, 201);
    assert.equal(await prisma.notification.count({ where: { userId: winner.id } }), sent);
  });

  test('a gathering with 2 places has at most 2 going, and the rest wait', async () => {
    const [host, ...people] = await members(PEOPLE + 1);
    const g = await prisma.gathering.create({ data: { shareCode: `r5${uid()}`, slug: `r5-g-${uid()}`, title: 'Repair 5 evening', description: 'd', hostId: host!.id, startsAt: new Date(Date.now() + 5 * DAY), status: 'PUBLISHED', visibility: 'PUBLIC', capacity: 2 } });
    const answers = await Promise.all(people.map((m) => api.request('POST', `/community/xp/gatherings/${g.slug}/rsvp`, { token: m.token, body: { status: 'GOING' } })));
    allowed(answers, [200]);
    filled(await prisma.gatheringRsvp.count({ where: { gatheringId: g.id, status: 'GOING' } }), 2);
  });

  test('when 3 of 4 guests leave together, 3 of the 4 waiting move up', async () => {
    const [host, ...people] = await members(9);
    const g = await prisma.gathering.create({ data: { shareCode: `r5${uid()}`, slug: `r5-g-${uid()}`, title: 'Repair 5 evening', description: 'd', hostId: host!.id, startsAt: new Date(Date.now() + 5 * DAY), status: 'PUBLISHED', visibility: 'PUBLIC', capacity: 4 } });
    const rsvp = (token: string, status: string) => api.request('POST', `/community/xp/gatherings/${g.slug}/rsvp`, { token, body: { status } });
    const going = people.slice(0, 4);
    const waiting = people.slice(4, 8);
    for (const m of going) assert.equal((await rsvp(m.token, 'GOING')).body.status, 'GOING');
    for (const m of waiting) assert.equal((await rsvp(m.token, 'GOING')).body.status, 'WAITLIST');
    let answers = await Promise.all(going.slice(0, 3).map((m) => rsvp(m.token, 'NOT_GOING')));
    allowed(answers, [200]);
    // SQLite only: anyone told "busy" tries again.
    for (const [i, a] of answers.entries()) if (a.status === 503) answers[i] = await rsvp(going[i]!.token, 'NOT_GOING');
    answers = answers.filter(Boolean);
    assert.equal(await prisma.gatheringRsvp.count({ where: { gatheringId: g.id, status: 'GOING' } }), 4);
    assert.equal(await prisma.gatheringRsvp.count({ where: { gatheringId: g.id, status: 'WAITLIST' } }), 1);
    assert.equal(await prisma.notification.count({ where: { userId: { in: waiting.map((m) => m.id) }, title: { startsWith: "You're in" } } }), 3);
  });

  test('a tournament with 2 slots takes at most 2 entries', async () => {
    const t = await prisma.tournament.create({ data: { slug: `r5-t-${uid()}`, title: 'Repair 5 cup', status: 'REGISTRATION_OPEN', startsAt: new Date(Date.now() + 5 * DAY), slots: 2, format: 'SOLO', teamSize: 1 } });
    const people = await members(PEOPLE);
    const answers = await Promise.all(people.map((m, i) => api.request('POST', `/community/tournaments/${t.slug}/register`, { token: m.token, body: { playerName: `Player ${i}`, gameUid: `uid-${i}-${uid()}`, agreedRules: true } })));
    allowed(answers, [201, 409]);
    filled(await prisma.tournamentEntry.count({ where: { tournamentId: t.id } }), 2);
  });

  test('one player registering four times at once gets one entry', async () => {
    const t = await prisma.tournament.create({ data: { slug: `r5-t-${uid()}`, title: 'Repair 5 cup', status: 'REGISTRATION_OPEN', startsAt: new Date(Date.now() + 5 * DAY), slots: 10, format: 'SOLO', teamSize: 1 } });
    const [m] = await members(1);
    const answers = await Promise.all(Array.from({ length: 4 }, (_, i) => api.request('POST', `/community/tournaments/${t.slug}/register`, { token: m!.token, body: { playerName: 'Solo Player', gameUid: `uid-solo-${i}-${uid()}`, agreedRules: true } })));
    allowed(answers, [201, 409]);
    assert.equal(await prisma.tournamentEntry.count({ where: { tournamentId: t.id } }), 1);
  });

  test('a team of 2 never grows past 2 when several people join at once', async () => {
    const t = await prisma.tournament.create({ data: { slug: `r5-t-${uid()}`, title: 'Repair 5 team cup', status: 'REGISTRATION_OPEN', startsAt: new Date(Date.now() + 5 * DAY), slots: 10, format: 'TEAM', teamSize: 2 } });
    const [captain, ...people] = await members(isPostgres ? 11 : 5);
    const made = await api.request('POST', `/community/tournaments/${t.slug}/register`, { token: captain!.token, body: { playerName: 'Captain', gameUid: `uid-cap-${uid()}`, teamName: `Team ${uid()}`, agreedRules: true } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const answers = await Promise.all(people.map((m, i) => api.request('POST', `/community/tournaments/${t.slug}/join-team`, { token: m.token, body: { inviteCode: made.body.inviteCode, playerName: `Mate ${i}`, gameUid: `uid-mate-${i}-${uid()}`, agreedRules: true } })));
    allowed(answers, [201, 409]);
    const entry = await prisma.tournamentEntry.findFirstOrThrow({ where: { tournamentId: t.id }, include: { _count: { select: { members: true } } } });
    // The captain plus one member makes a team of 2.
    filled(entry._count.members, 1);
  });
});
