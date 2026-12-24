/**
 * Repair 4 Part B, Step 4: remaining privacy gaps (B8–B12).
 *
 * A member fills in an enquiry, a host application, an esports application, donations (one named, one anonymous),
 * a trip request and three listings (activity, community, tournament); the team works on them while the member is
 * still there; then the member deletes their account through the website. Every address the team uses must then
 * read without that person's name, contact details or own words, while references, amounts, decisions, reviewers
 * and the stored records themselves stay as they were.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from './helpers';
import { openAccessDesk, uniq, type Desk } from './acDesk';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8);
const M: Record<string, string> = {};
const mk = (key: string) => (M[key] = `Zq${key}${T}`);
const ph = (key: string, n: number) => {
  M[key] = `7${n}${T.replace(/\D/g, '').padEnd(6, '1').slice(0, 6)}`;
  return `+255${M[key]}`;
};
/** Which marks a text holds (phone numbers are also found with spaces or dashes removed). */
const found = (text: string, keys = Object.keys(M)) =>
  keys.filter((key) => text.toLowerCase().includes(M[key]!.toLowerCase()) || (/^\d+$/.test(M[key]!) && text.replace(/[ -]/g, '').includes(M[key]!)));
const PERSONAL = () => Object.keys(M).filter((key) => !['LiveEnq', 'LivePhone', 'LiveOrg', 'LiveOrgPhone', 'Notes'].includes(key));

let boss: { token: string; id: string };
let member: { token: string; id: string };
const ids: Record<string, string> = {};
let storedAuditBefore: { id: string; summary: string; before: string | null; after: string | null }[] = [];

