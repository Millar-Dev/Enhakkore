'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { noteNavigation } from '@/lib/navTrail';

/** Notes every in-app page change (the first page load does not count). */
export function NavTrail() {
  const pathname = usePathname();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    noteNavigation();
  }, [pathname]);
  return null;
}
