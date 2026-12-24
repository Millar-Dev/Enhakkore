import type { Request } from 'express';
import { hasPermission, rightsOfRoles, twoFactorModulesOf } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';
import { rolesOf } from '../middleware/auth';
import { toOrganizerSummary, toPublicUser } from '../serializers';

/** Records a sign-in attempt for the security centre. Never stores the password tried. */
export async function recordLogin(
  req: Pick<Request, 'ip' | 'headers'>,
  email: string,
  userId: string | null,
  success: boolean,
  reason: string,
): Promise<void> {
  await prisma.loginEvent.create({
    data: {
      email: email.slice(0, 200),
      userId,
      success,
      reason,
      ip: req.ip ?? null,
      userAgent: String(req.headers?.['user-agent'] ?? '').slice(0, 300) || null,
    },
  });
  if (success && userId) {
    await prisma.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
  }
}

/** What the website needs about the signed-in account, permissions included. */
export async function sessionPayload(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: { organizer: true, adminRole: true, extraRoles: { include: { role: true } } },
  });
  const rights = user.role === 'ADMIN' ? { full: ['*'], own: [] } : user.role === 'STAFF' ? rightsOfRoles(rolesOf(user)) : { full: [], own: [] };
  const organiser = await prisma.organiserApplication.findFirst({ where: { userId, status: 'APPROVED' }, orderBy: { updatedAt: 'desc' }, select: { approvedCategories: true } });
  let organiserSections: string[] = [];
  try {
    organiserSections = organiser ? JSON.parse(organiser.approvedCategories) : [];
  } catch {
    organiserSections = [];
  }
  return {
    user: {
      ...toPublicUser(user),
      // For showing menus and buttons: `ownPermissions` marks those that reach only their own listings.
      permissions: [...rights.full, ...rights.own],
      ownPermissions: rights.own,
      organiserSections,
      adminRoleName: user.role === 'ADMIN' ? 'Owner' : [user.adminRole?.name, ...user.extraRoles.map((item) => item.role.name)].filter(Boolean).join(', ') || null,
      // Protected areas waiting until two-step sign-in is on (Repair 4 Part C, S-9); the server enforces it.
      twoFactorHeld: user.totpEnabled ? [] : twoFactorModulesOf([...rights.full, ...rights.own]),
      adminScope: user.role === 'STAFF' && [user.adminRole, ...user.extraRoles.map((item) => item.role)].filter(Boolean).every((role) => role!.scope === 'OWN') && !!user.adminRole ? 'OWN' : 'ALL',
    },
    organizer: user.organizer ? toOrganizerSummary(user.organizer) : null,
  };
}

export { hasPermission };
