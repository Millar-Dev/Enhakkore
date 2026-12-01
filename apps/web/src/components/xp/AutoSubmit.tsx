'use client';

import type { ReactNode } from 'react';

/** A select that submits its form when changed (country picker). */
export function AutoSubmit({ name, defaultValue, className, children }: { name: string; defaultValue: string; className?: string; children: ReactNode }) {
  return (
    <select name={name} defaultValue={defaultValue} className={className} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
      {children}
    </select>
  );
}
