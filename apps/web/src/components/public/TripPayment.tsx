'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatMoney } from '@enhakkore/shared';
import { CopyButton } from '@/components/public/Actions';
import { ApiError, api } from '@/lib/api';
import { uploadFile } from '@/lib/upload';
import { Badge, type DsBadgeTone } from '@/components/ds/Badge';
import { buttonClass } from '@/components/ds/Button';
import { DsIcon } from '@/components/ds/icons';
import { CheckLine, ChoiceCard, ChoiceChip, Field, TextInput } from '@/components/ds/FormControls';
import { cx } from '@/components/ui';

interface Summary { total: number; deposit: number | null; balanceAfterDeposit: number | null; paid: number; outstanding: number; depositOutstanding: number | null; currency: string }
interface PaymentData {
  reference: string;
  status: string;
  paymentStatus: string;
  paymentStatusLabel: string;
  summary: Summary;
  currencies: { code: string; available: boolean; rate: number; note: string }[];
  mobileMoney: { available: boolean; provider: string; note: string | null };
  methods: { name: string; kind: string; provider: string | null; accountName: string | null; accountNumber: string | null; instructions: string | null; referenceFormat: string | null; currencies: string[] }[];
  receipts: { reference: string; amount: number; currency: string; methodName: string; transactionRef: string | null; status: string; reviewNote: string | null; createdAt: string }[];
}

const RECEIPT_LABEL: Record<string, string> = { SUBMITTED: 'Receipt submitted', UNDER_VERIFICATION: 'Under verification', APPROVED: 'Payment approved', REJECTED: 'Payment rejected' };
const RECEIPT_TONE: Record<string, DsBadgeTone> = { SUBMITTED: 'sky', UNDER_VERIFICATION: 'warning', APPROVED: 'success', REJECTED: 'danger' };
const money = (amount: number, currency: string) => formatMoney({ amount, currency });

/**
 * Paying for a trip place: deposit and balance, the payment currency, and the
 * two ways to pay. Automatic mobile money is offered only when a real gateway
 * is connected; otherwise the traveller pays by an authorised method and
 * uploads the receipt, which the team verifies before anything is confirmed.
 *
 * Redesign: the same request, fields, values and rules; drop-downs became
 * tap-to-pick chips and cards, and the file picker a drop zone.
 */
