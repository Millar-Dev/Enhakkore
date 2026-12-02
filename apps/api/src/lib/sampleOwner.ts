import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { PrismaClient } from '@prisma/client';

/**
 * The sample owner the first seed creates (marked as demo data, with the
 * setup password from the seed file) loses its control-centre access as soon
 * as a real owner exists: it becomes an ordinary suspended member, its
 * sessions end and its password is replaced by an unusable one. Nothing it
 * created is touched. Bootstrap runs this on every start.
 * `only` limits it to the given accounts (used by tests).
 */
export async function retireSampleOwner(prisma: PrismaClient, only?: string[]) {
  const realOwner = await prisma.user.findFirst({ where: { role: 'ADMIN', isDemo: false } });
  if (!realOwner) return [];
  const samples = await prisma.user.findMany({ where: { role: 'ADMIN', isDemo: true, ...(only ? { id: { in: only } } : {}) }, select: { id: true, email: true } });
  for (const sample of samples) {
    const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
    await prisma.$transaction([
      prisma.userAdminRole.deleteMany({ where: { userId: sample.id } }),
      prisma.user.update({ where: { id: sample.id }, data: { role: 'TRAVELER', adminRoleId: null, status: 'SUSPENDED', passwordHash, passwordChangedAt: new Date() } }),
      prisma.session.updateMany({ where: { userId: sample.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    console.log(`› sample owner ${sample.email} retired (a real owner exists)`);
  }
  return samples.map((s) => s.email);
}
