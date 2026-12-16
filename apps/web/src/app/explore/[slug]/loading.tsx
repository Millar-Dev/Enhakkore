import { PublicShell } from '@/components/layout/PublicShell';

/** A listing's outline while it opens. */
export default function PlaceLoading() {
  return (
    <PublicShell footer={false} bottomBar="always">
      <div className="bnb mx-auto max-w-[70rem] bg-ds-surface-raised md:px-6 md:pt-6" aria-busy="true" aria-label="Loading">
        <div className="h-[42svh] min-h-[16rem] animate-pulse bg-ds-surface-sunken md:h-[60vh] md:rounded-2xl" />
        <div className="mx-auto max-w-xl px-6 py-6 text-center">
          <div className="mx-auto h-7 w-2/3 animate-pulse rounded bg-ds-surface-sunken" />
          <div className="mx-auto mt-3 h-4 w-1/2 animate-pulse rounded bg-ds-surface-sunken" />
        </div>
      </div>
    </PublicShell>
  );
}