export function TripPayment({ reference, onChanged }: { reference: string; onChanged?: () => void }) {
  const [data, setData] = useState<PaymentData | null>(null);
  const [method, setMethod] = useState<'mobile' | 'receipt'>('receipt');
  const [currency, setCurrency] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [file, setFile] = useState<{ assetId: string; format: string; name: string } | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    const next = await api.get<PaymentData>(`/community/applications/${reference}/payment`);
    setData(next);
    setCurrency((value) => value || next.summary.currency);
  }, [reference]);
  useEffect(() => {
    void load().catch(() => setData(null));
  }, [load]);

  if (!data) return null;
  const { summary } = data;
  const closed = !['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'].includes(data.status);
  const suggested = summary.depositOutstanding && summary.depositOutstanding > 0 ? summary.depositOutstanding : summary.outstanding;
  const pending = data.receipts.some((receipt) => receipt.status === 'SUBMITTED' || receipt.status === 'UNDER_VERIFICATION');
  const paidShare = summary.total > 0 ? Math.min(100, Math.round((summary.paid / summary.total) * 100)) : 0;
  const statusTone: DsBadgeTone = data.paymentStatus === 'APPROVED' ? 'success' : data.paymentStatus === 'REJECTED' ? 'danger' : 'warning';

  return (
    <section className="rounded-ds-lg bg-ds-surface-raised p-5 shadow-ds-1 md:p-6" aria-labelledby="pay-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="pay-heading" className="text-[1.125rem] font-bold text-ds-ink">Payment</h2>
        <Badge tone={statusTone}>{data.paymentStatusLabel}</Badge>
      </div>

      <div className="mt-4">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[0.8125rem] text-ds-ink-muted">Remaining balance</span>
          <span className="text-[1.5rem] font-bold tracking-[-0.01em] text-ds-ink">{money(summary.outstanding, summary.currency)}</span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ds-surface-sunken" role="img" aria-label={`Verified so far: ${money(summary.paid, summary.currency)} of ${money(summary.total, summary.currency)}`}>
          <div className="h-full rounded-full bg-ds-success" style={{ width: `${paidShare}%` }} />
        </div>
      </div>
      <dl className="mt-4 grid gap-2 text-[0.875rem]">
        <div className="flex justify-between gap-3"><dt className="text-ds-ink-muted">Trip price</dt><dd className="shrink-0 whitespace-nowrap text-right font-semibold text-ds-ink">{money(summary.total, summary.currency)}</dd></div>
        {summary.deposit !== null && (
          <>
            <div className="flex justify-between gap-3"><dt className="text-ds-ink-muted">Booking deposit (part of the price)</dt><dd className="shrink-0 whitespace-nowrap text-right font-semibold text-ds-ink">{money(summary.deposit, summary.currency)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-ds-ink-muted">Balance after the deposit</dt><dd className="shrink-0 whitespace-nowrap text-right font-semibold text-ds-ink">{money(summary.balanceAfterDeposit ?? 0, summary.currency)}</dd></div>
          </>
        )}
        <div className="flex justify-between gap-3 border-t border-ds-line pt-2"><dt className="text-ds-ink-muted">Verified so far</dt><dd className="shrink-0 whitespace-nowrap text-right font-semibold text-ds-success">{money(summary.paid, summary.currency)}</dd></div>
      </dl>
      {summary.deposit !== null && <p className="mt-2 text-[0.75rem] leading-relaxed text-ds-ink-muted">The deposit is deducted from the trip price — it is not an extra charge. Your place is confirmed once the deposit is verified.</p>}

      {!closed && summary.outstanding > 0 && (
        <div className="mt-6 grid gap-5 border-t border-ds-line pt-5">
          <div className="grid gap-1.5">
            <span className="text-[0.8125rem] font-semibold text-ds-ink">Payment currency</span>
            <div role="radiogroup" aria-label="Payment currency" className="flex flex-wrap gap-2">
              {data.currencies.map((item) => (
                <ChoiceChip key={item.code} name="currency" value={item.code} checked={currency === item.code} disabled={!item.available} onChange={() => setCurrency(item.code)}>
                  {item.code}{item.available ? '' : ' — not available yet'}
                </ChoiceChip>
              ))}
            </div>
            <span className="text-[0.75rem] text-ds-ink-muted">{data.currencies.find((item) => item.code === currency)?.note}</span>
          </div>

          <div role="radiogroup" aria-label="How would you like to pay?" className="grid gap-2">
            <span className="text-[0.8125rem] font-semibold text-ds-ink">How would you like to pay?</span>
            <ChoiceCard
              name="method"
              checked={method === 'mobile'}
              disabled={!data.mobileMoney.available}
              onChange={() => setMethod('mobile')}
              title="Mobile money (prompt on your phone)"
              description={data.mobileMoney.available ? 'You approve the payment on your phone. Your booking updates when the provider confirms it.' : data.mobileMoney.note}
            />
            <ChoiceCard
              name="method"
              checked={method === 'receipt'}
              onChange={() => setMethod('receipt')}
              title="Pay & upload receipt"
              description="Pay with your mobile-money app or bank using the details below, then upload the receipt for verification."
            />
          </div>

          {method === 'receipt' && (
            <form
              className="grid gap-4"
              onSubmit={async (event) => {
                event.preventDefault();
                if (busy || uploading) return;
                const form = new FormData(event.currentTarget);
                setBusy(true);
                setMessage(null);
                try {
                  await api.post(`/community/applications/${reference}/receipts`, {
                    amount: Number(form.get('amount')),
                    methodName: String(form.get('methodName')),
                    payerPhone: String(form.get('payerPhone') ?? ''),
                    transactionRef: String(form.get('transactionRef') ?? ''),
                    fileAssetId: file?.assetId ?? '',
                    fileFormat: file?.format ?? '',
                    acceptedTerms: form.get('terms') === 'on',
                  });
                  setMessage({ tone: 'ok', text: 'Receipt submitted. The team will check that the money arrived — your place is confirmed only after they approve it. You will get a notification.' });
                  setFile(null);
                  (event.target as HTMLFormElement).reset();
                  await load();
                  onChanged?.();
                } catch (caught) {
                  setMessage({ tone: 'error', text: caught instanceof ApiError ? Object.values(caught.fields)[0] ?? caught.message : 'Could not submit. Check your connection.' });
                } finally {
                  setBusy(false);
                }
              }}
            >
              {data.methods.length === 0 ? (
                <p className="rounded-ds-md bg-ds-surface-sunken p-3.5 text-[0.8125rem] leading-relaxed text-ds-ink-muted">The team has not published payment details yet. Please wait for them to contact you.</p>
              ) : (
                <div className="grid gap-2">
                  {data.methods.map((item) => (
                    <div key={item.name} className="rounded-ds-md bg-ds-surface-sunken p-3.5 text-[0.875rem]">
                      <p className="text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted">{item.name}</p>
                      {item.accountNumber && <p className="mt-1 flex flex-wrap items-center justify-between gap-2 font-mono text-[1rem] font-bold text-ds-ink">{item.accountNumber} <CopyButton value={item.accountNumber} /></p>}
                      {item.accountName && <p className="text-ds-ink-muted">Name: {item.accountName}</p>}
                      {item.instructions && <p className="mt-1 whitespace-pre-line text-[0.75rem] text-ds-ink-muted">{item.instructions}</p>}
                    </div>
                  ))}
                  <p className="text-[0.75rem] text-ds-ink-muted">Use your booking reference <strong className="font-mono text-ds-ink">{reference}</strong> as the payment reference where possible.</p>
                </div>
              )}

              <Field label={`Amount paid (${summary.currency})`}>
                <TextInput name="amount" type="number" inputMode="numeric" min={1} required defaultValue={suggested} />
              </Field>
              <div className="grid gap-1.5">
                <span className="text-[0.8125rem] font-semibold text-ds-ink">Paid with</span>
                <div role="radiogroup" aria-label="Paid with" aria-required className="flex flex-wrap gap-2">
                  {data.methods.map((item, index) => <ChoiceChip key={item.name} name="methodName" value={item.name} required defaultChecked={index === 0}>{item.name}</ChoiceChip>)}
                  <ChoiceChip name="methodName" value="Other" required>Other</ChoiceChip>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Transaction ID" hint="From your payment message."><TextInput name="transactionRef" maxLength={120} /></Field>
                <Field label="Phone number you paid from"><TextInput name="payerPhone" type="tel" maxLength={30} autoComplete="tel" /></Field>
              </div>

              <div className="grid gap-1.5">
                <span className="text-[0.8125rem] font-semibold text-ds-ink" id="receipt-file-label">Receipt screenshot or PDF</span>
                <label
                  className={cx(
                    'flex cursor-pointer items-center gap-3 rounded-ds-md border-2 border-dashed p-4 transition-colors',
                    file ? 'border-ds-success bg-ds-success-soft/60' : 'border-ds-line-strong hover:border-ds-primary hover:bg-ds-primary-soft/40',
                    'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ds-focus',
                  )}
                >
                  <span aria-hidden className={cx('inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full', file ? 'bg-ds-success text-white' : 'bg-ds-surface-sunken text-ds-ink-muted')}>
                    {file ? <DsIcon.check size={20} strokeWidth={2.4} /> : <DsIcon.image size={20} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.875rem] font-semibold text-ds-ink">{uploading ? 'Uploading…' : file ? `Attached: ${file.name}` : 'Choose a photo or PDF'}</span>
                    <span className="block text-[0.75rem] text-ds-ink-muted">Kept private: only you and the team who verify payments can open it.</span>
                  </span>
                  <input
                    type="file"
                    aria-labelledby="receipt-file-label"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    className="sr-only"
                    onChange={async (event) => {
                      const chosen = event.target.files?.[0];
                      if (!chosen) return;
                      setUploading(true);
                      setMessage(null);
                      try {
                        const stored = await uploadFile('PAYMENT_RECEIPT', chosen);
                        setFile({ assetId: stored.assetId, format: stored.format, name: chosen.name });
                      } catch (caught) {
                        setMessage({ tone: 'error', text: caught instanceof ApiError ? caught.message : 'The file could not be uploaded.' });
                      } finally {
                        setUploading(false);
                      }
                    }}
                  />
                </label>
              </div>
              <CheckLine name="terms" required>I have read the trip’s booking and cancellation terms. I understand my place is confirmed only after the team verifies this payment.</CheckLine>
              {pending && <p className="text-[0.75rem] text-ds-ink-muted">You already have a receipt waiting to be checked. Send another only for a separate payment.</p>}
              <button disabled={busy || uploading} className={buttonClass({ size: 'lg', full: true })}>{busy ? 'Submitting…' : 'Submit receipt for verification'}</button>
            </form>
          )}

          {method === 'mobile' && data.mobileMoney.available && <p className="rounded-ds-md bg-ds-surface-sunken p-3.5 text-[0.8125rem] text-ds-ink-muted">Mobile-money prompts are not offered yet.</p>}
        </div>
      )}

      {message && <p role="status" className={cx('mt-4 rounded-ds-md p-3.5 text-[0.8125rem] leading-relaxed', message.tone === 'ok' ? 'bg-ds-success-soft text-ds-success' : 'bg-ds-danger-soft text-ds-danger')}>{message.text}</p>}

      {data.receipts.length > 0 && (
        <div className="mt-6">
          <p className="text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted">Your receipts</p>
          <ul className="mt-2 divide-y divide-ds-line text-[0.875rem]">
            {data.receipts.map((receipt) => (
              <li key={receipt.reference} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 text-ds-ink"><span className="font-mono text-[0.75rem] text-ds-ink-muted">{receipt.reference}</span><span className="block font-semibold">{money(receipt.amount, receipt.currency)} · {receipt.methodName}</span></span>
                  <Badge tone={RECEIPT_TONE[receipt.status] ?? 'neutral'}>{RECEIPT_LABEL[receipt.status] ?? receipt.status}</Badge>
                </div>
                {receipt.reviewNote && <p className="mt-1 text-[0.75rem] text-ds-danger">{receipt.reviewNote}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
