import { prisma } from '../lib/prisma';

/**
 * Puts someone in the group chat of a community, activity or gaming group the
 * moment they join, so the Join button can take them straight to it.
 * Returns the chat's id, or null when the organiser has the chat switched off.
 */
export async function addToSubjectChat(subject: { subjectType: string; subjectId: string }, title: string, userId: string, enabled: boolean, role: 'ORGANIZER' | 'TRAVELER' = 'TRAVELER'): Promise<string | null> {
  if (!enabled) return null;
  const key = { subjectType: subject.subjectType, subjectId: subject.subjectId };
  const conversation =
    (await prisma.conversation.findUnique({ where: { subjectType_subjectId: key } })) ??
    (await prisma.conversation.create({ data: { ...key, title, kind: 'GROUP' } }).catch(async () => prisma.conversation.findUnique({ where: { subjectType_subjectId: key } })));
  if (!conversation) return null;
  await prisma.conversationMember.upsert({ where: { conversationId_userId: { conversationId: conversation.id, userId } }, create: { conversationId: conversation.id, userId, role }, update: {} });
  return conversation.id;
}
