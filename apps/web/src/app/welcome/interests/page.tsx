import type { Metadata } from 'next';
import { Suspense } from 'react';
import { InterestsPicker } from '@/components/auth/InterestsPicker';

export const metadata: Metadata = { title: 'Choose your interests', robots: { index: false, follow: false } };

export default function InterestsPage() {
  return (
    <Suspense fallback={null}>
      <InterestsPicker />
    </Suspense>
  );
}
