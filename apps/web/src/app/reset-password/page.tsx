import type { Metadata } from 'next';
import { Suspense } from 'react';
import { NightAuthShell } from '@/components/auth/NightAuthShell';
import { ResetPasswordForm } from './ResetPasswordForm';

export const metadata: Metadata = {
  title: 'Choose a new password',
  // The reset link's secret is in this page's address. `no-referrer` stops the
  // browser sending that address to any third party the page loads from
  // (fonts, images), and search engines are told not to index it.
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default function ResetPasswordPage() {
  return (
    <NightAuthShell light lead="Choose a new password and you are back in.">
      <Suspense fallback={null}>
        <ResetPasswordForm />
      </Suspense>
    </NightAuthShell>
  );
}
