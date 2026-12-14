/**
 * Which screens are open for each sign-in state, and where a closed screen
 * sends the member. Used by the three protected groups in app/_layout.tsx.
 *
 * Exactly one group is open in every state, and the landing is always in that
 * group, so a redirect can never land on another closed screen.
 *
 * Without an explicit redirect, expo-router falls back to the first open route
 * it finds. For a new account (signed in, interests step not done) both the
 * tabs and the sign-in screens are closed, so that was the `open` link screen,
 * which sends the app to "/", which is closed: an endless redirect loop that
 * crashed the Android app after "Create account" and on every launch after.
 */

export interface Access {
  /** Sign-in, sign-up and password reset. */
  auth: boolean;
  /** The interests step after creating an account. */
  onboarding: boolean;
  /** The tabs and every members-only screen. */
  members: boolean;
}

/** Groups are named in full: "/" alone matches both (auth)/index and (tabs)/index. */
export type Landing = '/(auth)' | '/onboarding' | '/(tabs)';

export function accessFor(signedIn: boolean, onboarding: boolean): Access {
  return { auth: !signedIn, onboarding: signedIn && onboarding, members: signedIn && !onboarding };
}

export function landingFor(signedIn: boolean, onboarding: boolean): Landing {
  if (!signedIn) return '/(auth)';
  return onboarding ? '/onboarding' : '/(tabs)';
}
