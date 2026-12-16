'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

/**
 * Page changes feel like an app: the moment a link is tapped, a new page
 * slides in from the right (a light sketch of a screen with a pink progress
 * line), and when the real page is ready the sketch fades away to reveal it.
 * Back and forward show only the progress line. Nothing moves for people who
 * prefer reduced motion — they get the progress line alone.
 *
 * After a tap the sketch stays until the new page has rendered (it never lifts
 * to show the old page again); a switch still stuck after 10 seconds becomes a
 * full page load.
 */
export function PageTransition() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [state, setState] = useState<'idle' | 'enter' | 'leave'>('idle');
  const [bar, setBar] = useState(false);
  const first = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A new route has rendered: reveal it.
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    setBar(false);
    setState((s) => (s === 'enter' ? 'leave' : 'idle'));
    const t = setTimeout(() => setState('idle'), 260);
    return () => clearTimeout(t);
  }, [pathname, search]);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const here = () => window.location.pathname + window.location.search;
    const start = (slide: boolean, target?: string) => {
      setBar(true);
      if (slide && !reduced) setState('enter');
      if (timer.current) clearTimeout(timer.current);
      if (target) {
        // A tapped link: keep the sketch up until the new page is really
        // there. On a slow phone connection the switch can take longer than a
        // few seconds; lifting the sketch early showed the old page again, as
        // if the tap had bounced back. If the page still has not changed after
        // 10 seconds, load it in full instead of leaving the member waiting.
        const from = here();
        timer.current = setTimeout(() => {
          if (here() === from) window.location.assign(target);
        }, 10000);
        return;
      }
      // Back and forward: never leave the sketch up if one is cancelled or fails.
      timer.current = setTimeout(() => { setState((st) => (st === 'enter' ? 'leave' : st)); setTimeout(() => setState('idle'), 260); }, 6000);
      setTimeout(() => setBar(false), 15000);
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || a.target === '_blank' || a.hasAttribute('download') || a.getAttribute('rel')?.includes('external')) return;
      const href = a.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('https://wa.me')) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      // Same page with only a different query (filters, tabs): just the progress line.
      start(url.pathname !== window.location.pathname, url.href);
    };
    const onPop = () => start(false);
    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onPop);
    return () => { document.removeEventListener('click', onClick, true); window.removeEventListener('popstate', onPop); if (timer.current) clearTimeout(timer.current); };
  }, []);

  return (
    <>
      <div aria-hidden className={`pointer-events-none fixed inset-x-0 top-0 z-[90] h-[3px] overflow-hidden ${bar ? 'opacity-100' : 'opacity-0'} transition-opacity duration-200`}>
        <div className="enh-progress h-full w-1/3 rounded-full bg-gradient-to-r from-[#e3c891] to-[#b38a52]" />
      </div>
      {state !== 'idle' && (
        <div aria-hidden className={`fixed inset-0 z-[80] bg-ds-surface-raised ${state === 'enter' ? 'enh-page-enter' : 'enh-page-leave'}`}>
          <div className="mx-auto max-w-6xl px-4">
            <div className="flex h-14 items-center gap-3 border-b border-ds-line">
              <span className="enh-shimmer h-9 w-9 rounded-full" />
              <span className="enh-shimmer h-5 w-40 rounded-full" />
              <span className="ml-auto enh-shimmer h-9 w-9 rounded-full" />
            </div>
            <div className="enh-shimmer mt-4 h-44 rounded-3xl sm:h-64" />
            <div className="enh-shimmer mt-4 h-6 w-2/3 rounded-full" />
            <div className="enh-shimmer mt-2 h-4 w-1/2 rounded-full" />
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[0, 1, 2, 3].map((i) => <div key={i} className="enh-shimmer aspect-square rounded-2xl" />)}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
