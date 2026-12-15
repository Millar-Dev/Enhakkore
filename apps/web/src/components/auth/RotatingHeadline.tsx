'use client';

import { useEffect, useState } from 'react';

const LINES = ['Travel further.', 'Connect deeper.', 'Create impact.'];

/** Three short promises that take turns, with paging dots where the current one stretches into a primary-colour pill. */
export function RotatingHeadline() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % LINES.length), 3200);
    return () => clearInterval(timer);
  }, []);
  return (
    <div>
      <p aria-hidden key={index} className="enh-headline min-h-[1.1em] font-display text-[2.25rem] leading-[1.05] text-ds-ink sm:text-[3.25rem] lg:text-[4.5rem]">
        {LINES[index]}
      </p>
      <div aria-hidden className="mt-4 flex gap-1.5">
        {LINES.map((_, i) => (
          <span key={i} className={`h-1.5 rounded-full transition-all duration-500 ${i === index ? 'w-6 bg-ds-primary' : 'w-1.5 bg-ds-line-strong'}`} />
        ))}
      </div>
    </div>
  );
}
