'use client';

import { useId, useState } from 'react';
import { currencyDef, formatMoney, moneyInputHelp, parseMoneyInput } from '@enhakkore/shared';

interface Props {
  /** Exactly what was typed. Read it with `parseMoneyInput(value, currency)`. */
  value: string;
  onChange: (text: string) => void;
  currency: string;
  /** Leave out when the field already sits inside a <label>. */
  label?: string;
  /** Said by the form or the server; takes the place of the field's own message. */
  error?: string | null;
  placeholder?: string;
  className?: string;
  required?: boolean;
  /** Nothing to pay is a real answer here (a free listing). */
  zeroOk?: boolean;
  testId?: string;
}

/** Some phones offer only the region's decimal separator on their number pad; where that is a comma, use the full keyboard. */
const dotOnNumberPad = () => (1.5).toLocaleString().includes('.');

/**
 * An amount of money, typed as people write it ("250", "250.50", "150,000").
 * A text box, not type="number", which silently drops separators and lets a
 * scroll change the value. Under it, the amount as it was understood; if it is
 * not clear, how to write it. The conversion to cents happens in one place
 * (`parseMoneyInput`), never in the form.
 */
export function MoneyInput({ value, onChange, currency, label, error, placeholder, className = 'field', required, zeroOk, testId }: Props) {
  const id = useId();
  const [left, setLeft] = useState(false);
  const typed = parseMoneyInput(value, currency);
  const problem = error ?? (left && !typed.ok && !(typed.problem === 'zero' && zeroOk) && (typed.problem !== 'empty' || required) ? moneyInputHelp(typed.problem, currency) : null);
  return (
    <div className="grid gap-1">
      {label && <label htmlFor={id} className="text-xs font-semibold">{label}</label>}
      <div className="flex items-center gap-2">
        <span className="shrink-0 rounded-lg bg-sand px-3 py-2.5 text-sm font-bold text-ink-muted" aria-hidden>{currency}</span>
        <input
          id={id}
          className={className}
          type="text"
          inputMode={currencyDef(currency).decimals === 0 ? 'numeric' : dotOnNumberPad() ? 'decimal' : 'text'}
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          required={required}
          onChange={(event) => { setLeft(false); onChange(event.target.value); }}
          onBlur={() => setLeft(true)}
          aria-invalid={!!problem}
          aria-describedby={`${id}-note`}
          data-testid={testId}
        />
      </div>
      <span id={`${id}-note`} aria-live="polite" className={`block min-h-4 text-xs ${problem ? 'font-semibold text-danger' : 'text-ink-muted'}`}>
        {problem ?? (typed.ok ? formatMoney({ amount: typed.minor, currency }) : '')}
      </span>
    </div>
  );
}
