import { prisma } from '../lib/prisma';
import { notify } from './notifications';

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
  const member = await prisma.conversationMember.upsert({ where: { conversationId_userId: { conversationId: conversation.id, userId } }, create: { conversationId: conversation.id, userId, role }, update: {} });
  // Joined again after leaving: back in from now. Someone the organiser removed stays out (history only).
  if (member.leftAt && !member.bannedAt) await prisma.conversationMember.update({ where: { id: member.id }, data: { leftAt: null } });
  return conversation.id;
}

/**
 * Someone just gained a place in an activity or event (approved, registered free, payment confirmed):
 * put them in its group chat and tell them once that it is open. Nothing happens when the organiser has
 * the chat switched off, or when they were removed from the chat earlier.
 */
export async function chatOpenedFor(subjectType: 'ACTIVITY' | 'EVENT', subjectId: string, userId: string | null | undefined) {
  if (!userId) return null;
  const row = subjectType === 'ACTIVITY'
    ? await prisma.activity.findUnique({ where: { id: subjectId }, select: { title: true, chatEnabled: true } })
    : await prisma.event.findUnique({ where: { id: subjectId }, select: { title: true, chatEnabled: true } });
  if (!row?.chatEnabled) return null;
  const existing = await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType, subjectId } }, select: { id: true } });
  const before = existing ? await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: existing.id, userId } } }) : null;
  if (before?.bannedAt) return null;
  const chatId = await addToSubjectChat({ subjectType, subjectId }, row.title, userId, true);
  if (!chatId) return null;
  if (!before || before.leftAt) {
    await notify({ userId, type: 'TRIP_UPDATE', title: row.title, body: 'You are in. The group chat is open to you now.', link: `/account/chats/${chatId}`, dedupeKey: `chat-open:${chatId}:${userId}:${before?.leftAt?.getTime() ?? 0}` });
  }
  return chatId;
}

/**
 * Someone gave up their place (left, withdrew, cancelled): they leave the group chat now.
 * Their history up to this moment stays readable; nothing is deleted.
 */
export async function leaveSubjectChat(subjectType: string, subjectId: string, userId: string | null | undefined) {
  if (!userId) return;
  const conversation = await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType, subjectId } }, select: { id: true } });
  if (!conversation) return;
  await prisma.conversationMember.updateMany({ where: { conversationId: conversation.id, userId, leftAt: null }, data: { leftAt: new Date() } });
  const { removeFromConversation } = await import('../realtime/socket');
  await removeFromConversation(conversation.id, userId);
}
