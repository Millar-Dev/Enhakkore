'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useSession } from '@/lib/session';
import { welcomeSkipped } from '@/lib/welcome';

/** Pages a member can use before choosing interests (account pages, legal, help). */
const OPEN = /^\/(welcome|signin|join|forgot-password|reset-password|legal|faq|contact|admin)(\/|$)/;

/**
 * New members choose their interests before anything else: a signed-in member
 * with none chosen is sent to Get Started (/welcome), then back where they
 * were. Choosing Skip there is remembered on the device. Team accounts are
 * never stopped.
 */
export function OnboardingGate() {
  const { user, status } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (status !== 'authenticated' || !user) return;
    if (user.role === 'ADMIN' || user.role === 'STAFF') return;
    if ((user.interests?.length ?? 0) > 0) return;
    if (OPEN.test(pathname) || welcomeSkipped()) return;
    router.replace(`/welcome?next=${encodeURIComponent(pathname + window.location.search)}`);
  }, [status, user, pathname, router]);
  return null;
}
