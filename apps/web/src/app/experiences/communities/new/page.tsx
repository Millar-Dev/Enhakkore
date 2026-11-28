import type { Metadata } from 'next';
import { PublicShell } from '@/components/layout/PublicShell';
import { NewGroupForm } from '@/components/public/NewStudyGroupForm';

export const metadata: Metadata = { title: 'Create a community or group' };

export default async function NewCommunityPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { kind } = await searchParams;
  return (
    <PublicShell>
      <NewGroupForm kind={kind === 'group' ? 'GROUP' : 'COMMUNITY'} />
    </PublicShell>
  );
}
