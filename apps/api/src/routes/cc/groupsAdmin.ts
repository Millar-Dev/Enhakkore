import { Router } from 'express';
import { prisma } from '../../lib/prisma';
import { textContains } from '../../lib/search';
import { assertPermission } from '../../middleware/auth';
import { route } from '../../lib/http';

/**
 * The team's view of every community, group and study group: live at once
 * when created, with member numbers, waiting join requests and the latest
 * joins, so nothing created by members is hidden from the dashboard.
 */
export const groupsAdminRouter = Router();

groupsAdminRouter.get(
  '/groups/overview',
  route(async (req, res) => {
    assertPermission(req, 'communities.view');
    const kind = typeof req.query.kind === 'string' && req.query.kind ? req.query.kind : null;
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const rows = await prisma.community.findMany({
      where: { ...(kind ? { kind } : {}), ...(status ? { status } : {}), ...(q ? { name: textContains(q) } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { id: true, slug: true, name: true, kind: true, status: true, accessType: true, official: true, isDemo: true, createdAt: true, moderationReason: true, city: { select: { name: true } } },
    });
    const ids = rows.map((r) => r.id);
    const [counts, recent] = await Promise.all([
      prisma.communityMember.groupBy({ by: ['communityId', 'status'], where: { communityId: { in: ids } }, _count: { _all: true } }),
      prisma.communityMember.findMany({
        where: { status: { in: ['ACTIVE', 'PENDING'] } },
        orderBy: { joinedAt: 'desc' },
        take: 25,
        include: { user: { select: { name: true, username: true } }, community: { select: { name: true, slug: true, kind: true } } },
      }),
    ]);
    const count = (id: string, s: string) => counts.find((c) => c.communityId === id && c.status === s)?._count._all ?? 0;
    res.json({
      items: rows.map((r) => ({ ...r, city: r.city?.name ?? null, members: count(r.id, 'ACTIVE'), pending: count(r.id, 'PENDING') })),
      recentJoins: recent.map((m) => ({ at: m.joinedAt, status: m.status, role: m.role, member: m.user.username ? `@${m.user.username}` : m.user.name, group: m.community.name, slug: m.community.slug, kind: m.community.kind })),
    });
  }),
);
