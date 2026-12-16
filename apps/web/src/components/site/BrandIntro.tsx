'use client';

import { useEffect, useRef, useState } from 'react';

/** Decides before the first paint whether the intro plays: once per browser session, never in the control centre, never with reduced motion. */
const DECIDE = `(function(){try{var d=document.documentElement;if(sessionStorage.getItem('enh-intro')||location.pathname.indexOf('/admin')===0||matchMedia('(prefers-reduced-motion: reduce)').matches){d.setAttribute('data-intro','off')}else{sessionStorage.setItem('enh-intro','1')}}catch(e){}})();`;

/**
 * The opening moment: the official Enhakkore logo (E, globe and aeroplane,
 * ENHAKKORE · TRAVEL & IMPACT) fades and settles on warm porcelain, then the
 * page shows through. The artwork is the supplied file, never redrawn. About
 * 1.5 seconds; a tap skips it. Pure CSS, so it ends even before scripts load
 * and never blocks the page underneath.
 */
export function BrandIntro() {
  const [gone, setGone] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.documentElement.getAttribute('data-intro') === 'off') { setGone(true); return; }
    const t = setTimeout(() => setGone(true), 1900);
    return () => clearTimeout(t);
  }, []);
  const skip = () => {
    ref.current?.classList.add('is-skipped');
    setTimeout(() => setGone(true), 260);
  };
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: DECIDE }} />
      {!gone && (
        <div ref={ref} className="enh-intro" onClick={skip} role="presentation" aria-hidden>
          <div className="enh-intro-stage">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/refined/enhakkore-logo-full.png" alt="" width={240} height={188} className="enh-intro-logo enh-intro-on-light" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/refined/enhakkore-logo-on-dark.png" alt="" width={240} height={188} className="enh-intro-logo enh-intro-on-dark" />
          </div>
          <span className="enh-intro-skip">Tap to skip</span>
        </div>
      )}
    </>
  );
}
