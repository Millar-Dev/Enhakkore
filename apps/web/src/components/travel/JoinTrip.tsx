'use client';

import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { ApplyForm } from '@/components/public/ApplyForm';
import { Sheet } from '@/components/ds/Sheet';
import { buttonClass, type DsButtonSize } from '@/components/ds/Button';

const OPEN_EVENT = 'enh:join-trip';

/**
 * The join sheet for a trip page, mounted once. It opens from any
 * `JoinTripButton`, and on arrival at `…#join` (old links and the phone bar
 * keep working). The form inside is the unchanged ApplyForm.
 */
export function JoinTripSheet(props: ComponentProps<typeof ApplyForm>) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    const fromHash = () => { if (window.location.hash === '#join') setOpen(true); };
    fromHash();
    window.addEventListener(OPEN_EVENT, show);
    window.addEventListener('hashchange', fromHash);
    return () => {
      window.removeEventListener(OPEN_EVENT, show);
      window.removeEventListener('hashchange', fromHash);
    };
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    if (window.location.hash === '#join') window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []);
  return (
    <Sheet open={open} onClose={close} title={`Join ${props.title}`} description="Apply for places on a departure. Nothing is charged here." desktop="side" size="lg">
      <div className="pt-2">
        <ApplyForm {...props} />
      </div>
    </Sheet>
  );
}

/** Opens the join sheet. */
export function JoinTripButton({ children = 'Join this trip', size = 'lg', full = true, className }: { children?: ReactNode; size?: DsButtonSize; full?: boolean; className?: string }) {
  return (
    <button type="button" aria-haspopup="dialog" onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))} className={buttonClass({ size, full, className })}>
      {children}
    </button>
  );
}
