import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import sharp from 'sharp';
import { accumulatorOutcome, betLine, pickChoices } from '@enhakkore/shared';
import { evaluate } from '../src/services/predictions';
import { setSportsDbFetch } from '../src/services/sportsDb';
import { ACCOUNTS, prisma, startApi, type Api, invitationLinkFor } from './helpers';
import { localUploadHeaders } from './uploadSample';

/**
 * Sports Predictions: bet slips with booking codes, predictions from real
 * fixtures, automatic result proposals, manual settlement with full history
 * and second-person review, Live Odds & Tips with odds history, analytics,
 * and who may do what.
 */
let api: Api;
let owner = '';
let manager = '';
let managerId = '';
let member = '';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const req = (method: string, p: string, token?: string, body?: unknown) => api.request(method, p, { token, body });

const DAY = 86_400_000;
const state = { finished: false };
const kickoff = () => new Date(Date.now() + (state.finished ? -3 * 3600_000 : 2 * 3600_000));
const ev = () => ({
  idEvent: '9001', strSport: 'Soccer', idLeague: '4328', strLeague: 'English Premier League', strLeagueBadge: 'epl.png', strSeason: '2026-2027', intRound: '14',
  idHomeTeam: '133604', idAwayTeam: '133610', strHomeTeam: 'Arsenal', strAwayTeam: 'Chelsea', strHomeTeamBadge: 'ars.png', strAwayTeamBadge: 'che.png',
  strTimestamp: kickoff().toISOString().slice(0, 19), strVenue: 'Emirates Stadium',
  strStatus: state.finished ? 'FT' : 'NS', intHomeScore: state.finished ? '2' : null, intAwayScore: state.finished ? '1' : null,
});

const mock = async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes('lookupevent.php?id=9001')) return json({ events: [ev()] });
    if (u.includes('lookuptimeline.php?id=9001')) return json({ timeline: state.finished ? [
      { strTimeline: 'Goal', strTimelineDetail: 'Normal Goal', strHome: 'Yes', strPlayer: 'Bukayo Saka', intTime: '23', idTeam: '133604' },
      { strTimeline: 'Goal', strTimelineDetail: 'Normal Goal', strHome: 'No', strPlayer: 'Cole Palmer', intTime: '55', idTeam: '133610' },
      { strTimeline: 'Goal', strTimelineDetail: 'Normal Goal', strHome: 'Yes', strPlayer: 'Kai Havertz', intTime: '81', idTeam: '133604' },
    ] : [] });
    if (u.includes('lookupeventstats.php?id=9001')) return json({ eventstats: state.finished ? [
      { strStat: 'Corner Kicks', intHome: '6', intAway: '4' },
      { strStat: 'Yellow Cards', intHome: '2', intAway: '1' },
      { strStat: 'Red Cards', intHome: '0', intAway: '0' },
    ] : null });
    if (u.includes('lookuplineup.php')) return json({ lineup: null });
    if (u.includes('searchteams.php?t=Arsenal%20FC')) return json({ teams: [{ idTeam: '133604', strTeam: 'Arsenal', strBadge: 'ars.png', strCountry: 'England' }] });
    if (u.includes('searchevents.php?e=Arsenal_vs_Chelsea')) return json({ event: [ev()] });
    if (u.includes('eventsnextleague.php?id=4328')) return json({ events: [ev()] });
    if (u.includes('lookup_all_players.php?id=133604')) return json({ player: [{ idPlayer: '34145937', strPlayer: 'Bukayo Saka', strPosition: 'Right Winger', strNumber: '7' }, { idPlayer: '1', strPlayer: 'Mikel Arteta', strPosition: 'Manager' }] });
    if (u.includes('all_leagues.php')) return json({ leagues: [{ idLeague: '4328', strLeague: 'English Premier League', strSport: 'Soccer' }, { idLeague: '4387', strLeague: 'NBA', strSport: 'Basketball' }] });
    if (u.includes('lookupleague.php')) return json({ leagues: [{ idLeague: '4328', strLeague: 'English Premier League', strCurrentSeason: '2026-2027' }] });
    return json({ events: null, results: null });
  };
async function uploadSlip(token: string) {
  const png = await sharp({ create: { width: 600, height: 1000, channels: 3, background: { r: 20, g: 120, b: 60 } } }).png().toBuffer();
  const ticket = await req('POST', '/uploads/ticket', token, { kind: 'PREDICTION_IMAGE', contentType: 'image/png', bytes: png.length });
  assert.equal(ticket.status, 200, JSON.stringify(ticket.body));
  const form = new FormData();
  for (const [k, v] of Object.entries(ticket.body.fields as Record<string, string>)) form.append(k, v);
  form.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'slip.png');
  const sent = await fetch(ticket.body.uploadUrl, { method: 'POST', body: form, headers: localUploadHeaders(token, ticket.body) });
  const stored = (await sent.json()) as Record<string, string | number>;
  const confirm = await req('POST', '/uploads/confirm', token, { kind: 'PREDICTION_IMAGE', assetId: stored.public_id, version: String(stored.version), signature: stored.signature, format: stored.format, bytes: stored.bytes });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
  return confirm.body.url as string;
}

