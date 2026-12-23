'use client';

import { useEventViewer } from './TicketNote';

/**
 * The phone bar's register button. Signed-in members who already registered see
 * where they stand instead of being offered to register again.
 */
export function EventRegisterBar({ slug, href, paid }: { slug: string; href: string; paid: boolean }) {
  const viewer = useEventViewer(slug)?.viewer;
  const reg = viewer?.registration;
  const base = 'inline-flex h-12 flex-1 items-center justify-center gap-1.5 rounded-full text-sm font-bold';
  if (viewer?.isOrganiser) return <span className={`${base} bg-[#f4efe6] text-acacia-700`} data-testid="event-bar-state">You’re hosting</span>;
  if (reg?.status === 'CONFIRMED') return <span className={`${base} bg-[#e6f4ec] text-[#1d6b43]`} data-testid="event-bar-state">✓ You’re registered</span>;
  if (reg) {
    return (
      <a href="#register" className={`${base} bg-[#fdf3e2] text-[#8a6630]`} data-testid="event-bar-state">
        {reg.amountDue > 0 ? 'Payment pending' : 'Awaiting confirmation'}
      </a>
    );
  }
  return (
    <a href={href} className={`${base} bg-clay-400 text-acacia-700`}>
      {paid ? 'Get tickets' : 'Register now (free)'}
    </a>
  );
}
