import { ApiError } from '../lib/http';
import { readJsonSetting } from '../lib/json';
import { prisma } from '../lib/prisma';

/**
 * The account that owns Enhakkore's main communities: the one set in
 * `experiences.owner`, else the earliest active Super Admin (never a demo
 * account, never a hard-coded identity).
 */
export async function ownerAccount(fallback?: string) {
  const { userId } = await readJsonSetting<{ userId: string | null }>('experiences.owner', { userId: null });
  if (userId && (await prisma.user.findFirst({ where: { id: userId, status: 'ACTIVE' }, select: { id: true } }))) return userId;
  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN', isDemo: false, status: 'ACTIVE', adminRoleId: null }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  if (admin) return admin.id;
  if (fallback) return fallback;
  throw ApiError.conflict('No Enhakkore admin account to own the community.');
}