before(async () => {
  api = await startApi();
  process.env.THESPORTSDB_KEY = 'sdbkey';
  setSportsDbFetch(mock);
  owner = await api.login(ACCOUNTS.admin);

  member = await api.login(ACCOUNTS.michael);
  const role = await prisma.adminRole.findUniqueOrThrow({ where: { name: 'Predictions Manager' } });
  const email = `predictions-${Date.now()}@test.local`;
  const invited = await req('POST', '/cc/people/staff', owner, { email, name: 'Predictions Manager', roleId: role.id });
  assert.ok([200, 201].includes(invited.status), JSON.stringify(invited.body));
  manager = await api.login(email, await api.acceptInvite(invitationLinkFor(email)));
  managerId = (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
});
after(async () => {
  delete process.env.THESPORTSDB_KEY;
  setSportsDbFetch(null);
  await api.close();
});

describe('sports predictions', () => {
  let slipImage = '';
  let betpawaSlip = '';
  let sportySlip = '';
  let predictionId = '';
  let matchId = '';
  const sel: Record<string, string> = {};

  test('admins publish straight away (no compliance step), with the slip dates from–to', async () => {
    slipImage = await uploadSlip(manager);
    const from = new Date(Date.now() - 3600_000).toISOString();
    const until = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const r = await req('POST', '/cc/predictions/slips', manager, { title: 'Dated slip', imageUrl: slipImage, bookmakers: ['SPORTYBET'], sportybetCode: 'dt1', validFrom: from, validUntil: until, status: 'PUBLISHED' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'PUBLISHED');
    assert.equal(r.body.validFrom, from);
    assert.equal(r.body.validUntil, until);
    assert.equal((await req('POST', '/cc/predictions/slips', manager, { title: 'Backwards', imageUrl: slipImage, validFrom: until, validUntil: from })).status, 400, 'until must be after from');
    assert.equal((await req('PUT', '/cc/predictions/compliance', owner, { confirmed: true })).status, 404, 'the compliance step is gone');
    await req('POST', `/cc/predictions/posts/${r.body.id}/status`, manager, { status: 'ARCHIVED' });
  });

  test('a match typed by hand: one-match prediction and a typed bet slip, grouped by match and league', async () => {
    const kick = new Date(Date.now() + 5 * 3600_000).toISOString();
    const manual = { home: 'Simba SC', away: 'Young Africans', league: 'NBC Premier League', kickoffAt: kick };
    const one = await req('POST', '/cc/predictions/predictions', manager, { status: 'PUBLISHED', selections: [
      { manual, market: 'MATCH_RESULT', pick: 'HOME', odds: 2.2, bookmaker: 'BetPawa' },
      { manual, market: 'GOALS', pick: 'OVER', line: 2.5, odds: 1.9 },
    ] });
    assert.equal(one.status, 201, JSON.stringify(one.body));
    assert.equal(one.body.title, 'Simba SC vs Young Africans');
    assert.equal(one.body.selections[0].label, 'Simba SC to win');
    assert.equal(one.body.selections[1].label, 'Over 2.5 goals');
    assert.equal(one.body.selections[0].match.source, 'MANUAL');
    const typedSlip = await req('POST', '/cc/predictions/slips', manager, { title: 'Typed double', status: 'PUBLISHED', selections: [
      { manual, market: 'BTTS', pick: 'YES', odds: 1.8 },
      { manual: { home: 'Azam FC', away: 'KMC FC', kickoffAt: kick }, market: 'DOUBLE_CHANCE', pick: 'HOME_DRAW', odds: 1.3 },
    ] });
    assert.equal(typedSlip.status, 201, JSON.stringify(typedSlip.body));
    assert.equal(typedSlip.body.imageUrl, null, 'a typed slip needs no image');
    assert.equal(typedSlip.body.totalOdds, 2.34);
    assert.equal(typedSlip.body.selections[1].match.league.name, 'Other matches');
    assert.equal((await req('POST', '/cc/predictions/slips', manager, { title: 'Empty slip', status: 'PUBLISHED' })).status, 400, 'an image or matches are needed');
    assert.equal((await req('POST', '/cc/predictions/predictions', manager, { selections: [{ manual: { ...manual, away: 'simba sc' }, market: 'BTTS', pick: 'YES' }] })).status, 400, 'two different teams');
    const all = await req('GET', '/public/predictions/feed?tab=all');
    assert.equal(all.status, 200);
    const g = all.body.matches.find((x: { match: { home: { name: string } } }) => x.match.home.name === 'Simba SC');
    assert.ok(g, 'the typed match is listed');
    assert.equal(g.match.league.name, 'NBC Premier League');
    assert.equal(g.selections.length, 2, 'picks on the same typed match are grouped');
    for (const id of [one.body.id, typedSlip.body.id]) await req('POST', `/cc/predictions/posts/${id}/status`, manager, { status: 'ARCHIVED' });
  });

  test('1. a BetPawa slip is uploaded and published with its booking code', async () => {
    const r = await req('POST', '/cc/predictions/slips', manager, { title: 'Weekend treble', imageUrl: slipImage, bookmakers: ['BETPAWA'], betpawaCode: 'bp7k2q', description: 'Three home wins.', totalOdds: 4.2, stake: 2000, currency: 'TZS', status: 'PUBLISHED' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    betpawaSlip = r.body.id;
    assert.equal(r.body.codes.betpawa, 'BP7K2Q');
    assert.equal(r.body.codes.sportybet, null);
    assert.equal(r.body.codes.validity, 'UNKNOWN', 'never claimed valid without a check');
    assert.equal(r.body.imageUrl, slipImage, 'the original screenshot is kept');
    // A code is required for each bookmaker chosen, and only codes typed in are accepted.
    assert.equal((await req('POST', '/cc/predictions/slips', manager, { title: 'No code', imageUrl: slipImage, bookmakers: ['BETPAWA', 'SPORTYBET'], betpawaCode: 'X1' })).status, 400);
    assert.ok([400, 422].includes((await req('POST', '/cc/predictions/slips', manager, { title: 'Bad code', imageUrl: slipImage, bookmakers: ['BETPAWA'], betpawaCode: 'DROP TABLE;' })).status));
    assert.equal((await req('POST', '/cc/predictions/slips', manager, { title: 'Outside image', imageUrl: 'https://example.com/slip.png', bookmakers: ['BETPAWA'], betpawaCode: 'ABC' })).status, 400);
  });

  test('2–3. a SportyBet slip with optional match lines; both codes reach the public exactly as typed', async () => {
    const r = await req('POST', '/cc/predictions/slips', manager, {
      title: 'Saturday double', imageUrl: slipImage, bookmakers: ['SPORTYBET'], sportybetCode: 'SPB99XY', status: 'PUBLISHED',
      selections: [{ matchText: 'Simba SC vs Yanga SC', market: 'MATCH_RESULT', pick: 'HOME', label: 'Simba SC to win', odds: 2.1, bookmaker: 'SportyBet' }, { matchText: 'Azam FC vs KMC', market: 'GOALS', pick: 'OVER', line: 1.5, odds: 1.4 }],
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    sportySlip = r.body.id;
    assert.equal(r.body.codes.sportybet, 'SPB99XY');
    assert.equal(r.body.codes.betpawa, null);
    assert.equal(r.body.totalOdds, 2.94);
    const feed = await req('GET', '/public/predictions/feed?tab=slips');
    assert.equal(feed.status, 200);
    const ids = feed.body.slips.map((s: { id: string }) => s.id);
    assert.ok(ids.includes(betpawaSlip) && ids.includes(sportySlip));
    const bp = feed.body.slips.find((s: { id: string }) => s.id === betpawaSlip);
    assert.equal(bp.codes.betpawa, 'BP7K2Q');
    // The team records a real check of the codes; only then does it say "valid".
    const check = await req('POST', `/cc/predictions/posts/${betpawaSlip}/codes-check`, manager, { validity: 'VALID' });
    assert.equal(check.status, 200);
    const page = await req('GET', `/public/predictions/post/${betpawaSlip}`);
    assert.equal(page.body.codes.validity, 'VALID');
    assert.ok(page.body.codes.checkedAt);
  });

  test('4–6. a prediction from a real fixture, several markets on one match, one match card', async () => {
    const comps = await req('GET', '/cc/predictions/competitions?q=premier', manager);
    assert.equal(comps.status, 200, JSON.stringify(comps.body));
    assert.equal(comps.body.items[0].name, 'English Premier League');
    assert.ok(!comps.body.items.some((c: { name: string }) => c.name === 'NBA'));
    const fixtures = await req('GET', '/cc/predictions/fixtures?league=4328', manager);
    assert.equal(fixtures.body.items[0].id, 9001);
    const players = await req('GET', '/cc/predictions/players?team=133604', manager);
    assert.deepEqual(players.body.items.map((p: { name: string }) => p.name), ['Bukayo Saka']);
    const r = await req('POST', '/cc/predictions/predictions', manager, {
      description: 'Arsenal strong at home.', status: 'PUBLISHED',
      selections: [
        { eventId: '9001', market: 'MATCH_RESULT', pick: 'HOME', odds: 1.75, bookmaker: 'BetPawa', analysis: 'Five home wins in a row.' },
        { eventId: '9001', market: 'GOALS', pick: 'OVER', line: 1.5, odds: 1.3 },
        { eventId: '9001', market: 'CORNERS', pick: 'OVER', line: 8.5 },
        { eventId: '9001', market: 'PLAYER_SCORE', pick: 'ANYTIME', playerId: '34145937', playerName: 'Bukayo Saka', odds: 2.6 },
        { eventId: '9001', market: 'CARDS', pick: 'OVER', line: 4.5 },
        { eventId: '9001', market: 'FOULS', pick: 'OVER', line: 20.5 },
      ],
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    predictionId = r.body.id;
    assert.equal(r.body.title, 'Arsenal vs Chelsea');
    assert.deepEqual(r.body.selections.map((s: { label: string }) => s.label), ['Arsenal to win', 'Over 1.5 goals', 'Over 8.5 corners', 'Bukayo Saka — anytime goalscorer', 'Over 4.5 cards', 'Over 20.5 fouls']);
    for (const s of r.body.selections) sel[s.market] = s.id;
    matchId = r.body.selections[0].match.id;
    assert.equal(r.body.selections[0].match.home.logo, 'ars.png', 'crests come from the provider');
    assert.ok(r.body.selections.every((s: { match: { id: string } }) => s.match.id === matchId), 'one fixture record');
    // A prediction must use a real fixture.
    assert.equal((await req('POST', '/cc/predictions/predictions', manager, { selections: [{ matchText: 'Made up FC vs Nobody', market: 'MATCH_RESULT', pick: 'HOME' }] })).status, 400);

    const feed = await req('GET', '/public/predictions/feed?tab=upcoming');
    const groups = feed.body.matches.filter((g: { match: { id: string } }) => g.match.id === matchId);
    assert.equal(groups.length, 1, 'selections sit under one match card');
    assert.equal(groups[0].selections.length, 6);
    const page = await req('GET', `/public/predictions/match/${matchId}`);
    assert.equal(page.status, 200);
    assert.equal(page.body.selections.length, 6);
    assert.equal(page.body.match.league.name, 'English Premier League');
    // Each selection keeps its own record and status.
    assert.equal(new Set(page.body.selections.map((s: { id: string }) => s.id)).size, 6);
  });

  test('a typed match the data provider knows is followed from real data (crests, live score, automatic result)', async () => {
    const r = await req('POST', '/cc/predictions/predictions', manager, {
      status: 'DRAFT',
      selections: [{ manual: { home: 'Arsenal FC', away: 'Chelsea', kickoffAt: kickoff().toISOString() }, market: 'BTTS', pick: 'YES' }],
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.selections[0].match.source, 'THESPORTSDB');
    assert.equal(r.body.selections[0].match.eventId, '9001');
    assert.equal(r.body.selections[0].match.home.logo, 'ars.png');
    await prisma.predictionPost.delete({ where: { id: r.body.id } });
  });

  test('8. finished fixture: results are settled automatically from real data; unsupported markets wait', async () => {
    state.finished = true;
    setSportsDbFetch(mock); // the provider's answers are cached for a short while
    await prisma.predictionMatch.update({ where: { id: matchId }, data: { kickoffAt: new Date(Date.now() - 3 * 3600_000) } });
    const run = await req('POST', '/cc/predictions/check-results', manager, {});
    assert.equal(run.status, 200, JSON.stringify(run.body));
    assert.equal(run.body.settled, 5);
    const post = await req('GET', `/cc/predictions/posts/${predictionId}`, manager);
    const by = new Map(post.body.selections.map((s: { id: string }) => [s.id, s]));
    const p = (k: string) => by.get(sel[k]!) as { status: string; evidence: string; settledByName: string; proposedSource: string };
    assert.equal(p('MATCH_RESULT').status, 'WON');
    assert.match(p('MATCH_RESULT').evidence, /2–1/);
    assert.equal(p('GOALS').status, 'WON');
    assert.equal(p('CORNERS').status, 'WON');
    assert.match(p('CORNERS').evidence, /10/);
    assert.equal(p('PLAYER_SCORE').status, 'WON');
    assert.equal(p('CARDS').status, 'LOST');
    assert.equal(p('FOULS').status, 'PENDING', 'no fouls statistic from the provider: waits for a person');
    assert.equal(p('MATCH_RESULT').settledByName, 'Automatic result check');
    assert.ok(p('MATCH_RESULT').proposedSource.includes('TheSportsDB'));
    assert.equal(post.body.outcome, 'LOST', 'one lost pick loses the accumulator');
    const auto = post.body.history.filter((h: { kind: string; actorName: string }) => h.kind === 'SETTLE' && h.actorName === 'Automatic result check');
    assert.equal(auto.length, 5, 'each automatic result is recorded with its evidence');
    // Running again changes nothing.
    assert.equal((await req('POST', '/cc/predictions/check-results', manager, {})).body.settled, 0);
  });

  test('7 & 9. a person settles what the data cannot; the accumulator follows', async () => {
    assert.equal((await req('POST', `/cc/predictions/selections/${sel.FOULS}/settle`, manager, { status: 'WON' })).status, 400, 'evidence is required');
    const fouls = await req('POST', `/cc/predictions/selections/${sel.FOULS}/settle`, manager, { status: 'VOID', evidence: 'No fouls figure published for this match.', source: 'Checked the league site' });
    assert.equal(fouls.status, 200, JSON.stringify(fouls.body));
    assert.equal(fouls.body.post.outcome, 'LOST');
    assert.equal(fouls.body.post.progress.settled, 6);
    const row = await prisma.predictionSelection.findUniqueOrThrow({ where: { id: sel.FOULS! } });
    assert.equal(row.settledById, managerId);
    assert.ok(row.settledAt);

    // The shared rule.
    assert.equal(accumulatorOutcome(['WON', 'PENDING']), 'PENDING');
    assert.equal(accumulatorOutcome(['WON', 'VOID']), 'WON');
    assert.equal(accumulatorOutcome(['VOID', 'VOID']), 'VOID');
    assert.equal(accumulatorOutcome(['WON', 'POSTPONED']), 'PENDING');
    assert.equal(accumulatorOutcome(['WON', 'LOST', 'PENDING']), 'LOST');
    assert.equal(accumulatorOutcome(['WON', 'UNDER_REVIEW']), 'UNDER_REVIEW');
  });

  test('a settled result is never silently overwritten: changes wait for the owner or a second admin', async () => {
    const ask = await req('POST', `/cc/predictions/selections/${sel.CARDS}/settle`, manager, { status: 'WON', evidence: 'A late red card was missed: 4 yellows + 1 red.' });
    assert.equal(ask.status, 200);
    assert.equal(ask.body.waitingForReview, true);
    assert.equal((await prisma.predictionSelection.findUniqueOrThrow({ where: { id: sel.CARDS! } })).status, 'LOST', 'unchanged until reviewed');
    const v = await req('GET', '/cc/predictions/verification?filter=settled', manager);
    const request = v.body.requests.find((r: { selectionId: string }) => r.selectionId === sel.CARDS);
    assert.ok(request);
    assert.equal((await req('POST', `/cc/predictions/requests/${request.id}/approve`, manager, {})).status, 403, 'not by the person who asked');
    const ok = await req('POST', `/cc/predictions/requests/${request.id}/approve`, owner, { note: 'Checked the match report.' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const post = await req('GET', `/cc/predictions/posts/${predictionId}`, owner);
    assert.equal(post.body.selections.find((s: { id: string }) => s.id === sel.CARDS).status, 'WON');
    assert.equal(post.body.outcome, 'WON', 'all won or void');
    const kinds = post.body.history.filter((h: { selectionId: string }) => h.selectionId === sel.CARDS).map((h: { kind: string }) => h.kind);
    for (const k of ['SETTLE', 'CHANGE_REQUEST', 'APPROVE']) assert.ok(kinds.includes(k), `history keeps ${k}`);
    const approved = post.body.history.find((h: { kind: string; selectionId: string }) => h.kind === 'APPROVE' && h.selectionId === sel.CARDS);
    assert.equal(approved.fromStatus, 'LOST');
    assert.equal(approved.toStatus, 'WON');
  });

  test('admins mark a slip Won or Lost; History lists won and lost slips', async () => {
    const r = await req('POST', `/cc/predictions/posts/${betpawaSlip}/settle`, manager, { status: 'WON' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await prisma.predictionPost.findUniqueOrThrow({ where: { id: betpawaSlip } })).outcome, 'WON');
    // A slip with match lines can be marked as a whole too, and that stands.
    const lost = await req('POST', `/cc/predictions/posts/${sportySlip}/settle`, manager, { status: 'LOST' });
    assert.equal(lost.status, 200, JSON.stringify(lost.body));
    assert.equal((await prisma.predictionPost.findUniqueOrThrow({ where: { id: sportySlip } })).outcome, 'LOST');
    const results = await req('GET', '/public/predictions/feed?tab=results');
    assert.ok(results.body.slips.some((s: { id: string }) => s.id === betpawaSlip));
    assert.ok(results.body.history.some((s: { id: string }) => s.id === betpawaSlip));
    assert.ok(results.body.matches.some((g: { match: { id: string } }) => g.match.id === matchId));
    const won = await req('GET', '/public/predictions/feed?tab=results&result=WON');
    assert.ok(won.body.history.every((s: { outcome: string }) => s.outcome === 'WON'));
    assert.ok(won.body.history.some((s: { id: string }) => s.id === betpawaSlip));
    const lostList = await req('GET', '/public/predictions/feed?tab=results&result=LOST');
    assert.ok(lostList.body.history.some((s: { id: string }) => s.id === sportySlip));
    assert.ok(lostList.body.slipRecord.won >= 1 && lostList.body.slipRecord.lost >= 1);
  });

  test('BetPawa-style markets: Draw No Bet and Handicap settle from the score; options and slip lines read like the bookmaker', () => {
    const fin = (home: number, away: number) => ({ fixture: { finished: true, live: false, status: 'FT', score: { home, away }, home: { id: 1 }, away: { id: 2 } }, events: [], lineups: [], statistics: [] }) as unknown as Parameters<typeof evaluate>[1];
    const s = (market: string, pick: string, line: number | null = null) => ({ market, pick, line, scope: 'MATCH', playerName: null });
    assert.equal(evaluate(s('DRAW_NO_BET', 'HOME'), fin(2, 1))?.status, 'WON');
    assert.equal(evaluate(s('DRAW_NO_BET', 'AWAY'), fin(2, 1))?.status, 'LOST');
    assert.equal(evaluate(s('DRAW_NO_BET', 'HOME'), fin(1, 1))?.status, 'VOID', 'a draw returns the stake');
    assert.equal(evaluate(s('HANDICAP', 'HOME', -1), fin(2, 1))?.status, 'LOST', '2–1 with -1 is a handicap draw');
    assert.equal(evaluate(s('HANDICAP', 'DRAW', -1), fin(2, 1))?.status, 'WON');
    assert.equal(evaluate(s('HANDICAP', 'HOME', -1), fin(3, 1))?.status, 'WON');
    assert.equal(evaluate(s('HANDICAP', 'AWAY', 1), fin(1, 1))?.status, 'LOST', 'away +1 on 1–1: the home side gets +1 here, so home wins it');
    assert.equal(evaluate(s('HANDICAP', 'AWAY', -1), fin(0, 0))?.status, 'WON');
    assert.deepEqual(pickChoices('DOUBLE_CHANCE', 'Simba', 'Yanga').map((c) => c.code), ['1X', 'X2', '12']);
    assert.deepEqual(pickChoices('MATCH_RESULT').map((c) => c.code), ['1', 'X', '2']);
    assert.deepEqual(betLine({ market: 'DOUBLE_CHANCE', pick: 'AWAY_DRAW' }), { market: 'Double Chance | Full Time', option: 'X2' });
    assert.deepEqual(betLine({ market: 'MATCH_RESULT', pick: 'HOME' }), { market: '1X2 | Full Time', option: '1' });
    assert.deepEqual(betLine({ market: 'CORNERS', pick: 'OVER', line: 9.5 }), { market: 'Total Corners | Full Time', option: 'Over (9.5)' });
    assert.deepEqual(betLine({ market: 'HANDICAP', pick: 'HOME', line: -1 }), { market: 'Handicap -1 | Full Time', option: '1 (-1)' });
  });

  test('a slip built row by row (date, Team vs Team, market, option, odds) with both codes; when its time is up it waits to be checked', async () => {
    const kick = new Date(Date.now() - 4 * 3600_000).toISOString();
    const row = (home: string, away: string, x: Record<string, unknown>) => ({ manual: { home, away, kickoffAt: kick }, ...x });
    const bad = await req('POST', '/cc/predictions/slips', manager, { title: 'Bad handicap', status: 'PUBLISHED', selections: [row('Coastal Union', 'Namungo FC', { market: 'HANDICAP', pick: 'HOME', line: 0 })] });
    assert.equal(bad.status, 400, 'a handicap needs a whole, non-zero line');
    assert.equal((await req('POST', '/cc/predictions/slips', manager, { title: 'Bad line', status: 'PUBLISHED', selections: [row('Coastal Union', 'Namungo FC', { market: 'GOALS', pick: 'OVER', line: -1.5 })] })).status, 400, 'over/under lines are never negative');
    const pastDue = await req('POST', '/cc/predictions/slips', manager, { title: 'Too late', status: 'PUBLISHED', validUntil: new Date(Date.now() - 60_000).toISOString(), selections: [row('Coastal Union', 'Namungo FC', { market: 'MATCH_RESULT', pick: 'HOME', odds: 2 })] });
    assert.equal(pastDue.status, 400, 'a slip cannot be published with an expiry already past');
    const until = new Date(Date.now() + 5 * 60_000).toISOString();
    const built = await req('POST', '/cc/predictions/slips', manager, {
      title: 'Built 3-team slip', status: 'PUBLISHED', imageUrl: null, bookmakers: ['BETPAWA', 'SPORTYBET'], betpawaCode: 'BP99X', sportybetCode: 'SB77Y', validFrom: new Date(Date.now() - DAY).toISOString(), validUntil: until,
      selections: [
        row('Coastal Union', 'Namungo FC', { market: 'HANDICAP', pick: 'HOME', line: -1, odds: 2.4, bookmaker: 'BetPawa' }),
        row('Dodoma Jiji', 'Tabora United', { market: 'DRAW_NO_BET', pick: 'AWAY', odds: 1.7, bookmaker: 'BetPawa' }),
        row('Mashujaa FC', 'Pamba Jiji', { market: 'CORNERS', pick: 'OVER', line: 8.5, odds: 1.5, bookmaker: 'BetPawa' }),
      ],
    });
    assert.equal(built.status, 201, JSON.stringify(built.body));
    assert.equal(built.body.selections.length, 3);
    assert.equal(built.body.selections[0].label, 'Coastal Union handicap (-1)');
    assert.equal(built.body.selections[1].label, 'Tabora United (draw no bet)');
    assert.equal(built.body.codes.betpawa, 'BP99X');
    assert.equal(built.body.codes.sportybet, 'SB77Y');
    assert.equal(built.body.totalOdds, 6.12, 'total odds from the rows');
    await prisma.predictionPost.update({ where: { id: built.body.id }, data: { validUntil: new Date(Date.now() - 60_000) } });
    assert.equal((await req('POST', '/cc/predictions/run-expiry', manager)).status, 200);
    const overview = await req('GET', '/cc/predictions/overview', manager);
    assert.ok(overview.body.timeUp >= 1, 'the overview counts slips whose time is up');
    const queue = await req('GET', '/cc/predictions/verification?filter=expired', manager);
    assert.equal(queue.status, 200, JSON.stringify(queue.body));
    assert.ok(queue.body.wholeSlips.some((p: { id: string }) => p.id === built.body.id), 'the slip waits under Time up');
    assert.equal(queue.body.items.filter((s: { post: { id: string } }) => s.post.id === built.body.id).length, 3, 'with each of its rows');
    const upcoming = await req('GET', '/public/predictions/feed?tab=upcoming');
    assert.ok(!upcoming.body.slips.some((p: { id: string }) => p.id === built.body.id), 'a closed slip is not shown as upcoming');
    assert.equal((await req('POST', `/cc/predictions/posts/${built.body.id}/settle`, manager, { status: 'WON' })).status, 200);
    const after = await req('GET', '/cc/predictions/verification?filter=expired', manager);
    assert.ok(!after.body.wholeSlips.some((p: { id: string }) => p.id === built.body.id), 'once checked it leaves the queue');
    await req('POST', `/cc/predictions/posts/${built.body.id}/status`, manager, { status: 'ARCHIVED' });
  });

  test('Bet slip lifecycle: built slip → expiry (idempotent) → awaiting → legs reviewed → confirmed by an authorised admin → History; corrections reopen it', async () => {
    const kick = new Date(Date.now() + 3600_000).toISOString();
    const row = (home: string, away: string, x: Record<string, unknown>) => ({ manual: { home, away, kickoffAt: kick }, ...x });
    const legs = [
      row('Simba SC', 'Yanga SC', { market: 'MATCH_RESULT', pick: 'HOME', odds: 2.1, bookmaker: 'BetPawa' }),
      row('Azam FC', 'KMC FC', { market: 'BTTS', pick: 'YES', odds: 1.8, bookmaker: 'BetPawa' }),
      row('Singida BS', 'Namungo FC', { market: 'OTHER', pick: 'CUSTOM', label: 'HT/FT | Full Time — 1/1', odds: 3.4, bookmaker: 'BetPawa' }),
    ];
    const noCode = await req('POST', '/cc/predictions/slips', manager, { title: 'Ready slip', status: 'PUBLISHED', requireCode: true, selections: legs });
    assert.equal(noCode.status, 400, 'a bookmaker-ready slip needs a code');
    const noOdds = await req('POST', '/cc/predictions/slips', manager, { title: 'No odds', status: 'PUBLISHED', requireCode: false, selections: [row('A FC', 'B FC', { market: 'MATCH_RESULT', pick: 'HOME' })] });
    assert.equal(noOdds.status, 400, 'every built selection has its odds');
    assert.equal((await req('POST', '/cc/predictions/slips', manager, { title: 'Bad zone', status: 'PUBLISHED', expiryTimeZone: 'Mars/Olympus', selections: legs })).status, 400);
    const until = new Date(Date.now() + 30 * 60_000);
    const made = await req('POST', '/cc/predictions/slips', manager, {
      title: 'Weekend treble', status: 'PUBLISHED', requireCode: true, bookmakers: ['SPORTYBET'], sportybetCode: 'sb123', description: 'Derby day',
      validUntil: until.toISOString(), expiryTimeZone: 'Africa/Dar_es_Salaam', reminderMinutes: 60, selections: legs,
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const id = made.body.id as string;
    assert.equal(made.body.lifecycle, 'ACTIVE');
    assert.equal(made.body.codes.sportybet, 'SB123');
    assert.equal(made.body.codes.betpawa, null);
    assert.equal(made.body.expiryTimeZone, 'Africa/Dar_es_Salaam');
    assert.equal(made.body.totalOdds, 12.85, '2.10 × 1.80 × 3.40');
    assert.equal(made.body.selections[2].label, 'HT/FT | Full Time — 1/1');
    assert.ok((await req('GET', '/public/predictions/slips?state=active')).body.slips.some((p: { id: string }) => p.id === id), 'active slips list it');
    assert.equal((await req('POST', '/cc/predictions/slips', member, { title: 'x', selections: legs })).status, 403, 'members cannot build slips');

    // Reminder: due 60 minutes before expiry (now within that), sent once.
    const r1 = await req('POST', '/cc/predictions/run-expiry', manager);
    assert.ok(r1.body.reminded >= 1);
    assert.equal((await req('POST', '/cc/predictions/run-expiry', manager)).body.reminded, 0, 'reminder sent once');
    assert.equal(await prisma.notification.count({ where: { dedupeKey: `slip-reminder:${id}` } }), 1);

    // Expiry: moves it once; no result decided.
    await prisma.predictionPost.update({ where: { id }, data: { validUntil: new Date(Date.now() - 1000) } });
    assert.ok((await req('POST', '/cc/predictions/run-expiry', manager)).body.expired >= 1);
    assert.equal((await req('POST', '/cc/predictions/run-expiry', manager)).body.expired, 0, 'expiry is idempotent');
    const row1 = await prisma.predictionPost.findUniqueOrThrow({ where: { id } });
    assert.ok(row1.awaitingSince);
    assert.equal(row1.outcome, 'PENDING', 'expiry never decides a result');
    assert.equal(await prisma.predictionSettlement.count({ where: { postId: id, kind: 'EXPIRED' } }), 1);
    assert.ok(!(await req('GET', '/public/predictions/slips?state=active')).body.slips.some((p: { id: string }) => p.id === id), 'gone from active');
    const pub = (await req('GET', '/public/predictions/slips?state=awaiting')).body.slips.find((p: { id: string }) => p.id === id);
    assert.equal(pub.lifecycle, 'AWAITING', 'members see it awaiting verification');
    const queue = await req('GET', '/cc/predictions/settlement', manager);
    assert.equal(queue.status, 200);
    const q = queue.body.awaiting.find((p: { id: string }) => p.id === id);
    assert.ok(q && q.history.some((h: { kind: string }) => h.kind === 'EXPIRED'), 'in Bet Slip Settlement with its history');
    assert.equal((await req('GET', '/cc/predictions/settlement', member)).status, 403);

    // Legs: one postponed keeps it waiting.
    const [a, b, c] = made.body.selections.map((x: { id: string }) => x.id);
    const mark = (sid: string, status: string, evidence = 'Checked the official match report') => req('POST', `/cc/predictions/selections/${sid}/settle`, manager, { status, evidence, source: 'Official league site' });
    assert.equal((await mark(a, 'WON')).status, 200);
    assert.equal((await mark(b, 'VOID', 'Match abandoned')).status, 200);
    assert.equal((await mark(c, 'POSTPONED', 'Moved to next week')).status, 200);
    const early = await req('POST', `/cc/predictions/slips/${id}/confirm`, manager, { voidRule: 'REMOVE_LEG' });
    assert.equal(early.status, 409, 'every leg must be reviewed first');
    assert.equal((await req('GET', `/public/predictions/post/${id}`)).body.outcome, 'PENDING');
    assert.equal((await mark(c, 'WON', 'HT 1-0, FT 2-0')).status, 200);
    // All legs done: the public still sees no result until confirmed.
    assert.equal((await req('GET', `/public/predictions/post/${id}`)).body.outcome, 'PENDING', 'no public result before verification');
    assert.equal((await req('POST', `/cc/predictions/slips/${id}/confirm`, member, {})).status, 403);
    assert.equal((await req('POST', `/cc/predictions/slips/${id}/confirm`, manager, { voidRule: 'MANUAL' })).status, 400, 'manual void rule needs a chosen result');
    assert.equal((await req('POST', `/cc/predictions/slips/${id}/confirm`, manager, { voidRule: 'REMOVE_LEG', status: 'LOST' })).status, 400, 'overriding the legs needs a note');
    const ok = await req('POST', `/cc/predictions/slips/${id}/confirm`, manager, { voidRule: 'REMOVE_LEG', note: 'All checked.' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.post.outcome, 'WON', 'won + void (leg removed) + won = WON');
    assert.equal(ok.body.post.lifecycle, 'SETTLED');
    assert.equal(ok.body.post.voidRule, 'REMOVE_LEG');
    assert.ok(ok.body.post.verifiedByName);
    assert.equal((await req('POST', `/cc/predictions/slips/${id}/confirm`, manager, { voidRule: 'REMOVE_LEG' })).status, 409, 'already that result');
    const hist = await req('GET', '/public/predictions/slips?state=history&result=WON');
    const h = hist.body.slips.find((p: { id: string }) => p.id === id);
    assert.ok(h && h.verifiedAt && h.codes.sportybet === 'SB123', 'History: result, verification date and codes');
    assert.ok(!(await req('GET', '/public/predictions/slips?state=history&result=LOST')).body.slips.some((p: { id: string }) => p.id === id));
    const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
    assert.ok((await req('GET', `/public/predictions/slips?state=history&from=${today}&to=${today}`)).body.slips.some((p: { id: string }) => p.id === id), 'date range filter');
    assert.ok(!(await req('GET', '/public/predictions/slips?state=history&from=2001-01-01&to=2001-01-02')).body.slips.some((p: { id: string }) => p.id === id));
    const v = await prisma.predictionSettlement.findFirstOrThrow({ where: { postId: id, kind: 'VERIFY' } });
    assert.equal(v.toStatus, 'WON');
    assert.equal(v.source, 'Void rule: REMOVE_LEG');

    // SLIP_VOID rule on the same legs gives VOID (worked out, not stored here).
    const { slipResult } = await import('../src/routes/predictions');
    assert.equal(slipResult(['WON', 'VOID', 'WON'], 'SLIP_VOID'), 'VOID');
    assert.equal(slipResult(['WON', 'LOST', 'VOID'], 'REMOVE_LEG'), 'LOST');
    assert.equal(slipResult(['VOID', 'VOID'], 'REMOVE_LEG'), 'VOID');
    assert.equal(slipResult(['WON', 'POSTPONED'], 'REMOVE_LEG'), null);

    // A correction to a leg (owner) reopens the slip for a new verification; history is kept.
    const fix = await req('POST', `/cc/predictions/selections/${c}/settle`, owner, { status: 'LOST', evidence: 'Score was corrected by the league: 0-1.' });
    assert.equal(fix.status, 200, JSON.stringify(fix.body));
    const again = await prisma.predictionPost.findUniqueOrThrow({ where: { id } });
    assert.equal(again.verifiedAt, null, 'back to awaiting verification');
    assert.equal(await prisma.predictionSettlement.count({ where: { postId: id, kind: { in: ['VERIFY', 'REOPEN'] } } }), 2);
    assert.equal((await req('GET', `/public/predictions/post/${id}`)).body.outcome, 'PENDING');
    const re = await req('POST', `/cc/predictions/slips/${id}/confirm`, owner, { voidRule: 'REMOVE_LEG', note: 'Re-checked after the correction.' });
    assert.equal(re.body.post.outcome, 'LOST');
    assert.equal((await req('GET', `/public/predictions/post/${id}`)).body.outcome, 'LOST');
  });

  test('admins see who viewed and who copied a slip; members do not', async () => {
    const grace = await api.login(ACCOUNTS.grace);
    assert.equal((await req('POST', '/public/predictions/audience', grace, { postId: betpawaSlip, action: 'VIEW' })).body.counted, true);
    assert.equal((await req('POST', '/public/predictions/audience', grace, { postId: betpawaSlip, action: 'VIEW' })).body.counted, false, 'refresh not counted');
    assert.equal((await req('POST', '/public/predictions/audience', grace, { postId: betpawaSlip, action: 'COPY', bookmaker: 'betpawa' })).status, 200);
    await req('POST', '/public/predictions/audience', undefined, { postId: betpawaSlip, action: 'VIEW' });
    assert.equal((await req('GET', `/public/predictions/post/${betpawaSlip}/audience`, grace)).status, 403);
    const a = await req('GET', `/public/predictions/post/${betpawaSlip}/audience`, manager);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(a.body.viewers.length, 1);
    assert.match(a.body.viewers[0].name, /grace/i);
    assert.equal(a.body.anonymousViewers, 1);
    assert.equal(a.body.copiers[0].bookmaker, 'betpawa');
    assert.equal(a.body.copies, 1);
    const list = await req('GET', '/cc/predictions/posts?kind=SLIP', manager);
    assert.equal(list.body.items.find((p: { id: string }) => p.id === betpawaSlip).audience.copies, 1);
    const feed = await req('GET', '/public/predictions/feed?tab=results', manager);
    assert.equal(feed.body.slips.find((p: { id: string }) => p.id === betpawaSlip).audience.viewers, 2);
    const pub = await req('GET', '/public/predictions/feed?tab=results', grace);
    assert.equal(pub.body.slips.find((p: { id: string }) => p.id === betpawaSlip).audience, undefined, 'members never see it');
  });

  test('groups in the predictions chat stay off until the owner allows them', async () => {
    const c = await req('GET', '/public/predictions/community', owner);
    assert.equal(c.body.owner, true);
    assert.equal(c.body.groupsAllowed, false);
    const slug = c.body.community.slug;
    const grace = await api.login(ACCOUNTS.grace);
    await req('POST', `/community/communities/${slug}/join`, grace, {});
    const group = { name: 'Weekend accas', summary: 'Weekend accumulators.', coverImage: slipImage, logoUrl: slipImage };
    const refused = await req('POST', `/community/xp/communities/${slug}/groups`, grace, group);
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal((await req('PUT', '/community/predictions/chat-settings', manager, { groupsAllowed: true })).status, 403, 'owner only');
    assert.equal((await req('PUT', '/community/predictions/chat-settings', owner, { groupsAllowed: true })).status, 200);
    assert.equal((await req('GET', '/public/predictions/community', grace)).body.groupsAllowed, true);
    assert.equal((await req('GET', '/public/predictions/community', grace)).body.owner, false);
    await req('PUT', '/community/predictions/chat-settings', owner, { groupsAllowed: false });
  });

  test('the Predictions Manager role runs the predictions community, and only that one', async () => {
    const role = await prisma.adminRole.findUniqueOrThrow({ where: { name: 'Predictions Manager' } });
    assert.ok(JSON.parse(role.permissions).includes('predictions.*'));
    const slug = (await req('GET', '/public/predictions/community', owner)).body.community.slug;
    const grace = await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.grace } });
    const members = await req('GET', `/community/xp/communities/${slug}/members`, manager);
    assert.equal(members.status, 200, JSON.stringify(members.body));
    const made = await req('POST', `/community/xp/communities/${slug}/roles`, manager, { userId: grace.id, role: 'ADMIN' });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const ann = await req('POST', `/community/xp/communities/${slug}/announcements`, manager, { title: 'Weekend slips', body: 'New slips are up.' });
    assert.ok([200, 201].includes(ann.status), JSON.stringify(ann.body));
    assert.equal((await req('POST', `/community/xp/communities/${slug}/roles`, manager, { userId: grace.id, role: 'MEMBER' })).status, 200);
    // Another community stays out of reach.
    const other = await prisma.community.create({ data: { slug: `other-${Date.now()}`, name: 'Another community', kind: 'COMMUNITY', status: 'PUBLISHED' } });
    assert.equal((await req('GET', `/community/xp/communities/${other.slug}/members`, manager)).status, 403);
  });

  test('Live Odds & Tips: new odds keep the old ones with their times; expired tips are never shown as current', async () => {
    assert.equal((await req('POST', '/community/predictions/tips', member, { title: 'x', expiresAt: new Date(Date.now() + DAY).toISOString(), selection: { matchText: 'A vs B', market: 'BTTS', pick: 'YES' } })).status, 403);
    const tip = await req('POST', '/community/predictions/tips', owner, { title: 'BTTS in the derby', description: 'Both sides scoring freely.', expiresAt: new Date(Date.now() + 2 * 3600_000).toISOString(), selection: { eventId: '9001', market: 'BTTS', pick: 'YES', odds: 1.85, bookmaker: 'SportyBet' } });
    assert.equal(tip.status, 201, JSON.stringify(tip.body));
    const moved = await req('POST', `/community/predictions/tips/${tip.body.id}/odds`, owner, { odds: 1.95, bookmaker: 'SportyBet' });
    assert.equal(moved.status, 200);
    assert.equal(moved.body.selections[0].odds, 1.95);
    assert.deepEqual(moved.body.selections[0].oddsHistory.map((o: { odds: number }) => o.odds), [1.95, 1.85]);
    await prisma.predictionPost.update({ where: { id: tip.body.id }, data: { validUntil: new Date(Date.now() - 60_000) } });
    const tips = await req('GET', '/public/predictions/tips');
    assert.ok(!tips.body.active.some((t: { id: string }) => t.id === tip.body.id));
    assert.ok(tips.body.expired.some((t: { id: string; expired: boolean }) => t.id === tip.body.id && t.expired));
    assert.equal((await req('POST', `/community/predictions/tips/${tip.body.id}/odds`, owner, { odds: 2.1 })).status, 409, 'expired odds cannot be refreshed');
    const community = await req('GET', '/public/predictions/community', owner);
    assert.equal(community.body.community.name, 'Predictions Community');
    assert.equal(community.body.canPublishTips, true);
  });

  test('10. analytics: page views and unique viewers, refreshes not inflated', async () => {
    const visitor1 = await api.login(ACCOUNTS.grace);
    for (let i = 0; i < 3; i += 1) await req('POST', '/public/predictions/view', visitor1, { subjectType: 'POST', id: sportySlip, kind: 'SLIP' });
    await req('POST', '/public/predictions/view', owner, { subjectType: 'POST', id: sportySlip, kind: 'SLIP' });
    await req('POST', '/public/predictions/view', visitor1, { subjectType: 'MATCH', id: matchId, kind: 'PREDICTION' });
    const a = await req('GET', '/cc/predictions/analytics', owner);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(a.body.totals.slipViews, 2, 'three refreshes by one visitor count once');
    assert.equal(a.body.totals.slipViewers, 2);
    assert.equal(a.body.totals.uniqueViewers, 2);
    assert.equal(a.body.totals.pageViews, 3);
    assert.equal(a.body.mostViewedSlips[0].title, 'Saturday double');
    assert.equal(a.body.mostViewedPredictions[0].title, 'Arsenal vs Chelsea');
    assert.ok(a.body.results.won >= 6);
    assert.equal(typeof a.body.results.accuracy, 'number');
    const onlySlips = await req('GET', '/cc/predictions/analytics?kind=SLIP', owner);
    assert.equal(onlySlips.body.totals.predictionViews, 0);
    assert.equal((await req('GET', '/cc/predictions/analytics', member)).status, 403);
  });

  test('11. members cannot publish, settle, upload slips or see the control centre; under-18s are kept out', async () => {
    assert.equal((await req('POST', '/cc/predictions/slips', member, { title: 'Mine', imageUrl: slipImage, bookmakers: ['BETPAWA'], betpawaCode: 'ABC' })).status, 403);
    assert.equal((await req('POST', `/cc/predictions/selections/${sel.GOALS}/settle`, member, { status: 'LOST', evidence: 'x' })).status, 403);
    assert.equal((await req('POST', `/cc/predictions/posts/${sportySlip}/status`, member, { status: 'HIDDEN' })).status, 403);
    assert.equal((await req('POST', '/uploads/ticket', member, { kind: 'PREDICTION_IMAGE', contentType: 'image/png', bytes: 100 })).status, 403);
    assert.equal((await req('POST', '/cc/predictions/slips', undefined, {})).status, 401);
    const michael = await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.michael } });
    await prisma.user.update({ where: { id: michael.id }, data: { dateOfBirth: new Date(Date.now() - 15 * 365.25 * DAY) } });
    assert.equal((await req('GET', '/public/predictions/feed', member)).status, 200, 'open to everyone by default');
    assert.equal((await req('PUT', '/cc/predictions/access', member, { ageGate: true, minAge: 18 })).status, 403, 'members cannot change the limit');
    assert.equal((await req('PUT', '/cc/predictions/access', owner, { ageGate: true, minAge: 18 })).status, 200);
    assert.deepEqual((await req('GET', '/public/predictions/access')).body, { ageGate: true, minAge: 18 });
    assert.equal((await req('GET', '/public/predictions/feed', member)).status, 403, 'with the limit on, under-18s are kept out');
    assert.equal((await req('PUT', '/cc/predictions/access', owner, { ageGate: false, minAge: 18 })).status, 200);
    assert.equal((await req('GET', '/public/predictions/feed', member)).status, 200);
    await req('PUT', '/cc/predictions/access', owner, { ageGate: true, minAge: 18 });
    assert.equal((await req('GET', '/public/predictions/feed', member)).status, 403);
    await prisma.user.update({ where: { id: michael.id }, data: { dateOfBirth: michael.dateOfBirth } });
    assert.equal((await req('GET', '/public/predictions/feed', member)).status, 200);
    await req('PUT', '/cc/predictions/access', owner, { ageGate: false, minAge: 18 });
  });
});
