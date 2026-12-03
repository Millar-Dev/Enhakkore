'use client';

import { useEffect } from 'react';

const TYPING = 'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=file]):not([type=range]), textarea, [contenteditable="true"]';

/**
 * Phones: while typing, the field stays above the keyboard. When a text field
 * gets focus (or the keyboard changes the visible height), it is scrolled to
 * the middle of what is still visible, and `kb-open` on <html> hides the
 * bottom bar so it does not sit on top of the keyboard.
 */
export function KeyboardSafe() {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const active = () => {
      const el = document.activeElement;
      return el instanceof HTMLElement && el.matches(TYPING) ? el : null;
    };
    const reveal = () => {
      const el = active();
      if (!el || el.closest('[data-keyboard-managed]')) return;
      const r = el.getBoundingClientRect();
      const top = vv?.offsetTop ?? 0;
      const height = vv?.height ?? window.innerHeight;
      // A search box goes near the top, so its results show underneath it.
      if (el instanceof HTMLInputElement && el.type === 'search') {
        if (r.top >= top + 8 && r.top <= top + height * 0.35) return;
        el.scrollIntoView({ block: 'start', behavior: 'smooth' });
        return;
      }
      // Already comfortably visible: leave the page alone.
      if (r.top >= top + 8 && r.bottom <= top + height - 12) return;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    const update = () => {
      const open = !!vv && window.innerHeight - vv.height > 140 && !!active();
      root.classList.toggle('kb-open', open);
      clearTimeout(timer);
      timer = setTimeout(reveal, 60);
    };
    const onFocus = (e: FocusEvent) => {
      if (!(e.target instanceof HTMLElement) || !e.target.matches(TYPING)) return;
      clearTimeout(timer);
      // The keyboard takes a moment to open.
      timer = setTimeout(() => { reveal(); update(); }, 320);
    };
    const onBlur = () => setTimeout(() => { if (!active()) root.classList.remove('kb-open'); }, 50);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    vv?.addEventListener('resize', update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
      vv?.removeEventListener('resize', update);
      root.classList.remove('kb-open');
    };
  }, []);
  return null;
}
