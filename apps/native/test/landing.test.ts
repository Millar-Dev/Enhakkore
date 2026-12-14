import { accessFor, landingFor, type Access, type Landing } from '@/core/session/landing';

/** The group each landing belongs to. */
const groupOf: Record<Landing, keyof Access> = { '/(auth)': 'auth', '/onboarding': 'onboarding', '/(tabs)': 'members' };

const states = [
  { name: 'signed out', signedIn: false, onboarding: false },
  { name: 'new account, interests step not done', signedIn: true, onboarding: true },
  { name: 'member', signedIn: true, onboarding: false },
];

describe('landing', () => {
  it('sends each sign-in state to its own screen', () => {
    expect(landingFor(false, false)).toBe('/(auth)');
    expect(landingFor(true, true)).toBe('/onboarding');
    expect(landingFor(true, false)).toBe('/(tabs)');
  });

  it.each(states)('$name: exactly one group is open and the landing is in it', ({ signedIn, onboarding }) => {
    const access = accessFor(signedIn, onboarding);
    expect(Object.values(access).filter(Boolean)).toHaveLength(1);
    // The crash: the landing was closed, so the redirect went somewhere else that bounced back.
    expect(access[groupOf[landingFor(signedIn, onboarding)]]).toBe(true);
  });

  it('a signed-out phone never sees the interests step, even if the flag says it is due', () => {
    expect(accessFor(false, true)).toEqual({ auth: true, onboarding: false, members: false });
    expect(landingFor(false, true)).toBe('/(auth)');
  });
});
