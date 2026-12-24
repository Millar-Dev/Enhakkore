import { PAYMENT_SAFETY_LINE } from '@enhakkore/shared';

/** The customer safety line (repair 4 B4), wherever someone registers, books or asks for a price. English only until a Swahili line is approved. */
export function PaymentSafety({ className = '' }: { className?: string }) {
  return (
    <p className={`rounded-xl bg-sand p-3 text-xs font-semibold leading-relaxed text-ink-soft ${className}`} data-testid="payment-safety">
      {PAYMENT_SAFETY_LINE}
    </p>
  );
}
