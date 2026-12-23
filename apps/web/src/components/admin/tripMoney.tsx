'use client';

import { useCallback, useRef, useState } from 'react';
import { REFUND_DUE_STATE_LABELS, formatMoney, moneyInputHelp, moneyInputValue, parseMoneyInput, type RefundDueState } from '@enhakkore/shared';
import { ApiError } from '@/lib/api';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { input } from '@/components/ui/canvas';

/** Pieces shared by the staff sheets that change money or places on a trip booking. */

/** What the API sends with a booking that has (or had) money owed back on it. */
export interface RefundDueView {
  id: string;
  reference: string;
  currency: string;
  amountDue: number;
  amountRetained: number;
  amountRecorded: number;
  amountVerified: number;
  toSend: number;
  checking: number;
  returned: number;
  open: number;
  states: RefundDueState[];
  dueBy: string;
  resolvedAt: string | null;
}

export const sheetButton = 'h-12 w-full rounded-full bg-[#111521] text-[0.95rem] font-semibold text-white disabled:opacity-60';
export const day = (value: string) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

const TONE: Partial<Record<RefundDueState, string>> = {
  OVERDUE: 'bg-danger-soft text-danger',
  REJECTED: 'bg-danger-soft text-danger',
  RETURNED: 'bg-safari-50 text-safari-700',
  NOTHING_OWED: 'bg-sand text-ink-muted',
};

/** Where a debt stands: every label that applies, most urgent first. */
export function DueStates({ states }: { states: RefundDueState[] }) {
  return (
    <span className="flex flex-wrap gap-1" data-testid="due-states">
      {states.map((state) => <span key={state} className={`rounded-full px-2.5 py-1 text-xs font-bold ${TONE[state] ?? 'bg-warning/10 text-warning'}`}>{REFUND_DUE_STATE_LABELS[state]}</span>)}
    </span>
  );
}

/** Owed, waiting, returned, kept: each on its own line, so none can be mistaken for another. */
export function DueFigures({ due }: { due: RefundDueView }) {
  const money = (amount: number) => formatMoney({ amount, currency: due.currency });
  const rows: [string, number, boolean][] = [
    ['Still to send', due.toSend, true],
    ['Waiting for a second check', due.checking, due.checking > 0],
    ['Returned and checked', due.returned, due.returned > 0],
    ['Kept under the cancellation terms', due.amountRetained, due.amountRetained > 0],
  ];
  return (
    <dl className="grid gap-1 text-sm" data-testid="due-figures">
      {rows.filter(([, , shown]) => shown).map(([label, amount]) => (
        <div key={label} className="flex justify-between gap-3"><dt className="text-ink-soft">{label}</dt><dd className="font-bold text-ink">{money(amount)}</dd></div>
      ))}
    </dl>
  );
}

/** A typed amount in one currency, with its own message. */
export function useAmount(currency: string) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>();
  const typed = parseMoneyInput(text, currency);
  return {
    typed,
    set: (minor: number) => { setText(moneyInputValue(minor, currency)); setError(undefined); },
    fail: setError,
    help: () => (typed.ok ? undefined : moneyInputHelp(typed.problem, currency)),
    field: (label: string, testId: string) => <MoneyInput label={`${label} (${currency})`} value={text} onChange={(value) => { setText(value); setError(undefined); }} currency={currency} error={error} className={input} required testId={testId} />,
  };
}

/** Sends one form once at a time; keeps field messages apart from the message at the top. */
export function useSend() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const top = useRef<HTMLDivElement>(null);
  const clear = useCallback((...names: string[]) => setFields((now) => Object.fromEntries(Object.entries(now).filter(([name]) => !names.includes(name)))), []);
  const send = async (work: () => Promise<void>, onRefused?: (error: ApiError) => void) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (caught) {
      if (caught instanceof ApiError) {
        setFields(caught.fields);
        setProblem(Object.values(caught.fields)[0] ?? caught.message);
        onRefused?.(caught);
      } else setProblem('The connection dropped before the answer came back, so this may already be saved. Close this and check before you try again.');
      top.current?.scrollIntoView({ block: 'nearest' });
    } finally {
      setBusy(false);
    }
  };
  const node = <div ref={top}>{problem && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm text-danger" data-testid="sheet-problem">{problem}</p>}</div>;
  return { busy, send, node, fields, setFields, clear };
}
