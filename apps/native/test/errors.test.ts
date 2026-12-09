import { ApiError } from '@enhakkore/api-client';
import { errorMessage, fieldErrors } from '@/core/errors';
import { initI18n } from '@/core/i18n';
import { signInFailure } from '@/features/auth/signInFlow';

beforeAll(() => initI18n('en'));

describe('error messages', () => {
  it('translates known codes', () => {
    expect(errorMessage(new ApiError(0, 'network_unreachable', 'x'))).toMatch(/Can't reach Enhakkore/);
    expect(errorMessage(new ApiError(409, 'email_taken', 'server text'))).toMatch(/already exists/);
  });
  it('does not translate broad codes; shows the server message instead', () => {
    expect(errorMessage(new ApiError(401, 'error', 'Your session has ended.'))).toBe('Your session has ended.');
  });
  it('falls back to a generic line', () => {
    expect(errorMessage(new Error('boom'))).toMatch(/Something went wrong/);
  });
  it('exposes field errors', () => {
    expect(fieldErrors(new ApiError(400, 'validation_error', 'x', { email: 'Bad' }))).toEqual({ email: 'Bad' });
    expect(fieldErrors(new Error('x'))).toEqual({});
  });
});

describe('sign-in failures', () => {
  it('asks for the code the first time 2FA is required', () => {
    expect(signInFailure(new ApiError(401, 'two_factor_required', 'x'), false)).toEqual({ kind: 'needsCode' });
  });
  it('says the code is wrong once the code field is showing', () => {
    expect(signInFailure(new ApiError(401, 'two_factor_invalid', 'x'), true)).toMatchObject({ kind: 'error', message: expect.stringMatching(/code is not right/) });
  });
  it('treats other 401s as a wrong email or password', () => {
    expect(signInFailure(new ApiError(401, 'error', 'Invalid email or password'), false)).toMatchObject({ message: expect.stringMatching(/do not match/) });
  });
  it('explains rate limiting', () => {
    expect(signInFailure(new ApiError(429, 'rate_limited', 'x'), false)).toMatchObject({ message: expect.stringMatching(/Too many attempts/) });
  });
});
