import { ApiError } from '@enhakkore/api-client';
import { PAYMENT_SAFETY_LINE } from '@enhakkore/shared';
import { priceChange } from '@/features/happenings/listing';

/** Repair 4 part B, B5: when a ticket's price changed, the register sheet reads the new price from the API's refusal. */
describe('price changed while registering', () => {
  it('reads the new price from a price_changed refusal', () => {
    const error = new ApiError(409, 'price_changed', 'The price has changed.', undefined, { ticketId: 'tk1', price: 90000, currency: 'TZS' });
    expect(priceChange(error)).toEqual({ ticketId: 'tk1', price: 90000, currency: 'TZS' });
  });

  it('ignores every other refusal, and incomplete details', () => {
    expect(priceChange(new ApiError(409, 'sold_out', 'Not enough left.'))).toBeNull();
    expect(priceChange(new ApiError(409, 'price_changed', 'x', undefined, { ticketId: 'tk1' }))).toBeNull();
    expect(priceChange(new Error('offline'))).toBeNull();
    expect(priceChange(null)).toBeNull();
  });

  it('shows the approved English safety line, with no Swahili version', () => {
    expect(PAYMENT_SAFETY_LINE).toBe('Pay only with the payment details Enhakkore gives you after you register. Never send money to a number in a description or picture.');
  });
});
