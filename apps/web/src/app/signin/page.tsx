import type { Metadata } from 'next';
import { Suspense } from 'react';
import { NightAuthShell } from '@/components/auth/NightAuthShell';
import { SignInForm } from '@/components/auth/SignInForm';

export const metadata: Metadata = { title: 'Sign in' };

export default function SignInPage() {
  return (
    <NightAuthShell>
      <Suspense fallback={null}>
        <SignInForm />
      </Suspense>
    </NightAuthShell>
  );
}