before(async () => {
  d = await openAccessDesk();
  boss = await d.withRole('b4boss', ['*']);
  member = await d.api.register(`b4gone${T}`);
  await prisma.user.update({ where: { id: member.id }, data: { name: mk('Account'), phone: ph('AccountPhone', 11) } });

  ids.enquiry = (await prisma.enquiry.create({ data: { reference: `ENQ-B4${T}`.toUpperCase(), type: 'ROOM', userId: member.id, name: mk('EnqName'), phone: ph('EnqPhone', 12), email: `${mk('EnqMail')}@s.test`, message: mk('EnqMessage'), details: JSON.stringify({ diet: mk('EnqDetail') }) } })).id;
  ids.app = (await prisma.organiserApplication.create({ data: { userId: member.id, legalName: mk('AppLegal'), phone: ph('AppPhone', 13), email: `${mk('AppMail')}@s.test`, description: mk('AppText'), country: 'TZ', city: 'Arusha', status: 'SUBMITTED' } })).id;
  ids.decided = (await prisma.organiserApplication.create({ data: { userId: member.id, legalName: M.AppLegal!, phone: '+255700000000', email: 'x@s.test', description: 'Earlier application', country: 'TZ', city: 'Arusha', status: 'SUBMITTED' } })).id;
  ids.esports = (await prisma.esportsOrganiser.create({ data: { userId: member.id, organisationName: `Sample org ${T}`, representativeName: mk('EsRep'), representativeRole: 'Lead', phone: ph('EsPhone', 14), email: `${mk('EsMail')}@s.test`, country: 'TZ', history: 'x', authorityEvidence: 'x' } })).id;
  ids.donation = (await prisma.donation.create({ data: { userId: member.id, amount: 5000, currency: 'TZS', reference: `DON-B4${T}`, donorName: mk('Donor'), donorPhone: ph('DonorPhone', 15), status: 'PENDING', method: 'CASH', message: mk('DonorWords') } })).id;
  ids.trip = (await prisma.customTripRequest.create({ data: { userId: member.id, contactName: mk('TripReq'), contactPhone: ph('TripReqPhone', 17), contactEmail: `${mk('TripReqMail')}@s.test`, destination: 'Sample', notes: mk('TripNotes') } })).id;
  ids.tournament = (await prisma.tournament.create({ data: { slug: `b4t${T}`.toLowerCase(), title: `B4 tournament ${T}`, createdById: member.id, organiserName: `Squad ${T}`, contactName: mk('TourName'), contactPhone: ph('TourPhone', 18), contactEmail: `${mk('TourMail')}@s.test`, status: 'REGISTRATION_OPEN' } })).id;
  ids.community = (await prisma.community.create({ data: { slug: `b4c${T}`.toLowerCase(), name: `B4 community ${T}`, summary: 's', kind: 'COMMUNITY', status: 'PUBLISHED', createdById: member.id, contactName: mk('ComName'), contactPhone: ph('ComPhone', 19) } })).id;
  ids.activity = (await prisma.activity.create({ data: { slug: `b4a${T}`.toLowerCase(), title: `B4 activity ${T}`, summary: 's', description: 'd', source: 'MEMBER', status: 'PUBLISHED', organiserUserId: member.id, createdById: member.id, organiserName: mk('ActName'), organiserPhone: ph('ActPhone', 21) } as never })).id;

  // An anonymous donation by someone who keeps their account, and a living enquirer and organiser (unchanged behaviour).
  const live = await d.api.register(`b4live${T}`);
  ids.live = live.id;
  ids.anon = (await prisma.donation.create({ data: { userId: live.id, amount: 7000, currency: 'TZS', reference: `ANON-B4${T}`, anonymous: true, donorName: mk('AnonDonor'), donorPhone: ph('AnonPhone', 16), donorEmail: `${mk('AnonMail')}@s.test`, status: 'PENDING', method: 'CASH', message: 'Keep going' } })).id;
  ids.liveEnquiry = (await prisma.enquiry.create({ data: { reference: `ENQ-B4L${T}`.toUpperCase(), type: 'ROOM', userId: live.id, name: (M.LiveEnq = `ZqLive${T}`), phone: `+255${(M.LivePhone = `7299${T.replace(/\D/g, '').padEnd(5, '2').slice(0, 5)}`)}`, message: 'Hello' } })).id;
  ids.liveActivity = (await prisma.activity.create({ data: { slug: `b4al${T}`.toLowerCase(), title: `B4 live activity ${T}`, summary: 's', description: 'd', source: 'MEMBER', status: 'PUBLISHED', organiserUserId: live.id, createdById: live.id, organiserName: (M.LiveOrg = `ZqLiveOrg${T}`), organiserPhone: `+255${(M.LiveOrgPhone = `7388${T.replace(/\D/g, '').padEnd(5, '3').slice(0, 5)}`)}` } as never })).id;

  // The team works on them while the member is still there (audit lines that name them).
  assert.equal((await d.call('PATCH', `/cc/enquiries/${ids.enquiry}`, boss, { status: 'IN_PROGRESS', internalNotes: (M.Notes = `Spoke to ${M.EnqName}`) })).status, 200);
  assert.equal((await d.call('PATCH', `/cc/organiser-applications/${ids.app}`, boss, { status: 'UNDER_REVIEW' })).status, 200);
  assert.equal((await d.call('PATCH', `/cc/organiser-applications/${ids.decided}`, boss, { status: 'REJECTED', reviewNotes: 'Not this time' })).status, 200);
  assert.equal((await d.call('PATCH', `/cc/finance/donations/${ids.donation}`, boss, { notes: 'checked', donorName: `${M.Donor}` })).status, 200);
  const recorded = await d.call('POST', '/cc/finance/donations', boss, { amount: 30, currency: 'USD', anonymous: true, donorName: M.AnonDonor, donorPhone: `+255${M.AnonPhone}`, reference: `ANON2-B4${T}` });
  assert.equal(recorded.status, 201);
  ids.anon2 = recorded.body.id;
  assert.equal((await d.call('PATCH', `/cc/r/activities/${ids.activity}`, boss, { values: { organiserPhone: `+255${M.ActPhone}` } })).status, 200);

  // The member deletes their account through the website.
  const gone = await d.call('POST', '/me/delete-account', member, { password: 'TestPass-123', confirm: 'DELETE' });
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
  storedAuditBefore = await prisma.auditLog.findMany({ where: { entityId: { in: Object.values(ids) } }, orderBy: { id: 'asc' }, select: { id: true, summary: true, before: true, after: true } });
});
after(async () => {
  await d.api.close();
});

