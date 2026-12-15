import { PublicShell } from '@/components/layout/PublicShell';
import { CardSkeleton, Skeleton } from '@/components/ds/Feedback';

/** First visit only (pages are cached for 60s): the page's shape while it loads. */
export default function Loading() {
  return (
    <PublicShell>
      <div className="min-h-[70svh] bg-ds-surface text-ds-ink">
      <div aria-busy="true" aria-label="Loading">
        <Skeleton className="h-[min(31rem,74svh)] w-full" rounded="sm" />
        <div className="mx-auto w-full max-w-7xl px-[var(--ds-gutter)] py-8">
          <Skeleton className="h-3 w-24" rounded="sm" />
          <Skeleton className="mt-3 h-8 w-64 max-w-full" rounded="sm" />
          <div className="mt-6 grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((index) => <CardSkeleton key={index} />)}
          </div>
        </div>
      </div>
      </div>
    </PublicShell>
  );
}
