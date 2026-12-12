import type { Metadata } from 'next';
import { Suspense } from 'react';
import { HostBuilder } from '@/components/host/HostBuilder';

export const metadata: Metadata = {
  title: 'Create & host',
  description: 'Host an activity, event or trip on Enhakkore.',
  robots: { index: false },
};

export default function HostPage() {
  return (
    <Suspense fallback={null}>
      <HostBuilder />
    </Suspense>
  );
}
