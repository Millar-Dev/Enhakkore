import type { Metadata } from 'next';
import { PublicShell } from '@/components/layout/PublicShell';
import { SessionDetail } from '@/components/gaming/Social';

export const metadata: Metadata = { title: 'Gaming session' };

export default async function SessionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <PublicShell>
      <div className="zone zone-bg min-h-[60vh] pb-10">
        <SessionDetail slug={slug} />
      </div>
    </PublicShell>
  );
}
