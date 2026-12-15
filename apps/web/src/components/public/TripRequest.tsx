'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { SocialIcon } from '@/components/site/SocialIcon';
import { Sheet } from '@/components/ds/Sheet';
import { buttonClass } from '@/components/ds/Button';
import { DsIcon } from '@/components/ds/icons';
import { ChoiceChip, Field, Stepper, TextArea, TextInput } from '@/components/ds/FormControls';
import { WHATSAPP_BUTTON } from '@/components/travel/style';

interface Props {
  tripId: string;
  tripTitle: string;
  dates: { value: string; label: string }[];
  whatsapp: { display: string; digits: string }[];
}

/**
 * The two ways to ask about a trip. "Request this trip" saves a request with a
 * reference and sends the team a notice; "Chat with Enhakkore" opens WhatsApp
 * with a message already written. Neither is a booking.
 *
 * Redesign: the request form opens in a sheet; the fields, values and the
 * request sent are unchanged.
 */
export function TripRequest({ tripId, tripTitle, dates, whatsapp }: Props) {
  const { user } = useSession();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [result, setResult] = useState<{ reference: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [people, setPeople] = useState(1);
  const waText = (extra = '') => encodeURIComponent(`Hello Enhakkore, I am interested in the trip "${tripTitle}".${extra} Could you tell me about availability and how to secure a place?`);

  const sent = state === 'sent' && result;
  const receipt = sent ? (
    <div className="rounded-ds-md bg-ds-success-soft p-4">
      <p className="flex items-center gap-2 text-[0.9375rem] font-bold text-ds-success"><DsIcon.check size={18} strokeWidth={2.4} /> Request received</p>
      <p className="mt-1 text-[0.8125rem] leading-relaxed text-ds-ink">Reference <strong className="font-mono">{result.reference}</strong>. {result.message}</p>
      {whatsapp[0] && (
        <a href={`https://wa.me/${whatsapp[0].digits}?text=${waText(` My request reference is ${result.reference}.`)}`} target="_blank" rel="noreferrer noopener" className={buttonClass({ size: 'sm', className: `mt-3 ${WHATSAPP_BUTTON}` })}>
          <SocialIcon platform="whatsapp" size={16} /> Send the reference on WhatsApp
        </a>
      )}
      {user && <p className="mt-2 text-[0.75rem] text-ds-ink-muted">You can follow it in <Link href="/account/enquiries" className="font-semibold text-ds-primary-strong underline">My account → Enquiries</Link>.</p>}
    </div>
  ) : null;

  return (
    <div className="grid gap-2.5">
      {sent ? receipt : (
        <button type="button" onClick={() => setOpen(true)} className={buttonClass({ variant: 'secondary', size: 'lg', full: true })} aria-haspopup="dialog">
          Request this trip
        </button>
      )}
      <Sheet open={open} onClose={() => setOpen(false)} title={sent ? 'Request sent' : 'Request this trip'} description={sent ? undefined : `${tripTitle} · a request is not a booking`} desktop="side">
        {sent ? receipt : (
          <form
            className="grid gap-4 pt-1"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const get = (name: string) => String(form.get(name) ?? '').trim();
              setState('sending');
              setError(null);
              setFields({});
              try {
                const response = await api.post<{ reference: string; message: string }>('/community/enquiries', {
                  type: 'TRIP',
                  subjectType: 'TRIP',
                  subjectId: tripId,
                  subjectTitle: tripTitle,
                  name: get('name'),
                  phone: get('phone'),
                  email: get('email'),
                  people: get('people') ? Number(get('people')) : null,
                  message: get('requests') || `Request for ${tripTitle}.`,
                  details: { preferredDate: get('date'), additional: get('additional') },
                  website: get('website'),
                });
                setResult(response);
                setState('sent');
              } catch (caught) {
                setState('idle');
                if (caught instanceof ApiError) {
                  setError(caught.message);
                  setFields(caught.fields);
                } else setError('Could not send. Check your connection, or use WhatsApp below.');
              }
            }}
          >
            <Field label="Full name" error={fields.name}><TextInput name="name" defaultValue={user?.name} required autoComplete="name" invalid={!!fields.name} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Phone / WhatsApp" error={fields.phone}><TextInput name="phone" type="tel" defaultValue={user?.phone ?? ''} required autoComplete="tel" invalid={!!fields.phone} /></Field>
              <Field label="Email" optional error={fields.email}><TextInput name="email" type="email" defaultValue={user?.email} autoComplete="email" invalid={!!fields.email} /></Field>
            </div>
            <div className="grid gap-1.5">
              <span className="text-[0.8125rem] font-semibold text-ds-ink">Travellers</span>
              <Stepper value={people} onChange={setPeople} min={1} max={100} label="Travellers" name="people" unit={(n) => (n === 1 ? 'person' : 'people')} />
              {fields.people && <span className="text-[0.75rem] font-medium text-ds-danger">{fields.people}</span>}
            </div>
            <div role="radiogroup" aria-label="Preferred date" className="grid gap-1.5">
              <span className="text-[0.8125rem] font-semibold text-ds-ink">Preferred date</span>
              <div className="flex flex-wrap gap-2">
                {dates.map((date, index) => <ChoiceChip key={date.value} name="date" value={date.label} defaultChecked={index === 0}>{date.label}</ChoiceChip>)}
                <ChoiceChip name="date" value="Flexible" defaultChecked={dates.length === 0}>Flexible</ChoiceChip>
              </div>
            </div>
            <Field label="Special requests"><TextArea name="requests" placeholder="Dietary needs, room sharing, accessibility…" /></Field>
            <Field label="Additional information"><TextArea name="additional" /></Field>
            <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
            {error && <p role="alert" className="rounded-ds-md bg-ds-danger-soft px-3.5 py-2.5 text-[0.8125rem] font-medium text-ds-danger">{error}</p>}
            <p className="text-[0.75rem] text-ds-ink-muted">A request is not a booking. See the <Link href="/legal/travel" className="font-semibold text-ds-primary-strong underline">travel booking terms</Link>.</p>
            <button disabled={state === 'sending'} className={buttonClass({ size: 'lg', full: true })}>{state === 'sending' ? 'Sending…' : 'Send request'}</button>
          </form>
        )}
      </Sheet>
      <p className="pt-1 text-center text-[0.6875rem] font-semibold uppercase tracking-[0.12em] text-ds-ink-muted">or chat with Enhakkore</p>
      {whatsapp.map((number) => (
        <a key={number.digits} href={`https://wa.me/${number.digits}?text=${waText()}`} target="_blank" rel="noreferrer noopener" className={buttonClass({ size: 'md', full: true, className: WHATSAPP_BUTTON })}>
          <SocialIcon platform="whatsapp" size={18} /> WhatsApp {number.display}
        </a>
      ))}
    </div>
  );
}
