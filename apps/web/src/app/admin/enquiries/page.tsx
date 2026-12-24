'use client';

import { askConfirm, askText, tell } from '@/components/ui/AskSheet';
import { useEffect, useState } from 'react';
import { ENQUIRY_TYPES, ENQUIRY_TYPE_LABELS, ENQUIRY_STATUSES, ENQUIRY_STATUS_LABELS, enquiryStatusLabel, enquiryStatusesFor } from '@enhakkore/shared';
import { useQueryParam } from '@/lib/useApi';
import { AdminShell, Panel, StatusPill, btn } from '@/components/admin/AdminShell';
import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { canAll } from '@/lib/admin';
import { useSession } from '@/lib/session';
import { Select } from '@/components/ui/Select';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Statuses that accept or confirm an enquiry: not offered once the person deleted their account (the API refuses them too). */
const ACCEPTED = ['APPROVED', 'PUBLISHED', 'CONFIRMED', 'CONVERTED'];

/** Every enquiry from the website in one inbox. Reply on WhatsApp or by phone, then mark progress. */
const PENDING = ['NEW', 'CONTACTED', 'AWAITING_BUSINESS', 'ALTERNATIVE_OFFERED', 'NEGOTIATING', 'AWAITING_VERIFICATION', 'AWAITING_AGREEMENT', 'IN_PROGRESS'];

