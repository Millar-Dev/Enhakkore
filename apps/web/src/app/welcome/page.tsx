import type { Metadata } from 'next';
import { Suspense } from 'react';
import { GetStarted } from '@/components/auth/GetStarted';

export const metadata: Metadata = { title: 'Get started', robots: { index: false, follow: false } };

/** First screen after sign-up: what happens on Enhakkore, then Next (interests) or Skip. */
export default function WelcomePage() {
  return (
    <Suspense fallback={null}>
      <GetStarted />
    </Suspense>
  );
}
