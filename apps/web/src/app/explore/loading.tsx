import { PublicShell } from '@/components/layout/PublicShell';

/** Shown the moment a category or subcategory is tapped, while its places load. */
export default function ExploreLoading() {
  return (
    <PublicShell footer={false} bottomBar="always">
      <div className="bnb min-h-[70svh] bg-ds-surface-raised" aria-busy="true" aria-label="Loading places">
        <div className="border-b border-ds-line pb-2 pt-3">
          <div className="mx-auto max-w-[90rem] px-4 sm:px-6 lg:px-10">
            <div className="mx-auto h-14 max-w-xl rounded-full border border-ds-line shadow-[0_3px_12px_rgba(0,0,0,0.06)]" />
            <div className="mt-2 flex gap-2 overflow-hidden py-1.5">
              {[64, 92, 128, 92, 116].map((w, i) => <div key={i} className="h-11 shrink-0 animate-pulse rounded-full bg-ds-surface-sunken" style={{ width: w }} />)}
            </div>
          </div>
        </div>
        <div className="mx-auto max-w-[90rem] px-4 pt-6 sm:px-6 lg:px-10">
          {[0, 1].map((row) => (
            <div key={row} className="mb-9">
              <div className="mb-4 h-6 w-56 animate-pulse rounded bg-ds-surface-sunken" />
              <div className="flex gap-3 overflow-hidden lg:grid lg:grid-cols-5">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="w-[44vw] max-w-[15rem] shrink-0 lg:w-auto lg:max-w-none">
                    <div className="aspect-square animate-pulse rounded-2xl bg-ds-surface-sunken" />
                    <div className="mt-2.5 h-4 w-3/4 animate-pulse rounded bg-ds-surface-sunken" />
                    <div className="mt-1.5 h-4 w-1/2 animate-pulse rounded bg-ds-surface-sunken" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </PublicShell>
  );
}
