'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { INTRO_SEEN_KEY, INTRO_TOTAL_MS, introAfterRebuild, introAllowed, type IntroDecision } from '@/lib/brandIntro';

/**
 * Decides before the first paint whether the intro plays: once per browser session, never in the control
 * centre, never with reduced motion. The decision is also kept on `window`, because React wipes the <html>
 * attribute if it ever rebuilds the page after a hydration failure.
 */
const DECIDE = `(function(){var p=false;try{var d=document.documentElement;if(sessionStorage.getItem('${INTRO_SEEN_KEY}')||location.pathname.indexOf('/admin')===0||matchMedia('(prefers-reduced-motion: reduce)').matches){d.setAttribute('data-intro','off')}else{sessionStorage.setItem('${INTRO_SEEN_KEY}','1');p=true}}catch(e){}window.__enhIntro={play:p,at:performance.now()}})();`;

declare global {
  interface Window { __enhIntro?: IntroDecision }
}

function environment() {
  return {
    decision: window.__enhIntro,
    attribute: document.documentElement.getAttribute('data-intro'),
    pathname: location.pathname,
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  };
}

const noSubscription = () => () => {};

const WORD = 'ENHAKKORE';

/**
 * The opening animation: the ring draws itself, the three bars of the E slide
 * out, the point of light lands, a glint and a warm glow, then ENHAKKORE
 * letter by letter — and it all fades into the page. About 2.8 seconds; a tap
 * skips it. The animation is CSS, so it finishes even before scripts load.
 */
export function BrandIntro() {
  // True only while React adopts the server's HTML. When it instead builds this in the browser (its recovery
  // after a hydration failure), the intro has already been on screen, so it must not start over.
  const hydrating = useSyncExternalStore(noSubscription, () => false, () => true);
  const [rebuild] = useState(() => (hydrating ? null : introAfterRebuild(environment(), performance.now())));
  const [gone, setGone] = useState(rebuild === 'none');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (rebuild === 'fade') { const t = setTimeout(() => setGone(true), 260); return () => clearTimeout(t); }
    if (rebuild === 'none') return;
    if (!introAllowed(environment())) { setGone(true); return; }
    const t = setTimeout(() => setGone(true), INTRO_TOTAL_MS);
    return () => clearTimeout(t);
  }, [rebuild]);
  const skip = () => {
    ref.current?.classList.add('is-skipped');
    setTimeout(() => setGone(true), 260);
  };
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: DECIDE }} />
      {!gone && (
        <div ref={ref} className={rebuild === 'fade' ? 'enh-intro is-skipped' : 'enh-intro'} onClick={skip} role="presentation" aria-hidden>
          <div className="enh-intro-stage">
            <span className="enh-intro-glow" />
            <svg width="125" height="125" viewBox="0 0 64 64" aria-hidden>
              <defs>
                <linearGradient id="enh-intro-g" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#f6ecd6" />
                  <stop offset="1" stopColor="#b38a52" />
                </linearGradient>
              </defs>
              <g fill="#e3c891" opacity="0.14">
                <path d="M44 13.5A22 22 0 1 0 44 50.5" fill="none" stroke="#e3c891" strokeWidth="3.2" strokeLinecap="round" />
                <rect x="20" y="19" width="22" height="4.4" rx="2.2" />
                <rect x="20" y="29.8" width="34" height="4.4" rx="2.2" />
                <rect x="20" y="40.6" width="22" height="4.4" rx="2.2" />
                <circle cx="56.5" cy="32" r="2.6" />
              </g>
              <path className="ring" pathLength={100} d="M44 13.5A22 22 0 1 0 44 50.5" fill="none" stroke="url(#enh-intro-g)" strokeWidth="3.2" strokeLinecap="round" />
              <g fill="url(#enh-intro-g)">
                <rect className="bar" x="20" y="19" width="22" height="4.4" rx="2.2" />
                <rect className="bar" x="20" y="29.8" width="34" height="4.4" rx="2.2" />
                <rect className="bar" x="20" y="40.6" width="22" height="4.4" rx="2.2" />
              </g>
              <circle className="dot" cx="56.5" cy="32" r="2.6" fill="url(#enh-intro-g)" />
              <g className="glint" fill="#fff">
                <path d="M44 13.5A22 22 0 1 0 44 50.5" fill="none" stroke="#fff" strokeOpacity="0.55" strokeWidth="3.2" strokeLinecap="round" />
                <circle cx="56.5" cy="32" r="2.6" />
              </g>
            </svg>
            <div className="enh-intro-word">
              {WORD.split('').map((ch, i) => (
                <span key={i} style={{ animationDelay: `${1.3 + i * 0.045}s` }}>{ch}</span>
              ))}
            </div>
          </div>
          <span className="enh-intro-skip">Tap to skip</span>
        </div>
      )}
    </>
  );
}
