'use client';

import { useState } from 'react';
import { ApiError, api } from '@/lib/api';

/**
 * "Stay connected" sign-up. Each address reaches the team as an enquiry marked
 * "Updates sign-up" in the control centre's inbox — there is no separate
 * mailing-list service, so nothing is promised beyond that.
 */
export function StayConnected() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="mt-4"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setState(null);
        try {
          await api.post('/community/enquiries', {
            type: 'GENERAL',
            subjectTitle: 'Updates sign-up',
            name: 'Updates sign-up',
            email,
            message: 'Please send me trip updates, new events and impact stories.',
          });
          setState({ tone: 'ok', text: 'Thank you — you are on the list for updates.' });
          setEmail('');
        } catch (caught) {
          setState({ tone: 'error', text: caught instanceof ApiError ? Object.values(caught.fields)[0] ?? caught.message : 'That did not work — please try again.' });
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex h-12 items-center rounded-full border border-ds-line-strong bg-ds-surface-raised p-1 pl-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ds-focus">
        <label htmlFor="stay-email" className="sr-only">Email address</label>
        <input id="stay-email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Enter your email" className="h-full min-w-0 flex-1 bg-transparent text-sm text-ds-ink outline-none placeholder:text-ds-ink-muted" />
        <button disabled={busy} className="h-10 shrink-0 rounded-full bg-ds-primary px-4 text-sm font-bold text-ds-primary-ink hover:bg-ds-primary-hover disabled:opacity-60">{busy ? 'Sending…' : 'Subscribe'}</button>
      </div>
      {state && <p role="status" className={`mt-2 text-xs ${state.tone === 'ok' ? 'text-ds-success' : 'text-ds-danger'}`}>{state.text}</p>}
    </form>
  );
}