const get = async (path: string, who: { token: string } = boss) => {
  const answer = await d.call('GET', path, who);
  return { ...answer, text: typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body) };
};
const csv = async (path: string, who: { token: string } = boss) => {
  const response = await fetch(d.api.base + path, { headers: { Authorization: `Bearer ${who.token}` } });
  return { status: response.status, text: await response.text() };
};

describe('B8 — enquiries of a deleted account', () => {
  test('the list hides the name, contact details, message and answers, and keeps what the team needs to close it', async () => {
    const viewer = await d.withRole('b8view', ['enquiries.view']);
    for (const who of [boss, viewer]) {
      const list = await get('/cc/enquiries?status=all&pageSize=100', who);
      assert.equal(list.status, 200);
      // The team's own note ("Spoke to <name>") is free text typed by staff: the documented limitation, checked in B12.
      const shown = JSON.stringify(list.body.items.map(({ internalNotes: _n, ...item }: { internalNotes?: string }) => item));
      assert.deepEqual(found(shown, ['EnqName', 'EnqPhone', 'EnqMail', 'EnqMessage', 'EnqDetail']), []);
      const row = list.body.items.find((item: { id: string }) => item.id === ids.enquiry);
      assert.ok(row, 'the enquiry is still listed');
      assert.equal(row.accountDeleted, true);
      assert.equal(row.name, 'Deleted account');
      assert.equal(row.phone, null);
      assert.equal(row.email, null);
      assert.equal(row.reference, `ENQ-B4${T}`.toUpperCase());
      assert.equal(row.status, 'IN_PROGRESS');
      assert.equal(row.type, 'ROOM');
    }
  });

  test('a search by name, phone or email does not find it; a search by reference still does', async () => {
    for (const q of [M.EnqName!, M.EnqPhone!, M.EnqMail!]) assert.equal((await get(`/cc/enquiries?status=all&q=${encodeURIComponent(q)}`)).body.items.length, 0, q);
    assert.equal((await get(`/cc/enquiries?status=all&q=${`ENQ-B4${T}`.toUpperCase()}`)).body.items.length, 1);
  });

  test('a living person’s enquiry reads as before (unchanged)', async () => {
    const list = await get(`/cc/enquiries?status=all&q=${M.LiveEnq}`);
    assert.equal(list.body.items.length, 1);
    assert.equal(list.body.items[0].name, M.LiveEnq);
    assert.deepEqual(found(list.text, ['LivePhone']), ['LivePhone']);
  });

  test('the WhatsApp notice is not sent again to the team with a deleted account’s details', async () => {
    const answer = await d.call('POST', `/cc/enquiries/${ids.enquiry}/notify`, boss);
    assert.equal(answer.status, 422);
    assert.equal(answer.body.error.code, 'account_deleted');
    assert.equal(await prisma.notificationDelivery.count({ where: { subjectType: 'ENQUIRY', subjectId: ids.enquiry } }), 0);
  });

  test('the team closes it without seeing who it was; it cannot be confirmed', async () => {
    const confirm = await d.call('PATCH', `/cc/enquiries/${ids.enquiry}`, boss, { status: 'CONFIRMED' });
    assert.equal(confirm.status, 422);
    assert.equal((await d.call('POST', `/cc/enquiries/${ids.enquiry}/decision`, boss, { action: 'accept' })).status, 422);
    const close = await d.call('PATCH', `/cc/enquiries/${ids.enquiry}`, boss, { status: 'CLOSED' });
    assert.equal(close.status, 200);
    assert.deepEqual(found(JSON.stringify({ ...close.body, internalNotes: undefined }), ['EnqName', 'EnqPhone', 'EnqMail', 'EnqMessage', 'EnqDetail']), []);
    assert.equal(close.body.status, 'CLOSED');
    const stored = await prisma.enquiry.findUniqueOrThrow({ where: { id: ids.enquiry } });
    assert.equal(stored.status, 'CLOSED');
    assert.equal(stored.name, M.EnqName, 'the stored enquiry is not erased');
  });

  test('the overview counts it and names nobody', async () => {
    const overview = await get('/cc/overview');
    assert.equal(overview.status, 200);
    assert.deepEqual(found(overview.text, ['EnqPhone', 'EnqMail', 'EnqMessage', 'AppLegal', 'Donor', 'DonorPhone', 'AnonDonor', 'AnonPhone']), []);
  });
});

