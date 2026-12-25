'use client';

import { useState } from 'react';
import { formatMoney, payByLine } from '@enhakkore/shared';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { CopyButton } from './Actions';
import { PaymentSafety } from './PaymentSafety';
import { useEventViewer } from './TicketNote';

interface Ticket {
  id: string;
  name: string;
  description: string | null;
  price: number;
  currency: string;
  remaining: number | null;
}

type PaymentMethod = { name: string; provider: string | null; accountName: string | null; accountNumber: string | null; instructions: string | null };

interface Result {
  reference: string;
  status: string;
  amountDue: number;
  currency: string;
  paymentInstructions: string | null;
  paymentMethods: PaymentMethod[];
  /** Repair 5 (P-5): when an unpaid hold ends, from the server (absent on older servers, null when it does not lapse). */
  holdExpiresAt?: string | null;
  timezone?: string;
  /** Repair 5 (J-8): the member already held this free registration; nothing new was registered. */
  alreadyRegistered?: boolean;
}

/** Repair 5 (P-5): the pay-by time of a held ticket, in the event's time zone. */
function PayBy({ at, zone }: { at?: string | null; zone: string }) {
  if (!at) return null;
  return <p className="rounded-xl bg-[#fdf3e2] p-3 text-sm font-semibold text-acacia-700" data-testid="pay-by">{payByLine(at, zone)}</p>;
}

/** How to pay: the event's own instructions and the payment methods Enhakkore gives (never numbers from a description). */
function PaymentDetails({ instructions, methods }: { instructions: string | null; methods: PaymentMethod[] }) {
  return (
    <>
      <PaymentSafety />
      {instructions && <p className="whitespace-pre-line text-sm text-ink-soft">{instructions}</p>}
      {methods.map((method) => (
        <div key={method.name} className="rounded-xl border border-line p-3 text-sm">
          <p className="font-bold text-acacia-700">{method.name}</p>
          {method.accountName && <p>Name: {method.accountName}</p>}
          {method.accountNumber && (
            <p className="flex items-center gap-2">
              Number: <span className="font-mono font-bold">{method.accountNumber}</span> <CopyButton value={method.accountNumber} />
            </p>
          )}
          {method.instructions && <p className="mt-1 text-ink-muted">{method.instructions}</p>}
        </div>
      ))}
      {!instructions && methods.length === 0 && <p className="text-sm text-ink-soft">Message us on WhatsApp for payment details.</p>}
    </>
  );
}

