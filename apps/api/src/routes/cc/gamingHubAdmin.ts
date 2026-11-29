import { Router } from 'express';
import { z } from 'zod';
import { slugify } from '@enhakkore/shared';
import { ApiError, route } from '../../lib/http';
import { parseObjects, writeJsonSetting } from '../../lib/json';
import { prisma } from '../../lib/prisma';
import { textContains } from '../../lib/search';
import { assertPermission } from '../../middleware/auth';
import { audit } from '../../services/audit';
import { ELDER_PERMISSIONS, activate, parseList } from '../../services/guilds';
import { notify, notifyMany } from '../../services/notifications';
import { baseUrlOf, fileStorage } from '../../services/storage';
import { RANKING_DEFAULTS, rankingRules } from '../gamingHub';

/**
 * Admin → Gaming (R12): the game directory and its settings, guild
 * applications, verified guilds, matches and disputes, ranking rules.
 * Viewing needs gaming.view; changing anything needs gaming.edit. Opening
 * evidence and every decision is written to the audit log.
 */
export const gamingHubAdmin = Router();

const modeSchema = z.object({ key: z.string().trim().min(1).max(20).regex(/^[A-Z0-9_]+$/, 'Use capital letters, digits and _.'), label: z.string().trim().min(1).max(40) });
const gameSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  group: z.string().trim().max(40).optional().or(z.literal('')),
  description: z.string().trim().max(600).optional().or(z.literal('')),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  enabled: z.boolean().optional(),
  featured: z.boolean().optional(),
  coverImage: z.string().url().max(500).optional().or(z.literal('')),
  supportsGuilds: z.boolean().optional(),
  modes: z.array(modeSchema).max(12).optional(),
  playerIdLabel: z.string().trim().min(2).max(40).optional(),
  playerIdRequired: z.boolean().optional(),
  guildIdLabel: z.string().trim().min(2).max(40).optional(),
  statFields: z.array(z.object({ key: z.string().trim().min(1).max(20).regex(/^[a-zA-Z0-9_]+$/), label: z.string().trim().min(1).max(30) })).max(8).optional(),
});

