import { prisma } from '../lib/prisma';

/**
 * People who deleted their account and are still owed money or hold a paid
 * ticket. Their debts stay; the contact details left on a ticket are shown to
 * nobody in passing (POST /cc/refunds-due/:id/contact shows them, with a reason
 * and an audit entry, while money is owed).
 */
export const DELETED_HOLDER = 'Account deleted';

/** Which of these accounts have been deleted. */
export async function deletedAmong(userIds: (string | null)[]): Promise<Set<string>> {
  const ids = [...new Set(userIds.filter((id): id is string => !!id))];
  if (ids.length === 0) return new Set();
  return new Set((await prisma.user.findMany({ where: { id: { in: ids }, status: 'DELETED' }, select: { id: true } })).map((user) => user.id));
}

type Contacts = { userId: string | null; name: string; phone: string; email: string | null };

/** The row without the contact details of a deleted account. */
export function withoutContacts<T extends Contacts>(row: T, deleted: Set<string>) {
  const accountDeleted = !!row.userId && deleted.has(row.userId);
  return { ...row, accountDeleted, ...(accountDeleted ? { name: DELETED_HOLDER, phone: '', email: null } : {}) };
}
