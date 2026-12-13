import type { Metadata } from 'next';
import { Suspense } from 'react';
import { NightAuthShell } from '@/components/auth/NightAuthShell';
import { JoinForm } from '@/components/auth/JoinForm';

export const metadata: Metadata = { title: 'Create account' };

export default function JoinPage() {
  return (
    <NightAuthShell light lead="Join trips, activities, communities and the Gaming Hub. It takes a minute.">
      <Suspense fallback={null}>
        <JoinForm />
      </Suspense>
    </NightAuthShell>
  );
}
