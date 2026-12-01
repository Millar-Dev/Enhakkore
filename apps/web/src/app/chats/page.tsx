import type { Metadata } from 'next';
import { PublicShell } from '@/components/layout/PublicShell';
import { ChatsInbox } from '@/components/chats/ChatsInbox';

export const metadata: Metadata = { title: 'Chats', description: 'All your conversations in one place: personal chats, communities, groups, events, gaming and trips.' };

/** Chats: every conversation a member has, in one inbox (the sixth button in the bottom bar). */
export default function ChatsPage() {
  return (
    <PublicShell footer={false} bottomBar="always">
      <ChatsInbox />
    </PublicShell>
  );
}
