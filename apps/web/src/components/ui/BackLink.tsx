'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { cameFromInsideApp } from '@/lib/navTrail';

/**
 * A Back button that returns to the previous page. `fallback` is only used
 * when the page was opened directly (a shared link, a refresh).
 */
export function BackLink({ fallback, className, children, label = 'Back' }: { fallback: string; className?: string; children: ReactNode; label?: string }) {
  const router = useRouter();
  return (
    <Link
      href={fallback}
      aria-label={label}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        if (cameFromInsideApp()) { e.preventDefault(); router.back(); }
      }}
    >
      {children}
    </Link>
  );
}
