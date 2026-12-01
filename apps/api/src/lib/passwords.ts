import bcrypt from 'bcryptjs';

/**
 * bcrypt work factor for passwords. 10 is OWASP's recommended minimum and keeps
 * sign-in quick on the small hosting CPU (each extra step doubles the time).
 * Older hashes made at 12 still verify, and are re-saved at this cost after a
 * successful sign-in.
 */
export const PASSWORD_COST = 10;

export const hashPassword = (password: string) => bcrypt.hash(password, PASSWORD_COST);

/** True when a stored hash was made at a different cost and should be re-saved. */
export function needsRehash(hash: string) {
  const cost = Number(/^\$2[aby]\$(\d{2})\$/.exec(hash)?.[1] ?? PASSWORD_COST);
  return cost !== PASSWORD_COST;
}