export default function EnquiriesPage() {
  const { user } = useSession();
  // A partner reads the enquiries about its own places; the team handles them.
  const team = canAll(user, 'enquiries.view');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const requestedType = useQueryParam('type');
  const [type, setType] = useState('');
  useEffect(() => setType(requestedType ?? ''), [requestedType]);
  const requestedRef = useQueryParam('ref');
  useEffect(() => {
    if (requestedRef) setQ(requestedRef);
  }, [requestedRef]);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const retry = async (id: string) => {
    const result = await api.post<{ notifyStatus: string; notifyError: string | null }>(`/cc/enquiries/${id}/notify`, {});
    setNoticeMessage(result.notifyStatus === 'SENT' ? 'Automatic WhatsApp notice sent.' : `Not sent: ${result.notifyError ?? result.notifyStatus}`);
    await reload();
  };
  const label = (value: string) => ENQUIRY_STATUS_LABELS[value] ?? value.replace(/_/g, ' ').toLowerCase();
  const notice: Record<string, { text: string; tone: string }> = {
    SENT: { text: 'WhatsApp notice sent', tone: 'bg-safari-50 text-safari-700' },
    FAILED: { text: 'WhatsApp notice failed', tone: 'bg-danger-soft text-danger' },
    NOT_CONFIGURED: { text: 'Automatic WhatsApp not set up', tone: 'bg-[#fbf6ec] text-warning' },
  };
  const { data, reload } = useApi<{ items: any[]; statusCounts: Record<string, number> }>(`/cc/enquiries?pageSize=100${status ? `&status=${status}` : ''}${type ? `&type=${type}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  const [open, setOpen] = useState<string | null>(null);

  const decide = async (item: { id: string; type: string }, action: 'accept' | 'decline') => {
    let reason: string | undefined;
    if (action === 'accept' && ['ROOM', 'TABLE', 'VENUE', 'PLACE'].includes(item.type) && !(await askConfirm('Accept only after the hotel, restaurant or venue has confirmed it to you. The member will be told it is confirmed. Continue?'))) return;
    if (action === 'decline') {
      const answer = (await askText('Reason for declining (shown to the member, optional):', ''));
      if (answer === null) return;
      reason = answer.trim() || undefined;
    }
    try {
      await api.post(`/cc/enquiries/${item.id}/decision`, { action, reason });
    } catch (caught) {
      void tell(caught instanceof Error ? caught.message : 'Could not save the decision.');
    }
    await reload();
  };
  const update = async (id: string, body: Record<string, unknown>) => {
    await api.patch(`/cc/enquiries/${id}`, body);
    await reload();
  };

  return (
    <AdminShell title={type ? `${ENQUIRY_TYPE_LABELS[type] ?? 'Enquiries'} — inbox` : 'Enquiries inbox'} permission="enquiries.view">
      {!team && <p className="mb-3 rounded-xl bg-white p-3 text-sm text-ink-soft" data-testid="enquiries-read-only">Enquiries about your own places. You can read them and contact the customer; the Enhakkore team updates and decides them.</p>}
      {noticeMessage && <p className="mb-3 rounded-xl bg-white p-3 text-sm">{noticeMessage}</p>}
      <div className="no-scrollbar -mx-3 mb-3 flex gap-2 overflow-x-auto px-3">
        <button className={`chip ${status === '' ? 'chip-active' : ''}`} onClick={() => setStatus('')}>Open</button>
        {(type ? enquiryStatusesFor(type) : [...ENQUIRY_STATUSES]).map((item) => <button key={item} className={`chip ${status === item ? 'chip-active' : ''}`} onClick={() => setStatus(item)}>{label(item)} {data?.statusCounts[item] ? `(${data.statusCounts[item]})` : ''}</button>)}
        <button className={`chip ${status === 'all' ? 'chip-active' : ''}`} onClick={() => setStatus('all')}>All</button>
      </div>
      <div className="mb-3 flex flex-col gap-2 sm:flex-row">
        <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search name, phone, reference…" className="field" />
        <Select value={type} onChange={(event) => setType(event.target.value)} className="field sm:w-60" aria-label="Type of enquiry">
          <option value="">All types</option>
          {ENQUIRY_TYPES.filter((value) => team || !['PARTNERSHIP', 'EVENT_PLAN'].includes(value)).map((value) => <option key={value} value={value}>{ENQUIRY_TYPE_LABELS[value]}</option>)}
        </Select>
      </div>
      <Panel className="!p-0">
        {!data ? <p className="p-5 text-sm text-ink-muted">Loading…</p> : data.items.length === 0 ? <p className="p-5 text-sm text-ink-muted">No enquiries here.</p> : (
          <ul className="divide-y divide-line">
            {data.items.map((item) => (
              <li key={item.id} className="p-4">
                <button className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen(open === item.id ? null : item.id)}>
                  <div className="min-w-0">
                    <p className="font-semibold">{item.name} <span className="text-xs font-normal text-ink-muted">· {ENQUIRY_TYPE_LABELS[item.type] ?? item.type}{item.subjectTitle ? ` · ${item.subjectTitle}` : ''}</span></p>
                    <p className="truncate text-sm text-ink-muted">{item.message}</p>
                    <p className="text-xs text-ink-faint">{item.reference} · {new Date(item.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</p>
                  </div>
                  <span className="flex flex-col items-end gap-1">
                    <StatusPill status={item.status} />
                    {notice[item.notifyStatus] && <span className={`rounded-full px-2 py-0.5 text-[0.625rem] font-bold ${notice[item.notifyStatus]!.tone}`}>{notice[item.notifyStatus]!.text}</span>}
                  </span>
                </button>
                {open === item.id && (
                  <div className="mt-3 grid gap-3 rounded-xl bg-[#fbf9f5] p-4 text-sm">
                    {item.accountDeleted && <p className="rounded-lg border border-line bg-white p-3 text-xs text-ink-soft" data-testid="enquiry-deleted">This person deleted their account. Their name, contact details and message are hidden, and the enquiry can no longer be accepted or confirmed. You can still close or decline it.</p>}
                    {item.message && <p className="whitespace-pre-line">{item.message}</p>}
                    <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                      {item.phone && <div><dt className="text-ink-muted">Phone</dt><dd className="font-semibold">{item.phone}</dd></div>}
                      {item.email && <div><dt className="text-ink-muted">Email</dt><dd className="font-semibold break-all">{item.email}</dd></div>}
                      {item.people && <div><dt className="text-ink-muted">People</dt><dd className="font-semibold">{item.people}</dd></div>}
                      {item.startDate && <div><dt className="text-ink-muted">Dates</dt><dd className="font-semibold">{item.startDate.slice(0, 10)}{item.endDate ? ` → ${item.endDate.slice(0, 10)}` : ''}</dd></div>}
                      {Object.entries(item.details ?? {}).map(([key, value]) => <div key={key}><dt className="text-ink-muted">{key}</dt><dd className="font-semibold">{String(value)}</dd></div>)}
                    </dl>
                    <div className="flex flex-wrap gap-2">
                      {item.phone && <a className={btn.green} target="_blank" rel="noreferrer" href={`https://wa.me/${item.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Hello ${item.name}, ${team ? `this is Enhakkore replying to your enquiry ${item.reference}.` : `about your enquiry ${item.reference} on Enhakkore for ${item.subjectTitle}.`}`)}`}>Reply on WhatsApp</a>}
                      {item.phone && <a className={btn.secondary} href={`tel:${item.phone.replace(/\s/g, '')}`}>Call</a>}
                      {item.email && <a className={btn.secondary} href={`mailto:${item.email}?subject=${encodeURIComponent(`Your Enhakkore enquiry ${item.reference}`)}`}>Email</a>}
                    </div>
                    {team && !item.accountDeleted && (item.notifyStatus === 'FAILED' || item.notifyStatus === 'NOT_CONFIGURED') && (
                      <div className="rounded-lg border border-[#d4b07a] bg-[#fbf6ec] p-3 text-xs text-ink-soft">
                        The team was not notified automatically{item.notifyError ? ` (${item.notifyError})` : ''}. The enquiry is safe here — follow it up from this screen.
                        <button className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-[#ddd] bg-white px-3 text-xs font-semibold text-[#0b0e16] hover:border-[#0b0e16] ml-2" onClick={() => retry(item.id)}>Try the automatic notice again</button>
                      </div>
                    )}
                    {team && PENDING.includes(item.status) && (
                      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-white p-3">
                        <span className="text-xs font-semibold text-ink-soft">Decision:</span>
                        {!item.accountDeleted && <button className={btn.green} onClick={() => decide(item, 'accept')}>{['ROOM', 'TABLE', 'VENUE', 'PLACE'].includes(item.type) ? 'Accept — confirmed with the business' : 'Accept request'}</button>}
                        <button className={btn.secondary} onClick={() => decide(item, 'decline')}>Decline…</button>
                        <span className="w-full text-xs text-ink-muted">The member sees it move from Pending to Processed in My Booking Requests and gets a notification. If a colleague decides first, you will be told.</span>
                      </div>
                    )}
                    {team && <><div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-ink-muted">Mark as:</span>
                      {enquiryStatusesFor(item.type).filter((value) => !item.accountDeleted || !ACCEPTED.includes(value)).map((value) => (
                        <button
                          key={value}
                          className={`chip ${item.status === value ? 'chip-active' : ''}`}
                          onClick={async () => {
                            if (value === 'CONFIRMED' && ['ROOM', 'TABLE', 'VENUE'].includes(item.type) && !(await askConfirm('Mark as Confirmed only after the hotel, restaurant or venue has confirmed it to you. The customer will be told it is confirmed and receive a pass. Continue?'))) return;
                            void update(item.id, { status: value });
                          }}
                        >
                          {enquiryStatusLabel(item.type, value)}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-ink-muted">Members who sent this while signed in see the new status in their account and get a notification.</p>
                    <textarea defaultValue={item.internalNotes ?? ''} placeholder="Internal notes (only the team sees these)" className="field" onBlur={(event) => event.target.value !== (item.internalNotes ?? '') && update(item.id, { internalNotes: event.target.value })} /></>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </AdminShell>
  );
}
