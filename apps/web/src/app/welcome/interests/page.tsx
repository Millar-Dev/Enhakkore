import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthShell } from '@/components/auth/AuthShell';
import { InterestsPicker } from '@/components/auth/InterestsPicker';

export const metadata: Metadata = { title: 'Choose your interests', robots: { index: false, follow: false } };

export default function InterestsPage() {
  return (
    <AuthShell wide>
      <Suspense fallback={null}>
        <InterestsPicker />
      </Suspense>
    </AuthShell>
  );
}
