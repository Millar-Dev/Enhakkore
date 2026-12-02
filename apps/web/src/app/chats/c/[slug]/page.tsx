import type { Metadata } from 'next';
import { PublicShell } from '@/components/layout/PublicShell';
import { CommunityChatHome } from '@/components/chats/CommunityChatHome';

export const metadata: Metadata = { title: 'Community', description: 'A community’s announcements, chat and groups.' };

/** Chats → Communities → one community: announcements, its chat and its groups. */
export default async function CommunityChatPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <PublicShell app footer={false}>
      <CommunityChatHome slug={slug} />
    </PublicShell>
  );
}
