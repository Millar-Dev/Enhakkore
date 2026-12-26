/**
 * "Confirm your email" before money, hosting and voting (owner decision 2B).
 *
 * The API refuses those actions with 403 `email_unconfirmed` before writing anything.
 * The API client (core/api.ts) then calls `askEmailConfirm`, which opens the sheet
 * (EmailConfirmSheetHost) over the current screen; once the code is accepted the client
 * sends the same request again by itself. One sheet is shared by requests refused together.
 */
type Asker = () => Promise<boolean>;
let asker: Asker | null = null;

/** Registered by EmailConfirmSheetHost while it is mounted. */
export function registerEmailConfirmAsker(fn: Asker | null) {
  asker = fn;
}

/** True once the address is confirmed; false when cancelled or no sheet is mounted. */
export function askEmailConfirm(): Promise<boolean> {
  return asker ? asker() : Promise.resolve(false);
}