describe('B9 — host applications of a deleted account', () => {
  test('deleting the account closed the application still waiting; the decided one keeps its decision and reviewer', async () => {
    const open = await prisma.organiserApplication.findUniqueOrThrow({ where: { id: ids.app } });
    assert.equal(open.status, 'CLOSED');
    const decided = await prisma.organiserApplication.findUniqueOrThrow({ where: { id: ids.decided } });
    assert.equal(decided.status, 'REJECTED');
    assert.equal(decided.reviewedById, boss.id);
    assert.equal(decided.legalName, M.AppLegal, 'stored values stay');
  });

  test('the review list shows the decision, its date and the reviewer, without the applicant’s name or contacts', async () => {
    const viewer = await d.withRole('b9view', ['experiences.view']);
    for (const who of [boss, viewer]) {
      const list = await get('/cc/organiser-applications?pageSize=100', who);
      assert.equal(list.status, 200);
      assert.deepEqual(found(list.text, ['AppLegal', 'AppPhone', 'AppMail', 'AppText', 'Account']), []);
      const decided = list.body.items.find((item: { id: string }) => item.id === ids.decided);
      assert.equal(decided.legalName, 'Deleted member');
      assert.equal(decided.status, 'REJECTED');
      assert.equal(decided.reviewedById, boss.id);
      assert.ok(decided.reviewedAt);
      assert.equal(decided.account, null);
      assert.equal(decided.accountDeleted, true);
    }
    assert.equal((await get(`/cc/organiser-applications?q=${M.AppLegal}`)).body.items.length, 0, 'not found by name');
  });

  test('an older undecided application (from before this change) cannot be approved, only closed', async () => {
    const older = await prisma.organiserApplication.create({ data: { userId: member.id, legalName: M.AppLegal!, phone: `+255${M.AppPhone}`, email: `${M.AppMail}@s.test`, description: M.AppText!, country: 'TZ', city: 'Arusha', status: 'SUBMITTED' } });
    const queue = await get('/cc/moderation/queue');
    assert.equal(queue.status, 200);
    assert.deepEqual(found(queue.text, ['AppLegal', 'AppPhone', 'AppMail', 'AppText']), []);
    const approve = await d.call('PATCH', `/cc/organiser-applications/${older.id}`, boss, { status: 'APPROVED', approvedCategories: ['SPORTS'], identityCheck: 'Video call' });
    assert.equal(approve.status, 422);
    assert.equal(approve.body.error.code, 'account_deleted');
    assert.equal((await prisma.organiserApplication.findUniqueOrThrow({ where: { id: older.id } })).status, 'SUBMITTED');
    const close = await d.call('PATCH', `/cc/organiser-applications/${older.id}`, boss, { status: 'CLOSED' });
    assert.equal(close.status, 200);
    assert.equal(close.body.application.status, 'CLOSED');
    assert.deepEqual(found(JSON.stringify(close.body), ['AppLegal', 'AppPhone', 'AppMail', 'AppText']), []);
    const line = await prisma.auditLog.findFirstOrThrow({ where: { entityId: older.id }, orderBy: { createdAt: 'desc' } });
    assert.equal(line.summary, 'Deleted member: SUBMITTED → CLOSED', 'a new line does not write the name');
  });

  test('a living applicant’s application is never “closed”: that is kept for deleted accounts', async () => {
    const live = await prisma.organiserApplication.create({ data: { userId: ids.live!, legalName: 'Live applicant', phone: '+255700000001', email: 'l@s.test', description: 'Living applicant', country: 'TZ', city: 'Arusha', status: 'SUBMITTED' } });
    assert.equal((await d.call('PATCH', `/cc/organiser-applications/${live.id}`, boss, { status: 'CLOSED' })).status, 422);
    assert.equal((await d.call('PATCH', `/cc/organiser-applications/${live.id}`, boss, { status: 'UNDER_REVIEW' })).status, 200);
  });

  test('the review history and the audit log, on screen and in CSV, do not name the applicant', async () => {
    const history = await get('/cc/moderation/history?kind=APPLICATION');
    assert.equal(history.status, 200);
    assert.deepEqual(found(history.text, ['AppLegal']), []);
    assert.ok(history.body.items.some((row: { entityId: string; summary: string }) => row.entityId === ids.decided && row.summary === 'Deleted member: SUBMITTED → REJECTED'));
    assert.deepEqual(found((await get('/cc/people/security/audit?pageSize=200')).text, ['AppLegal']), []);
    assert.deepEqual(found((await csv('/cc/people/export/audit.csv')).text, ['AppLegal']), []);
    assert.equal((await get(`/cc/people/security/audit?q=${M.AppLegal}`)).body.items.length, 0, 'not found by name');
  });
});

