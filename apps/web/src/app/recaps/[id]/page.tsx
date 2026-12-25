import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { RecapView } from '@/components/recaps/RecapView';

/**
 * One recap, for shared links. PublicShell is a server component, so this page stays on the server
 * and the recap itself loads in the browser (RecapView). Visibility is decided by the API.
 */
export default async function RecapPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ activity?: string | string[] }> }) {
  const { id } = await params;
  const { activity } = await searchParams;
  return (
    <PublicShell app footer={false}>
      <AppBar back="/?view=recaps" title="Recap" />
      <RecapView id={id} activity={typeof activity === 'string' ? activity : undefined} />
    </PublicShell>
  );
}