gamingHubAdmin.get(
  '/gaming/games',
  route(async (req, res) => {
    assertPermission(req, 'gaming.view');
    const rows = await prisma.category.findMany({ where: { kind: 'GAME' }, include: { gameConfig: true, _count: { select: { gamingProfiles: true, guilds: { where: { verification: 'VERIFIED' } }, tournaments: true } } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    res.json({
      items: rows.map((g) => ({
        id: g.id, name: g.name, slug: g.slug, group: g.group, description: g.description, sortOrder: g.sortOrder, status: g.status,
        enabled: g.status === 'PUBLISHED' && (g.gameConfig?.enabled ?? true), featured: g.gameConfig?.featured ?? false, coverImage: g.gameConfig?.coverImage ?? null,
        supportsGuilds: g.gameConfig?.supportsGuilds ?? false, modes: parseObjects(g.gameConfig?.modes), playerIdLabel: g.gameConfig?.playerIdLabel ?? 'Player ID', playerIdRequired: g.gameConfig?.playerIdRequired ?? true,
        guildIdLabel: g.gameConfig?.guildIdLabel ?? 'Guild ID', statFields: parseObjects(g.gameConfig?.statFields), counts: { cards: g._count.gamingProfiles, guilds: g._count.guilds, tournaments: g._count.tournaments },
      })),
    });
  }),
);

async function saveGame(categoryId: string, input: z.infer<typeof gameSchema>) {
  const { name, group, description, sortOrder, enabled, modes, statFields, coverImage, ...config } = input;
  await prisma.category.update({ where: { id: categoryId }, data: { ...(name ? { name } : {}), ...(group !== undefined ? { group: group || null } : {}), ...(description !== undefined ? { description: description || null } : {}), ...(sortOrder !== undefined ? { sortOrder } : {}), ...(enabled !== undefined ? { status: 'PUBLISHED' } : {}) } });
  const data = { ...config, ...(enabled !== undefined ? { enabled } : {}), ...(coverImage !== undefined ? { coverImage: coverImage || null } : {}), ...(modes ? { modes: JSON.stringify(modes) } : {}), ...(statFields ? { statFields: JSON.stringify(statFields) } : {}) };
  await prisma.gameConfig.upsert({ where: { categoryId }, create: { categoryId, ...data }, update: data });
}

gamingHubAdmin.post(
  '/gaming/games',
  route(async (req, res) => {
    assertPermission(req, 'gaming.edit');
    const input = gameSchema.extend({ name: z.string().trim().min(2).max(60) }).parse(req.body);
    const slug = slugify(input.name);
    if (!slug) throw ApiError.badRequest('Give the game a name.');
    if (await prisma.category.findUnique({ where: { kind_slug: { kind: 'GAME', slug } } })) throw ApiError.conflict('That game is already in the directory.');
    const category = await prisma.category.create({ data: { kind: 'GAME', name: input.name, slug, section: 'GAMING', icon: '🎮', group: input.group || null, sortOrder: input.sortOrder ?? 100 } });
    await saveGame(category.id, input);
    await audit(req, { action: 'create', entityType: 'games', entityId: category.id, summary: `Added the game ${input.name}` });
    res.status(201).json({ id: category.id, slug });
  }),
);

gamingHubAdmin.patch(
  '/gaming/games/:id',
  route(async (req, res) => {
    assertPermission(req, 'gaming.edit');
    const input = gameSchema.parse(req.body);
    const game = await prisma.category.findFirst({ where: { id: req.params.id, kind: 'GAME' } });
    if (!game) throw ApiError.notFound();
    await saveGame(game.id, input);
    await audit(req, { action: 'update', entityType: 'games', entityId: game.id, summary: `Changed the settings of ${game.name}` });
    res.json({ ok: true });
  }),
);

/* ---------------------------- Guild applications ---------------------------- */

gamingHubAdmin.get(
  '/gaming/guild-applications',
  route(async (req, res) => {
    assertPermission(req, 'gaming.view');
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const rows = await prisma.guildApplication.findMany({ where: status ? { status } : {}, include: { game: { select: { name: true, slug: true } } }, orderBy: { createdAt: 'desc' }, take: 200 });
    const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.applicantId))] } }, select: { id: true, name: true, username: true, email: true } })).map((u) => [u.id, u]));
    const countries = new Map((await prisma.country.findMany({ where: { id: { in: rows.map((r) => r.countryId).filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
    const items = await Promise.all(
      rows.map(async (r) => {
        // Duplicate checks: the same in-game guild already listed, or applied for before.
        const key = r.activeKey ?? `${r.gameId}:${r.gameGuildId.replace(/[\s\-_.]/g, '').toUpperCase()}`;
        const [listed, others] = await Promise.all([
          prisma.gamingGroup.findUnique({ where: { guildKey: key }, select: { name: true, slug: true } }),
          prisma.guildApplication.findMany({ where: { id: { not: r.id }, gameId: r.gameId, OR: [{ gameGuildId: textContains(r.gameGuildId) }, { guildName: textContains(r.guildName) }] }, select: { id: true, guildName: true, gameGuildId: true, status: true, applicantId: true } }),
        ]);
        const u = users.get(r.applicantId);
        return {
          id: r.id, game: r.game, guildName: r.guildName, gameGuildId: r.gameGuildId, applicantRole: r.applicantRole, applicantPlayerId: r.applicantPlayerId, applicantUsername: r.applicantUsername, inviteUsernames: parseList(r.inviteUsernames),
          applicant: u ? { id: u.id, name: u.name, username: u.username, email: u.email } : null,
          country: r.countryId ? countries.get(r.countryId) ?? null : null, city: r.city, modes: parseList(r.modes), foundedOn: r.foundedOn, logoUrl: r.logoUrl, note: r.note,
          evidence: parseObjects<{ name: string; kind: string; format: string }>(r.evidence).map((e, index) => ({ index, name: e.name, kind: e.kind, format: e.format })),
          status: r.status, reviewNote: r.reviewNote, reviewedAt: r.reviewedAt, createdAt: r.createdAt,
          duplicates: { listed, otherApplications: others },
        };
      }),
    );
    res.json({ items });
  }),
);

gamingHubAdmin.get(
  '/gaming/guild-applications/:id/evidence/:index',
  route(async (req, res) => {
    assertPermission(req, 'gaming.view');
    const row = await prisma.guildApplication.findUnique({ where: { id: req.params.id } });
    if (!row) throw ApiError.notFound();
    const item = parseObjects<{ assetId: string; format: string; name: string }>(row.evidence)[Number(req.params.index)];
    if (!item) throw ApiError.notFound();
    await audit(req, { action: 'view', entityType: 'guild_applications', entityId: row.id, summary: `Opened evidence “${item.name}” for ${row.guildName}`, sensitive: true });
    res.json({ url: await fileStorage().privateUrl(item.assetId, item.format || 'jpg', baseUrlOf(req)) });
  }),
);

gamingHubAdmin.post(
  '/gaming/guild-applications/:id/decision',
  route(async (req, res) => {
    assertPermission(req, 'gaming.edit');
    const input = z.object({ decision: z.enum(['APPROVE', 'REJECT', 'MORE_INFO']), note: z.string().trim().max(1000).optional() }).parse(req.body);
    if (input.decision !== 'APPROVE' && !input.note) throw ApiError.badRequest('Tell the applicant why.');
    const app = await prisma.guildApplication.findUnique({ where: { id: req.params.id }, include: { game: { include: { gameConfig: true } } } });
    if (!app) throw ApiError.notFound();
    if (!['PENDING', 'MORE_INFO'].includes(app.status)) throw ApiError.conflict('This application has already been decided.');
    const link = '/account/gaming?tab=guilds';
    if (input.decision === 'REJECT') {
      await prisma.guildApplication.update({ where: { id: app.id }, data: { status: 'REJECTED', activeKey: null, reviewNote: input.note, reviewedById: req.auth!.id, reviewedAt: new Date() } });
      await notify({ userId: app.applicantId, type: 'GUILD_UPDATE', title: `Guild application not approved · ${app.guildName}`, body: input.note!.slice(0, 300), link });
    } else if (input.decision === 'MORE_INFO') {
      await prisma.guildApplication.update({ where: { id: app.id }, data: { status: 'MORE_INFO', reviewNote: input.note, reviewedById: req.auth!.id, reviewedAt: new Date() } });
      await notify({ userId: app.applicantId, type: 'GUILD_UPDATE', title: `More evidence needed · ${app.guildName}`, body: input.note!.slice(0, 300), link });
    } else {
      const key = app.activeKey ?? `${app.gameId}:${app.gameGuildId.replace(/[\s\-_.]/g, '').toUpperCase()}`;
      let slug = slugify(app.guildName) || 'guild';
      if (await prisma.gamingGroup.findUnique({ where: { slug } })) slug = `${slug}-${slugify(app.game.name)}`.slice(0, 60);
      if (await prisma.gamingGroup.findUnique({ where: { slug } })) slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
      let group;
      try {
        group = await prisma.gamingGroup.create({
          data: {
            slug, kind: 'GUILD', name: app.guildName, game: app.game.name, gameId: app.gameId, gameGuildId: app.gameGuildId, guildKey: key, verification: 'VERIFIED', verifiedAt: new Date(),
            ownerId: app.applicantId, logoUrl: app.logoUrl, countryId: app.countryId, city: app.city, modes: app.modes, foundedOn: app.foundedOn, joinMode: 'APPROVAL',
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002') throw ApiError.conflict('This in-game guild is already listed on Enhakkore.');
        throw error;
      }
      // The applicant runs the guild: as its Leader, or as an Elder with every permission until the Leader joins.
      await prisma.gamingGroupMember.create({ data: { groupId: group.id, userId: app.applicantId, status: 'PENDING', role: app.applicantRole === 'LEADER' ? 'OWNER' : 'CAPTAIN', permissions: app.applicantRole === 'LEADER' ? '[]' : JSON.stringify(ELDER_PERMISSIONS) } });
      try {
        await activate(group, app.applicantId, { byId: req.auth!.id, allowTransfer: true, event: 'APPROVED' });
      } catch (error) {
        await prisma.gamingGroup.delete({ where: { id: group.id } });
        throw error;
      }
      await prisma.guildApplication.update({ where: { id: app.id }, data: { status: 'APPROVED', groupId: group.id, reviewNote: input.note ?? null, reviewedById: req.auth!.id, reviewedAt: new Date() } });
      // The members the applicant listed get an invitation now (they accept in one tap).
      const listed = parseList(app.inviteUsernames).slice(0, 100);
      const invitees = listed.length ? await prisma.user.findMany({ where: { username: { in: listed }, status: 'ACTIVE', id: { not: app.applicantId } }, select: { id: true } }) : [];
      for (const u of invitees) {
        await prisma.gamingGroupMember.upsert({ where: { groupId_userId: { groupId: group.id, userId: u.id } }, create: { groupId: group.id, userId: u.id, status: 'INVITED' }, update: {} });
        await prisma.gamingMembershipEvent.create({ data: { groupId: group.id, userId: u.id, action: 'INVITED', byId: app.applicantId } });
      }
      await notifyMany(invitees.map((u) => u.id), { type: 'INVITATION', title: `Invitation: ${app.guildName}`, body: `You were invited to join the verified ${app.game.name} guild ${app.guildName}. Tap to accept.`, link: `/experiences/gaming/groups/${group.slug}` });
      const missing = listed.length - invitees.length;
      await notify({ userId: app.applicantId, type: 'GUILD_UPDATE', title: `${app.guildName} is verified`, body: `Your guild is listed in the Guild Directory.${invitees.length ? ` ${invitees.length} member${invitees.length > 1 ? 's were' : ' was'} invited.` : ''}${missing > 0 ? ` ${missing} username${missing > 1 ? 's were' : ' was'} not found — share the invite link with them.` : ''} Recruit more from the guild page.`, link: `/experiences/gaming/groups/${group.slug}` });
    }
    await audit(req, { action: 'update', entityType: 'guild_applications', entityId: app.id, summary: `${input.decision} guild application ${app.guildName} (${app.game.name}, ${app.gameGuildId})` });
    res.json({ ok: true });
  }),
);

/* ------------------------------ Verified guilds ------------------------------ */

gamingHubAdmin.get(
  '/gaming/guilds',
  route(async (req, res) => {
    assertPermission(req, 'gaming.view');
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const rows = await prisma.gamingGroup.findMany({
      where: { kind: 'GUILD', verification: { not: 'NONE' }, ...(q ? { OR: [{ name: textContains(q) }, { gameGuildId: textContains(q) }] } : {}) },
      include: { gameRef: { select: { name: true } }, members: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((g) => g.members.map((m) => m.userId)))] } }, select: { id: true, name: true, username: true } })).map((u) => [u.id, u]));
    res.json({
      items: rows.map((g) => ({
        id: g.id, slug: g.slug, name: g.name, game: g.gameRef?.name ?? g.game, gameGuildId: g.gameGuildId, status: g.status, verification: g.verification, createdAt: g.createdAt,
        members: g.members.map((m) => ({ userId: m.userId, name: users.get(m.userId)?.username ? `@${users.get(m.userId)!.username}` : users.get(m.userId)?.name ?? 'Member', role: m.role, status: m.status, leftAt: m.leftAt })),
      })),
    });
  }),
);

gamingHubAdmin.post(
  '/gaming/guilds/:id/action',
  route(async (req, res) => {
    assertPermission(req, 'gaming.edit');
    const input = z.object({ action: z.enum(['suspend', 'restore', 'set-leader']), userId: z.string().optional(), note: z.string().trim().max(500).optional() }).parse(req.body);
    const group = await prisma.gamingGroup.findUnique({ where: { id: req.params.id } });
    if (!group || group.kind !== 'GUILD') throw ApiError.notFound();
    if (input.action === 'set-leader') {
      if (!input.userId) throw ApiError.badRequest('Choose the member who leads the guild.');
      const target = await prisma.gamingGroupMember.findUnique({ where: { groupId_userId: { groupId: group.id, userId: input.userId } } });
      if (!target || target.status !== 'ACTIVE') throw ApiError.badRequest('The new Leader must be an active member.');
      await prisma.$transaction([
        prisma.gamingGroupMember.updateMany({ where: { groupId: group.id, role: 'OWNER' }, data: { role: 'CAPTAIN', permissions: JSON.stringify(ELDER_PERMISSIONS) } }),
        prisma.gamingGroupMember.update({ where: { id: target.id }, data: { role: 'OWNER', permissions: '[]' } }),
        prisma.gamingGroup.update({ where: { id: group.id }, data: { ownerId: target.userId } }),
        prisma.gamingMembershipEvent.create({ data: { groupId: group.id, userId: target.userId, action: 'LEADER_TRANSFERRED', byId: req.auth!.id, note: input.note ?? 'Set by the gaming team' } }),
      ]);
      await notify({ userId: target.userId, type: 'GUILD_UPDATE', title: `You lead ${group.name}`, body: 'The Enhakkore gaming team recorded you as the Guild Leader.', link: `/experiences/gaming/groups/${group.slug}` });
    } else {
      await prisma.gamingGroup.update({ where: { id: group.id }, data: { status: input.action === 'suspend' ? 'SUSPENDED' : 'ACTIVE' } });
      const leaders = await prisma.gamingGroupMember.findMany({ where: { groupId: group.id, status: 'ACTIVE', role: { in: ['OWNER', 'CAPTAIN'] } }, select: { userId: true } });
      await notifyMany(leaders.map((l) => l.userId), { type: 'GUILD_UPDATE', title: input.action === 'suspend' ? `${group.name} is suspended` : `${group.name} is restored`, body: input.note ?? (input.action === 'suspend' ? 'The gaming team suspended the guild. Contact us for details.' : 'The guild is visible again.'), link: '/account/gaming?tab=guilds' });
    }
    await audit(req, { action: 'update', entityType: 'gaming_groups', entityId: group.id, summary: `${input.action} on guild ${group.name}${input.note ? `: ${input.note}` : ''}` });
    res.json({ ok: true });
  }),
);

/* ---------------------------- Matches and disputes ---------------------------- */

gamingHubAdmin.get(
  '/gaming/matches',
  route(async (req, res) => {
    assertPermission(req, 'gaming.view');
    const result = typeof req.query.result === 'string' && req.query.result ? req.query.result : undefined;
    const rows = await prisma.gameMatch.findMany({ where: result ? { resultStatus: result } : {}, include: { game: { select: { name: true } } }, orderBy: { updatedAt: 'desc' }, take: 200 });
    const guilds = new Map((await prisma.gamingGroup.findMany({ where: { id: { in: rows.flatMap((m) => [m.homeGuildId, m.awayGuildId]).filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((g) => [g.id, g.name]));
    const users = new Map((await prisma.user.findMany({ where: { id: { in: rows.flatMap((m) => [m.homeUserId, m.awayUserId]).filter((x): x is string => !!x) } }, select: { id: true, name: true, username: true } })).map((u) => [u.id, u.username ? `@${u.username}` : u.name]));
    res.json({
      items: rows.map((m) => ({
        id: m.id, kind: m.kind, game: m.game.name, mode: m.mode, status: m.status, scheduledAt: m.scheduledAt, resultStatus: m.resultStatus,
        home: m.kind === 'GUILD' ? guilds.get(m.homeGuildId!) : users.get(m.homeUserId!), away: m.kind === 'GUILD' ? guilds.get(m.awayGuildId!) : users.get(m.awayUserId!),
        homeScore: m.homeScore, awayScore: m.awayScore, reportedSide: m.reportedSide, disputeNote: m.disputeNote, evidence: parseObjects<{ name: string; side?: string }>(m.evidence).map((e, index) => ({ index, name: e.name, side: e.side ?? null })), updatedAt: m.updatedAt,
      })),
    });
  }),
);

gamingHubAdmin.get(
  '/gaming/matches/:id/evidence/:index',
  route(async (req, res) => {
    assertPermission(req, 'gaming.view');
    const match = await prisma.gameMatch.findUnique({ where: { id: req.params.id } });
    const item = match ? parseObjects<{ assetId: string; format: string; name: string }>(match.evidence)[Number(req.params.index)] : null;
    if (!match || !item) throw ApiError.notFound();
    await audit(req, { action: 'view', entityType: 'game_matches', entityId: match.id, summary: `Opened match evidence “${item.name}”`, sensitive: true });
    res.json({ url: await fileStorage().privateUrl(item.assetId, item.format || 'jpg', baseUrlOf(req)) });
  }),
);

/** The gaming team settles a disputed (or any unsettled) result: verify a score, or void it. */
gamingHubAdmin.post(
  '/gaming/matches/:id/verify',
  route(async (req, res) => {
    assertPermission(req, 'gaming.edit');
    const input = z.object({ decision: z.enum(['VERIFY', 'VOID']), homeScore: z.number().int().min(0).max(999).optional(), awayScore: z.number().int().min(0).max(999).optional(), note: z.string().trim().min(3).max(500) }).parse(req.body);
    const match = await prisma.gameMatch.findUnique({ where: { id: req.params.id } });
    if (!match) throw ApiError.notFound();
    if (['CONFIRMED', 'VERIFIED'].includes(match.resultStatus) && input.decision === 'VERIFY') throw ApiError.conflict('This result already counts.');
    if (input.decision === 'VERIFY' && (input.homeScore === undefined || input.awayScore === undefined)) throw ApiError.badRequest('Enter the verified score.');
    await prisma.gameMatch.update({
      where: { id: match.id },
      data: input.decision === 'VERIFY'
        ? { resultStatus: 'VERIFIED', status: 'COMPLETED', homeScore: input.homeScore, awayScore: input.awayScore, verifiedById: req.auth!.id, resultAt: new Date(), disputeNote: `${match.disputeNote ?? ''}\nTeam decision: ${input.note}`.trim() }
        : { resultStatus: 'VOID', status: 'COMPLETED', verifiedById: req.auth!.id, disputeNote: `${match.disputeNote ?? ''}\nTeam decision: ${input.note}`.trim() },
    });
    const people: string[] = [];
    if (match.kind === 'PLAYER') people.push(match.homeUserId!, match.awayUserId!);
    else people.push(...(await prisma.gamingGroupMember.findMany({ where: { groupId: { in: [match.homeGuildId!, match.awayGuildId!] }, status: 'ACTIVE', role: { in: ['OWNER', 'CAPTAIN'] } }, select: { userId: true } })).map((m) => m.userId));
    await notifyMany(people, { type: 'MATCH_UPDATE', title: input.decision === 'VERIFY' ? 'Result verified by the gaming team' : 'Result voided by the gaming team', body: input.decision === 'VERIFY' ? `${input.homeScore}–${input.awayScore}. ${input.note}` : input.note, link: `/experiences/gaming/matches/${match.id}` });
    await audit(req, { action: 'update', entityType: 'game_matches', entityId: match.id, summary: `${input.decision} match result: ${input.note}` });
    res.json({ ok: true });
  }),
);

/* -------------------------------- Ranking rules -------------------------------- */

gamingHubAdmin.get(
  '/gaming/ranking',
  route(async (req, res) => {
    assertPermission(req, 'gaming.view');
    res.json({ rules: await rankingRules(), defaults: RANKING_DEFAULTS });
  }),
);

gamingHubAdmin.put(
  '/gaming/ranking',
  route(async (req, res) => {
    assertPermission(req, 'gaming.edit');
    const input = z.object({ win: z.number().int().min(0).max(100), draw: z.number().int().min(0).max(100), loss: z.number().int().min(-100).max(100), note: z.string().trim().min(10).max(800) }).parse(req.body);
    await writeJsonSetting('gaming.ranking', input);
    await audit(req, { action: 'update', entityType: 'settings', entityId: 'gaming.ranking', summary: `Ranking points: win ${input.win}, draw ${input.draw}, loss ${input.loss}` });
    res.json({ rules: input });
  }),
);