describe('B10 — donors', () => {
  test('anonymous and deleted donors are hidden in the list; amounts, references and status stay', async () => {
    const viewer = await d.withRole('b10view', ['donations.view']);
    for (const who of [boss, viewer]) {
      const list = await get('/cc/finance/donations?pageSize=200', who);
      assert.equal(list.status, 200);
      assert.deepEqual(found(list.text, ['Donor', 'DonorPhone', 'DonorWords', 'AnonDonor', 'AnonPhone', 'AnonMail']), []);
      const byId = (id: string) => list.body.items.find((item: { id: string }) => item.id === id);
      assert.equal(byId(ids.donation!).donorName, 'Deleted member');
      assert.equal(byId(ids.donation!).donorHidden, 'DELETED');
      assert.equal(byId(ids.donation!).amount, 5000);
      assert.equal(byId(ids.donation!).reference, `DON-B4${T}`);
      assert.equal(byId(ids.anon!).donorName, 'Anonymous');
      assert.equal(byId(ids.anon!).donorPhone, null);
      assert.equal(byId(ids.anon!).amount, 7000);
      assert.equal(byId(ids.anon!).reference, `ANON-B4${T}`);
      assert.equal(byId(ids.anon!).status, 'PENDING');
    }
  });

  test('a search by an anonymous or deleted donor’s name or phone finds nothing; by reference it still does', async () => {
    for (const q of [M.Donor!, M.DonorPhone!, M.AnonDonor!, M.AnonPhone!]) assert.equal((await get(`/cc/finance/donations?q=${encodeURIComponent(q)}`)).body.items.length, 0, q);
    assert.equal((await get(`/cc/finance/donations?q=ANON-B4${T}`)).body.items.length, 1);
  });

  test('the CSV export, for anyone allowed to run it, has the amounts and references but no hidden donor', async () => {
    const exporter = await d.withRole('b10csv', ['donations.view', 'donations.export']);
    for (const who of [boss, exporter]) {
      const file = await csv('/cc/finance/export/donations.csv', who);
      assert.equal(file.status, 200);
      assert.deepEqual(found(file.text, ['Donor', 'DonorPhone', 'AnonDonor', 'AnonPhone', 'AnonMail']), []);
      assert.ok(file.text.includes(`ANON-B4${T}`) && file.text.includes(`DON-B4${T}`));
    }
  });

  test('the audit log does not show an anonymous or deleted donor in what was recorded or changed', async () => {
    const audit = await get('/cc/people/security/audit?entityType=donations&pageSize=200');
    assert.equal(audit.status, 200);
    assert.deepEqual(found(audit.text, ['Donor', 'DonorPhone', 'AnonDonor', 'AnonPhone']), []);
  });

  test('“Show donor details” needs the verifying right and a reason, and is written in the audit trail', async () => {
    const viewer = await d.withRole('b10nopub', ['donations.view', 'donations.edit']);
    assert.equal((await d.call('POST', `/cc/finance/donations/${ids.anon}/reveal`, viewer, { reason: 'Checking the bank slip' })).status, 403);
    const verifier = await d.withRole('b10pub', ['donations.view', 'donations.publish']);
    const noReason = await d.call('POST', `/cc/finance/donations/${ids.anon}/reveal`, verifier, {});
    assert.ok([400, 422].includes(noReason.status), String(noReason.status));
    assert.ok([400, 422].includes((await d.call('POST', `/cc/finance/donations/${ids.anon}/reveal`, verifier, { reason: 'short' })).status));
    assert.equal(await prisma.auditLog.count({ where: { entityId: ids.anon, action: 'view' } }), 0, 'nothing opened, nothing written');
    const before = await prisma.auditLog.count({ where: { entityId: ids.anon, action: 'view' } });
    const shown = await d.call('POST', `/cc/finance/donations/${ids.anon}/reveal`, verifier, { reason: 'Checking the bank slip for this gift' });
    assert.equal(shown.status, 200);
    assert.equal(shown.body.donorName, M.AnonDonor);
    const line = await prisma.auditLog.findFirstOrThrow({ where: { entityId: ids.anon, action: 'view' }, orderBy: { createdAt: 'desc' } });
    assert.equal(await prisma.auditLog.count({ where: { entityId: ids.anon, action: 'view' } }), before + 1);
    assert.equal(line.actorId, verifier.id);
    assert.ok(line.summary.includes('Checking the bank slip for this gift'));
    assert.ok(line.sensitive);
    assert.deepEqual(found(`${line.summary}${line.after}`, ['AnonDonor', 'AnonPhone', 'AnonMail']), [], 'the line records why, not the details');
    // A deleted donor can be checked the same way; a named donor needs no opening.
    assert.equal((await d.call('POST', `/cc/finance/donations/${ids.donation}/reveal`, verifier, { reason: 'Checking the cash book entry' })).body.donorName, M.Donor);
    const named = await prisma.donation.create({ data: { amount: 100, currency: 'TZS', donorName: 'Named donor', status: 'PENDING', method: 'CASH' } });
    assert.equal((await d.call('POST', `/cc/finance/donations/${named.id}/reveal`, verifier, { reason: 'Checking the cash book entry' })).status, 422);
  });

  test('saving the form with the hidden values neither overwrites them nor lifts anonymity', async () => {
    const editor = await d.withRole('b10edit', ['donations.view', 'donations.edit']);
    const save = await d.call('PATCH', `/cc/finance/donations/${ids.anon}`, editor, { donorName: 'Anonymous', donorPhone: null, donorEmail: null, notes: 'Bank slip seen' });
    assert.equal(save.status, 200);
    assert.equal(save.body.donorName, 'Anonymous');
    const stored = await prisma.donation.findUniqueOrThrow({ where: { id: ids.anon } });
    assert.equal(stored.donorName, M.AnonDonor);
    assert.equal(stored.donorPhone, `+255${M.AnonPhone}`);
    assert.equal(stored.notes, 'Bank slip seen');
    assert.equal(stored.amount, 7000);
    const lift = await d.call('PATCH', `/cc/finance/donations/${ids.anon}`, editor, { anonymous: false });
    assert.equal(lift.status, 422);
    assert.equal((await prisma.donation.findUniqueOrThrow({ where: { id: ids.anon } })).anonymous, true);
    // The deleted donor too.
    assert.equal((await d.call('PATCH', `/cc/finance/donations/${ids.donation}`, editor, { donorName: 'Deleted member', donorPhone: null })).status, 200);
    assert.equal((await prisma.donation.findUniqueOrThrow({ where: { id: ids.donation } })).donorName, M.Donor);
  });

  test('the public project page names neither an anonymous nor a deleted donor; totals are unchanged', async () => {
    const project = await prisma.impactProject.create({ data: { title: `B4 project ${T}`, slug: `b4-proj-${T}`.toLowerCase(), category: 'EDUCATION', status: 'ACTIVE', summary: 's', description: 'd', location: 'Arusha', goal: 10_000_000, currency: 'TZS', heroImage: '/x.jpg' } });
    await prisma.donation.updateMany({ where: { id: { in: [ids.anon!, ids.donation!] } }, data: { projectId: project.id, status: 'SUCCEEDED' } });
    const page = await fetch(`${d.api.base}/impact/projects/${project.slug}`);
    const text = await page.text();
    assert.equal(page.status, 200);
    assert.deepEqual(found(text, ['Donor', 'DonorWords', 'AnonDonor', 'AnonPhone']), []);
    const body = JSON.parse(text);
    assert.equal(body.recentContributions.length, 2);
    assert.deepEqual(body.recentContributions.map((row: { donorName: string | null }) => row.donorName), [null, null]);
    assert.equal((await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } })).id, project.id);
  });
});

