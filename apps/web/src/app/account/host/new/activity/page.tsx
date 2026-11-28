'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { ActivityWizard } from '@/components/host/ActivityWizard';

function Inner() {
  const kind = useSearchParams().get('kind') === 'event' ? 'EVENT' : 'ACTIVITY';
  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title={kind === 'EVENT' ? 'Create an event' : 'Create an activity'}>
      <ActivityWizard kind={kind} />
    </DashboardShell>
  );
}

export default function NewActivityPage() {
  return <Suspense fallback={null}><Inner /></Suspense>;
}
