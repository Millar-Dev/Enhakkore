/**
 * "Confirm your email" before money, hosting and voting (owner decision 2B).
 *
 * The API refuses those actions with 403 `email_unconfirmed` until the account's
 * address is confirmed, before anything is written. `api.ts` then asks the mounted
 * sheet (EmailConfirmSheetHost) to take the 6-digit code over the same screen and,
 * once confirmed, repeats the same request once. Requests refused at the same
 * moment share one sheet.
 */

type Asker = () => Promise<boolean>;
let asker: Asker | null = null;
let pending: Promise<boolean> | null = null;

/** Registered by EmailConfirmSheetHost while it is mounted. */
export function registerEmailConfirmAsker(fn: Asker | null) {
  asker = fn;
}

/** Shows the sheet; true once the address is confirmed, false if cancelled or no sheet is mounted. */
export function askEmailConfirm(): Promise<boolean> {
  if (typeof window === 'undefined' || !asker) return Promise.resolve(false);
  if (!pending) {
    pending = asker().finally(() => {
      pending = null;
    });
  }
  return pending;
}
