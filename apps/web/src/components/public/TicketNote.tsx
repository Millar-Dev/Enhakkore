'use client';

import { useCallback, useEffect, useState } from 'react';
import { holderTicketLines, type HolderTicket } from '@enhakkore/shared';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

export interface EventViewer {
  registration: {
    status: string;
    reference: string;
    amountDue: number;
    /** Repair 5 (P-5): when an unpaid hold ends (null when it does not lapse), and how to pay while the member owes. */
    holdExpiresAt?: string | null;
    paymentInstructions?: string | null;
    paymentMethods?: { name: string; provider: string | null; accountName: string | null; accountNumber: string | null; instructions: string | null }[];
  } | null;
  isOrganiser: boolean;
}
interface Answer { viewer?: EventViewer; viewerTickets?: HolderTicket[] }

/** Several parts of the event page ask at the same moment: one request answers them all. */
const asking = new Map<string, Promise<Answer | null>>();
function ask(slug: string) {
  const waiting = asking.get(slug) ?? api.get<Answer>(`/public/events/${slug}`).catch(() => null).finally(() => asking.delete(slug));
  asking.set(slug, waiting);
  return waiting;
}

/** This member's own place at an event: loaded after the page, which itself is the same for everyone. */
export function useEventViewer(slug: string): Answer | null {
  const { status } = useSession();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const load = useCallback(async () => setAnswer(await ask(slug)), [slug]);
  useEffect(() => {
    if (status !== 'authenticated') return;
    void load();
    const again = () => void load();
    window.addEventListener('enh:listing-joined', again);
    return () => window.removeEventListener('enh:listing-joined', again);
  }, [status, load]);
  return answer;
}

export function TicketLines({ ticket, named }: { ticket: HolderTicket; named?: boolean }) {
  const lines = holderTicketLines(ticket);
  if (lines.length === 0) return null;
  return (
    <div className="grid gap-1 text-sm text-ink" data-testid={`ticket-note-${ticket.reference}`}>
      {named && <p className="text-xs font-semibold text-ink-muted">Ticket {ticket.reference}</p>}
      {lines.map((line, i) => <p key={line} className={i === 0 ? 'font-semibold' : ''}>{line}</p>)}
    </div>
  );
}

/** What happened to this member's tickets: cancelled, opened again, fewer of them, or money coming back. */
export function EventTicketNote({ slug }: { slug: string }) {
  const tickets = (useEventViewer(slug)?.viewerTickets ?? []).filter((ticket) => holderTicketLines(ticket).length > 0);
  if (tickets.length === 0) return null;
  return (
    <section className="shell pt-6" aria-label="Your ticket" data-testid="ticket-note">
      <div className="grid gap-4 rounded-[1.2rem] border border-line bg-white p-5">{tickets.map((ticket) => <TicketLines key={ticket.reference} ticket={ticket} named={tickets.length > 1} />)}</div>
    </section>
  );
}