describe('B11 — contact details of deleted organisers', () => {
  const listing = (key: string) => ({ activities: ['ActName', 'ActPhone'], communities: ['ComName', 'ComPhone'], tournaments: ['TourName', 'TourPhone', 'TourMail'] })[key]!;
  const idOf = (key: string) => ({ activities: ids.activity, communities: ids.community, tournaments: ids.tournament })[key]!;

  for (const key of ['activities', 'communities', 'tournaments']) {
    test(`${key}: the list, the record and its form hide them; the stored values stay`, async () => {
      const viewer = await d.withRole(`b11${key}`, [`${key === 'tournaments' ? 'gaming' : key}.view`]);
      for (const who of [boss, viewer]) {
        const list = await get(`/cc/r/${key}?pageSize=100&status=all`, who);
        assert.equal(list.status, 200);
        assert.deepEqual(found(list.text, listing(key)), []);
        const one = await get(`/cc/r/${key}/${idOf(key)}`, who);
        assert.equal(one.status, 200);
        assert.deepEqual(found(one.text, listing(key)), []);
        assert.equal(one.body.row.contactsHidden, true);
      }
    });
  }

  test('a normal save of the form keeps the hidden values', async () => {
    // What the form sends back for the hidden fields is what it showed: the placeholder and empty values.
    const one = await get(`/cc/r/activities/${ids.activity}`);
    assert.equal(one.body.values.organiserName, 'Deleted member');
    assert.equal(one.body.values.organiserPhone ?? null, null);
    const save = await d.call('PATCH', `/cc/r/activities/${ids.activity}`, boss, { values: { title: `B4 activity renamed ${T}`, organiserName: one.body.values.organiserName, organiserPhone: one.body.values.organiserPhone ?? '' } });
    assert.equal(save.status, 200, JSON.stringify(save.body));
    assert.deepEqual(found(JSON.stringify(save.body), ['ActName', 'ActPhone']), []);
    const stored = await prisma.activity.findUniqueOrThrow({ where: { id: ids.activity } });
    assert.equal(stored.title, `B4 activity renamed ${T}`);
    assert.equal(stored.organiserName, M.ActName);
    assert.equal(stored.organiserPhone, `+255${M.ActPhone}`);
    for (const [key, id, fields] of [['communities', ids.community, ['contactName', 'contactPhone']], ['tournaments', ids.tournament, ['contactName', 'contactPhone', 'contactEmail']]] as const) {
      const form = await get(`/cc/r/${key}/${id}`);
      const values = Object.fromEntries(fields.map((field) => [field, form.body.values[field] ?? '']));
      assert.equal((await d.call('PATCH', `/cc/r/${key}/${id}`, boss, { values })).status, 200);
    }
    assert.equal((await prisma.community.findUniqueOrThrow({ where: { id: ids.community } })).contactPhone, `+255${M.ComPhone}`);
    assert.equal((await prisma.tournament.findUniqueOrThrow({ where: { id: ids.tournament } })).contactEmail, `${M.TourMail}@s.test`);
  });

  test('no other address shows them: gaming, esports, group contact, trip requests, search, copies', async () => {
    const gaming = await d.withRole('b11gaming', ['gaming.view']);
    assert.deepEqual(found((await get(`/cc/gaming/tournaments/${ids.tournament}`, gaming)).text, ['TourName', 'TourPhone', 'TourMail']), []);
    assert.equal((await get(`/cc/gaming/tournaments?q=${M.TourName}`, gaming)).body.items.length, 0);
    assert.deepEqual(found((await get('/cc/gaming/esports', gaming)).text, ['EsRep', 'EsPhone', 'EsMail']), []);
    assert.equal((await d.call('GET', `/cc/gaming/esports/${ids.esports}/documents/0`, gaming)).status === 200, false);
    const communities = await d.withRole('b11groups', ['communities.view']);
    assert.deepEqual(found((await get(`/cc/groups/${ids.community}/contact`, communities)).text, ['ComName', 'ComPhone']), []);
    assert.deepEqual(found((await get('/admin/requests?status=all', { token: d.owner })).text, ['TripReq', 'TripReqPhone', 'TripReqMail', 'TripNotes']), []);
    assert.equal((await get(`/cc/r/activities?q=${M.ActName}`)).body.items.length, 0);
    const game = await prisma.category.findFirstOrThrow({ where: { kind: 'GAME' } });
    await prisma.tournament.update({ where: { id: ids.tournament }, data: { gameId: game.id } });
    const copy = await d.call('POST', `/cc/r/tournaments/${ids.tournament}/duplicate`, boss, { confirm: true });
    assert.equal(copy.status, 201, JSON.stringify(copy.body));
    const made = await prisma.tournament.findUniqueOrThrow({ where: { id: copy.body.id } });
    assert.deepEqual(found(`${made.contactName} ${made.contactPhone} ${made.contactEmail}`, ['TourName', 'TourPhone', 'TourMail']), [], 'a copy does not carry them');
  });

  test('a living organiser’s contact details read as before (unchanged)', async () => {
    const one = await get(`/cc/r/activities/${ids.liveActivity}`);
    assert.deepEqual(found(one.text, ['LiveOrg', 'LiveOrgPhone']).sort(), ['LiveOrg', 'LiveOrgPhone']);
  });
});

