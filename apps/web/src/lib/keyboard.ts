'use client';

import { useEffect, useState, type CSSProperties, type RefObject } from 'react';

/** Phones and tablets: the search box in a list does not open the keyboard by itself. */
export const touchScreen = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

/**
 * While someone types in a drop-down's search box on a phone, the panel sits
 * in the part of the screen the keyboard leaves free (top of the visible area,
 * full width), so the list under the box is never hidden by the keyboard.
 * Returns styles to lay over the panel's own position, or null when not needed.
 */
export function usePinnedWhileTyping(panel: RefObject<HTMLElement | null>, open: boolean): CSSProperties | null {
  const [pin, setPin] = useState<CSSProperties | null>(null);
  useEffect(() => {
    if (!open) { setPin(null); return; }
    const vv = window.visualViewport;
    const update = () => {
      const el = panel.current;
      const focused = document.activeElement;
      const typing = !!el && focused instanceof HTMLInputElement && el.contains(focused);
      const squeezed = !!vv && window.innerHeight - vv.height > 140;
      if (!typing || !(squeezed || touchScreen())) { setPin(null); return; }
      const top = (vv?.offsetTop ?? 0) + 8;
      const height = (vv?.height ?? window.innerHeight) - 16;
      setPin({ position: 'fixed', top, left: 8, right: 8, bottom: 'auto', width: 'auto', marginTop: 0, maxHeight: Math.max(180, height), zIndex: 1000, display: 'flex', flexDirection: 'column' });
    };
    const later = () => setTimeout(update, 60);
    update();
    document.addEventListener('focusin', later);
    document.addEventListener('focusout', later);
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    return () => {
      document.removeEventListener('focusin', later);
      document.removeEventListener('focusout', later);
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
    };
  }, [open, panel]);
  return pin;
}
