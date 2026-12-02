'use client';

import type { ReactNode } from 'react';
import { Select } from '@/components/ui/Select';

/** A select that submits its form when changed (country picker). */
export function AutoSubmit({ name, defaultValue, className, children }: { name: string; defaultValue: string; className?: string; children: ReactNode }) {
  return (
    <Select name={name} defaultValue={defaultValue} className={className} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
      {children}
    </Select>
  );
}