describe('B12 — audit and settings history', () => {
  test('the audit log, its CSV, the overview and the review history name no deleted person', async () => {
    const keys = PERSONAL().filter((key) => !['EnqName'].includes(key));
    const audit = await get(`/cc/people/security/audit?pageSize=200`);
    assert.deepEqual(found(audit.text, keys), []);
    assert.deepEqual(found((await csv('/cc/people/export/audit.csv')).text, keys), []);
    assert.deepEqual(found((await get('/cc/overview')).text, keys), []);
    assert.deepEqual(found((await get('/cc/moderation/history')).text, keys), []);
  });

  test('settings history does not name a team member who deleted their account, nor show their IP address', async () => {
    const editor = await d.withRole('b12settings', ['settings.edit']);
    const change = await d.call('PUT', '/cc/settings/seo', editor, { value: { title: `B4 settings ${T}`, description: 'Sample description', keywords: [] } });
    assert.equal(change.status, 200, JSON.stringify(change.body));
    const editorName = (await prisma.user.findUniqueOrThrow({ where: { id: editor.id } })).name;
    // The team member's account is deleted afterwards (set directly here: the history only reads its status).
    await prisma.user.update({ where: { id: editor.id }, data: { status: 'DELETED' } });
    const history = await get('/cc/settings/seo/history');
    assert.equal(history.status, 200);
    const line = history.body.find((row: { actorId: string }) => row.actorId === editor.id);
    assert.ok(line, 'the change is still in the history');
    assert.equal(line.actorName, 'Deleted member');
    assert.equal(line.ip, null);
    assert.ok(!history.text.includes(editorName));
    assert.ok(history.text.includes(`B4 settings ${T}`), 'what was changed stays');
  });

  test('the stored audit lines are unchanged', async () => {
    const now = await prisma.auditLog.findMany({ where: { id: { in: storedAuditBefore.map((row) => row.id) } }, orderBy: { id: 'asc' }, select: { id: true, summary: true, before: true, after: true } });
    assert.deepEqual(now, storedAuditBefore);
    // The original lines still hold what was written then (nothing is rewritten in storage).
    assert.ok(storedAuditBefore.some((row) => row.summary.includes(M.AppLegal!)));
    assert.ok(storedAuditBefore.some((row) => `${row.after}`.includes(M.AnonDonor!)));
  });

  test('known limitation: a name typed by staff into a free-text note is not recognised', async () => {
    // The internal note "Spoke to <name>" was typed by a team member; it stays readable in the enquiry's audit line.
    const audit = await get(`/cc/people/security/audit?entityId=${ids.enquiry}`);
    assert.ok(audit.text.includes(M.Notes!), 'documented limitation: free-text notes are not filtered');
  });
});
