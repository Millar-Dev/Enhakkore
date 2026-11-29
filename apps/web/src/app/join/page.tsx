import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthShell } from '@/components/auth/AuthShell';
import { JoinForm } from '@/components/auth/JoinForm';

export const metadata: Metadata = { title: 'Create account' };

export default function JoinPage() {
  return (
    <AuthShell>
      <Suspense fallback={null}>
        <JoinForm />
      </Suspense>
    </AuthShell>
  );
}
