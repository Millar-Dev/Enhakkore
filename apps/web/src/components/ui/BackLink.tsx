'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { cameFromInsideApp, previousPage } from '@/lib/navTrail';

/**
 * A Back button that returns to the previous page. `fallback` is only used
 * when the page was opened directly (a shared link from outside).
 */
export function BackLink({ fallback, className, children, label = 'Back', exact = false }: { fallback: string; className?: string; children: ReactNode; label?: string; /** Always go to `fallback` (a page that opened this one on purpose, e.g. ?back=). */ exact?: boolean }) {
  const router = useRouter();
  return (
    <Link
      href={fallback}
      aria-label={label}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        if (exact) {
          // The fixed destination is where they just were: step back rather than stack a copy.
          const prev = previousPage();
          const same = !!prev && prev.split('?')[0] === fallback.split('?')[0];
          if (same && window.history.length > 1) { e.preventDefault(); router.back(); }
          return;
        }
        if (cameFromInsideApp()) { e.preventDefault(); router.back(); }
      }}
    >
      {children}
    </Link>
  );
}