/** Registration for an Enhakkore-hosted event. Places are held; payment is verified by the team. */
export function RegisterForm({ slug, tickets: given, whatsappHref, zone = 'Africa/Dar_es_Salaam' }: { slug: string; tickets: Ticket[]; whatsappHref: string; zone?: string }) {
  const { user, status } = useSession();
  // Prices the API reported as changed since the page loaded (B5): shown here, and sent back once agreed.
  const [changed, setChanged] = useState<Record<string, { price: number; currency: string }>>({});
  const tickets = given.map((item) => (changed[item.id] ? { ...item, ...changed[item.id] } : item));
  const available = tickets.filter((ticket) => ticket.remaining === null || ticket.remaining > 0);
  const [ticketId, setTicketId] = useState(available[0]?.id ?? '');
  const [quantity, setQuantity] = useState(1);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ticket = tickets.find((item) => item.id === ticketId);
  // Paid tickets need an account (the API answers 401 sign_in_required); free ones stay open to guests.
  const signInFirst = !!ticket && ticket.price > 0 && !user && status !== 'loading';
  const signInHref = `/signin?next=${encodeURIComponent(`/events/${slug}`)}`;
  // Repair 5 (J-8): a signed-in member who is already registered sees their registration, not the form again.
  const mine = useEventViewer(slug)?.viewer?.registration ?? null;
  const [more, setMore] = useState(false);

  if (mine && !result && !more) {
    const confirmed = mine.status === 'CONFIRMED';
    const paidEvent = tickets.some((item) => item.price > 0);
    return (
      <div className="grid gap-3" data-testid="event-registered">
        <div className={`rounded-xl p-4 ${confirmed ? 'bg-safari-50' : 'bg-[#fdf3e2]'}`}>
          <p className="font-display text-xl text-acacia-700">{confirmed ? '✓ You’re registered' : mine.amountDue > 0 ? 'Your places are held' : 'Awaiting confirmation'}</p>
          <p className="mt-1 text-sm text-ink-soft">
            Reference <strong>{mine.reference}</strong> — show it at the door.
            {!confirmed && mine.amountDue > 0 && ' Your registration is confirmed once the payment is verified.'}
          </p>
        </div>
        {!confirmed && mine.amountDue > 0 && <PayBy at={mine.holdExpiresAt} zone={zone} />}
        {/* Repair 5 (P-5): the payment details stay on the page after the registration reply. */}
        {!confirmed && mine.amountDue > 0 && mine.paymentMethods && <PaymentDetails instructions={mine.paymentInstructions ?? null} methods={mine.paymentMethods} />}
        {!confirmed && mine.amountDue > 0 && (
          <a href={`${whatsappHref}${encodeURIComponent(` My reference is ${mine.reference}.`)}`} target="_blank" rel="noreferrer noopener" className="inline-flex h-11 items-center justify-center rounded-full bg-[#217a4d] text-sm font-bold text-white">
            Send payment confirmation on WhatsApp
          </a>
        )}
        {/* Paid events allow more tickets after a confirmed booking, as before; free ones do not. */}
        {confirmed && paidEvent && (
          <button type="button" onClick={() => setMore(true)} className="text-sm font-semibold text-acacia-600 underline">Book more tickets</button>
        )}
      </div>
    );
  }

  if (available.length === 0) return <p className="rounded-xl bg-sand p-4 text-sm font-semibold text-ink-muted">Sold out.</p>;

  if (result) {
    return (
      <div className="grid gap-3">
        <div className="rounded-xl bg-safari-50 p-4">
          <p className="font-display text-xl text-acacia-700">{result.alreadyRegistered ? 'You’re already registered' : result.status === 'CONFIRMED' ? 'You are registered' : 'Your places are held'}</p>
          <p className="mt-1 text-sm text-ink-soft">
            Reference <strong>{result.reference}</strong> — show it at the door.
            {result.status !== 'CONFIRMED' && ` Pay ${formatMoney({ amount: result.amountDue, currency: result.currency })} using the details below, then send your confirmation on WhatsApp. Your registration is confirmed once the payment is verified.`}
          </p>
        </div>
        {result.status !== 'CONFIRMED' && (
          <>
            <PayBy at={result.holdExpiresAt} zone={result.timezone ?? zone} />
            <PaymentDetails instructions={result.paymentInstructions} methods={result.paymentMethods} />
            <a href={`${whatsappHref}${encodeURIComponent(` My reference is ${result.reference}.`)}`} target="_blank" rel="noreferrer noopener" className="inline-flex h-11 items-center justify-center rounded-full bg-[#217a4d] text-sm font-bold text-white">
              Send payment confirmation on WhatsApp
            </a>
          </>
        )}
      </div>
    );
  }

  return (
    <form
      className="grid gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setBusy(true);
        setError(null);
        try {
          setResult(
            await api.post<Result>(`/community/events/${slug}/register`, {
              ticketId,
              quantity,
              // The price the buyer saw and agreed to: the API refuses if it is no longer the ticket's price.
              shownPrice: ticket?.price,
              shownCurrency: ticket?.currency,
              name: String(form.get('name')),
              phone: String(form.get('phone')),
              email: String(form.get('email') ?? ''),
              website: String(form.get('website') ?? ''),
            }),
          );
          // A confirmed (free) registration opens the event chat: the section bar picks it up.
          window.dispatchEvent(new Event('enh:listing-joined'));
        } catch (caught) {
          if (caught instanceof ApiError && caught.code === 'price_changed') {
            const now = caught.details as { ticketId?: string; price?: number; currency?: string } | undefined;
            if (now?.ticketId && typeof now.price === 'number' && now.currency) setChanged((before) => ({ ...before, [now.ticketId!]: { price: now.price!, currency: now.currency! } }));
            setError(caught.message);
            return;
          }
          if (caught instanceof ApiError && caught.status === 401) {
            setError('Sign in (or create a free account) to book paid tickets.');
            return;
          }
          setError(caught instanceof ApiError ? Object.values(caught.fields)[0] ?? caught.message : 'Could not register. Try again, or message us on WhatsApp.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="grid gap-2">
        {available.map((item) => (
          <label key={item.id} className={`flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-3 ${ticketId === item.id ? 'border-acacia-600 bg-acacia-50' : 'border-line'}`}>
            <span className="flex gap-3">
              <input type="radio" name="ticket" checked={ticketId === item.id} onChange={() => setTicketId(item.id)} className="mt-1" />
              <span>
                <span className="block font-semibold text-ink">{item.name}</span>
                {item.description && <span className="block text-xs text-ink-muted">{item.description}</span>}
                {item.remaining !== null && item.remaining <= 10 && <span className="block text-xs font-semibold text-clay-600">{item.remaining} left</span>}
              </span>
            </span>
            <span className="font-bold text-acacia-600">{item.price === 0 ? 'Free' : formatMoney({ amount: item.price, currency: item.currency })}</span>
          </label>
        ))}
      </div>
      <label className="grid gap-1 text-[0.8125rem] font-semibold text-ink-soft">
        Tickets
        <input type="number" min={1} max={Math.min(20, ticket?.remaining ?? 20)} value={quantity} onChange={(event) => setQuantity(Math.max(1, Number(event.target.value)))} className="field" />
      </label>
      <label className="grid gap-1 text-[0.8125rem] font-semibold text-ink-soft">Full name<input name="name" required defaultValue={user?.name} className="field" /></label>
      <label className="grid gap-1 text-[0.8125rem] font-semibold text-ink-soft">Phone / WhatsApp<input name="phone" type="tel" required defaultValue={user?.phone ?? ''} className="field" /></label>
      <label className="grid gap-1 text-[0.8125rem] font-semibold text-ink-soft">Email (optional)<input name="email" type="email" defaultValue={user?.email} className="field" /></label>
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
      {ticket && ticket.price > 0 && <p className="text-sm font-semibold text-acacia-700">Total: {formatMoney({ amount: ticket.price * quantity, currency: ticket.currency })}</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
      {signInFirst ? (
        <a href={signInHref} className="inline-flex h-12 items-center justify-center rounded-full bg-clay-400 font-bold text-acacia-700 hover:bg-clay-500 hover:text-white">
          Sign in to book paid tickets
        </a>
      ) : (
        <button disabled={busy || !ticketId} className="h-12 rounded-full bg-clay-400 font-bold text-acacia-700 hover:bg-clay-500 hover:text-white disabled:opacity-50">{busy ? 'Holding your places…' : 'Register'}</button>
      )}
      <p className="text-xs text-ink-muted">No payment is taken on this site. Your places are held and confirmed once the team verifies your payment.</p>
      <PaymentSafety />
    </form>
  );
}
