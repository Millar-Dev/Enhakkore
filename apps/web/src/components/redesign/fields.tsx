'use client';

import { liveSearch } from '@enhakkore/design-tokens/redesign';
import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { Dots, Icon, cx, type RedesignIcon } from './base';
import { IconButton } from './button';
import { Row, RowList } from './rows';
import { Sheet } from './sheet';

interface FieldWords { label: string; hint?: string; error?: string; optional?: string }

/** Label on top, box, then one line of help or one error. The error is tied to the box and read out. */
function Field({ label, hint, error, optional, children }: FieldWords & { children: (a: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode }) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className={cx('en-field', error && 'en-field-bad')}>
      <label htmlFor={id}>{label}{optional && <span> {optional}</span>}</label>
      {children({ id, 'aria-describedby': note ? `${id}-note` : undefined, 'aria-invalid': error ? true : undefined })}
      <p id={`${id}-note`} className="en-field-note" aria-live="polite" hidden={!note}>{error && <Icon name="circle-alert" size={17} />}{note}</p>
    </div>
  );
}

export type TextFieldProps = FieldWords & { icon?: RedesignIcon; showLabel?: string; hideLabel?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, 'id'>;

/** `type="password"` gets a show and hide button by itself. */
export function TextField({ label, hint, error, optional, icon, showLabel = 'Show password', hideLabel = 'Hide password', type = 'text', className, ...rest }: TextFieldProps) {
  const [shown, setShown] = useState(false);
  const secret = type === 'password';
  return (
    <Field {...{ label, hint, error, optional }}>
      {(tie) => (
        <span className="en-box">
          {icon && <Icon name={icon} size={20} />}
          <input {...tie} type={secret && shown ? 'text' : type} className={className} {...rest} />
          {secret && <IconButton icon={shown ? 'eye-off' : 'eye'} label={shown ? hideLabel : showLabel} onClick={() => setShown(!shown)} />}
        </span>
      )}
    </Field>
  );
}

/** Grows with the text. With `maxLength` it says how much room is left near the end. */
export function TextArea({ label, hint, error, optional, value, maxLength, rows = 3, left = (n: number) => `${n} characters left`, ...rest }: FieldWords & { value: string; left?: (n: number) => string } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'value'>) {
  const room = maxLength ? maxLength - value.length : Infinity;
  return (
    <Field {...{ label, error, optional }} hint={room <= Math.max(20, (maxLength ?? 0) * 0.1) ? left(room) : hint}>
      {(tie) => <span className="en-box en-box-area" data-text={`${value}\n`}><textarea {...tie} rows={rows} value={value} maxLength={maxLength} {...rest} /></span>}
    </Field>
  );
}

/**
 * Search as you type. `onSearch` runs after a short pause, at once on Enter, and
 * gets a signal that is aborted when a newer search starts.
 */
export function SearchField({ label, value, onChange, onSearch, busy, clearLabel = 'Clear search', placeholder = label }: { label: string; value: string; onChange: (text: string) => void; onSearch: (text: string, signal: AbortSignal) => void; busy?: boolean; clearLabel?: string; placeholder?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const run = useRef(onSearch);
  run.current = onSearch;
  const [live] = useState(() => liveSearch((q, signal) => run.current(q, signal)));
  useEffect(() => () => live.stop(), [live]);
  const change = (text: string) => { onChange(text); live.type(text); };
  return (
    <form role="search" className="en-search" onSubmit={(e) => { e.preventDefault(); live.now(value); }}>
      <span className="en-box">
        <Icon name="search" size={20} />
        <input ref={input} type="search" aria-label={label} placeholder={placeholder} value={value} onChange={(e) => change(e.target.value)} autoComplete="off" enterKeyHint="search" />
        {busy && <Dots label="Searching" />}
        {value && <IconButton icon="circle-x" label={clearLabel} onClick={() => { change(''); input.current?.focus(); }} />}
      </span>
    </form>
  );
}

/** On or off, applied at once. The whole row is the target. */
export function Switch({ label, hint, on, onChange, disabled }: { label: string; hint?: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <label className="en-switch">
      <span className="en-switch-words"><span>{label}</span>{hint && <small id={id}>{hint}</small>}</span>
      <input type="checkbox" role="switch" className="en-only-read" checked={on} disabled={disabled} aria-describedby={hint ? id : undefined} onChange={(e) => onChange(e.target.checked)} />
      <span className="en-switch-track" aria-hidden="true"><i /></span>
    </label>
  );
}

/** Small whole numbers, such as seats. The arrow keys work too. */
export function Stepper({ label, hint, value, onChange, min = 0, max = 99, less, more }: { label: string; hint?: string; value: number; onChange: (n: number) => void; min?: number; max?: number; less: string; more: string }) {
  const go = (n: number) => onChange(Math.max(min, Math.min(max, n)));
  return (
    <div className="en-stepper" role="group" aria-label={label}>
      <span className="en-switch-words"><span>{label}</span>{hint && <small>{hint}</small>}</span>
      <IconButton icon="minus" label={less} aria-disabled={value <= min || undefined} onClick={() => go(value - 1)} />
      <output aria-live="polite">{value}</output>
      <IconButton icon="plus" label={more} aria-disabled={value >= max || undefined} onClick={() => go(value + 1)} />
    </div>
  );
}

export interface Option<K extends string> { key: K; label: string; detail?: string; icon?: RedesignIcon }

/** One choice from a list, picked in a sheet instead of a browser drop-down. */
export function PickField<K extends string>({ label, hint, error, optional, value, options, onChange, placeholder, icon }: FieldWords & { value: K | null; options: readonly Option<K>[]; onChange: (key: K) => void; placeholder: string; icon?: RedesignIcon }) {
  const [open, setOpen] = useState(false);
  const chosen = options.find((o) => o.key === value);
  return (
    <>
      <Field {...{ label, hint, error, optional }}>
        {(tie) => (
          <button type="button" {...tie} aria-label={`${label}: ${chosen?.label ?? placeholder}`} aria-haspopup="dialog" aria-expanded={open} className="en-box en-pick" onClick={() => setOpen(true)}>
            {icon && <Icon name={icon} size={20} />}
            <span className={chosen ? undefined : 'en-pick-none'}>{chosen?.label ?? placeholder}</span>
            <Icon name="chevron-down" size={18} />
          </button>
        )}
      </Field>
      <Sheet open={open} onClose={() => setOpen(false)} title={label}>
        <RowList label={label}>
          {options.map((o) => <Row key={o.key} icon={o.icon} title={o.label} detail={o.detail} chosen={o.key === value} onPress={() => { onChange(o.key); setOpen(false); }} />)}
        </RowList>
      </Sheet>
    </>
  );
}
