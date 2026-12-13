import type { Metadata } from 'next';
import { Suspense } from 'react';
import { NightAuthShell } from '@/components/auth/NightAuthShell';
import { ForgotPasswordForm } from '@/components/auth/ForgotPasswordForm';

export const metadata: Metadata = { title: 'Forgot password' };

export default function ForgotPasswordPage() {
  return (
    <NightAuthShell light lead="We will send a code to your email so you can choose a new password.">
      <Suspense fallback={null}>
        <ForgotPasswordForm />
      </Suspense>
    </NightAuthShell>
  );
}
