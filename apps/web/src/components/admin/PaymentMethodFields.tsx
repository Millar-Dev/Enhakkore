'use client';

import { PAYMENT_RECORD_METHODS, PAYMENT_RECORD_METHOD_LABELS, REFUND_REFERENCE_METHODS, paymentEvidenceProblem } from '@enhakkore/shared';
import { Field, input, pill, textarea } from '@/components/ui/canvas';

/** What is missing before a payment that came in can be recorded, by field. */
export function evidenceOf(value: { method: string; reference: string; note: string }): Record<string, string> {
  const problem = paymentEvidenceProblem(value);
  return problem ? { [problem.field]: problem.message } : {};
}

/** How money came in and what proves it: a transaction reference, or for cash a written note. */
export function PaymentMethodFields({ method, reference, note, errors, onMethod, onReference, onNote, onTouched, testId }: {
  method: string; reference: string; note: string; errors: Record<string, string>;
  onMethod: (value: string) => void; onReference: (value: string) => void; onNote: (value: string) => void;
  onTouched: (...fields: string[]) => void; testId: string;
}) {
  const byReference = REFUND_REFERENCE_METHODS.includes(method);
  return (
    <>
      <div className="grid gap-1.5">
        <p className="text-[0.85rem] font-semibold text-[#0b0e16]" id={`${testId}-method`}>How was it paid?</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby={`${testId}-method`}>
          {PAYMENT_RECORD_METHODS.map((value) => <button key={value} type="button" role="radio" aria-checked={method === value} onClick={() => { onMethod(value); onTouched('method', 'reference', 'transactionRef', 'note'); }} className={pill(method === value)} data-testid={`${testId}-method-${value}`}>{PAYMENT_RECORD_METHOD_LABELS[value]}</button>)}
        </div>
        {errors.method && <span className="text-[0.78rem] font-semibold text-[#b42318]">{errors.method}</span>}
      </div>
      {method && byReference && <Field label="Transaction reference" hint="From the payment message or the bank statement." error={errors.reference ?? errors.transactionRef}><input className={input} value={reference} onChange={(event) => { onReference(event.target.value); onTouched('reference', 'transactionRef'); }} maxLength={120} autoCapitalize="characters" autoComplete="off" spellCheck={false} data-testid={`${testId}-reference`} /></Field>}
      {method && <Field label={byReference ? 'Note (optional)' : 'Who paid, who received it and where'} error={errors.note}><textarea className={textarea} value={note} onChange={(event) => { onNote(event.target.value); onTouched('note'); }} maxLength={500} data-testid={`${testId}-note`} /></Field>}
    </>
  );
}
