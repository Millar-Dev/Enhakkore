/** F1/F2 (final verification): the address used after sign-in must stay on this website. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('safeNext keeps paths on this site and refuses everything else', async () => {
  const { safeNext } = await import('../src/lib/safeNext.ts');
  assert.equal(safeNext('/account/trips', '/'), '/account/trips');
  assert.equal(safeNext('/welcome?x=1', '/'), '/welcome?x=1');
  for (const bad of [null, undefined, '', 'https://evil.example/', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/\tjavascript', 'evil']) {
    assert.equal(safeNext(bad, '/home'), '/home', String(bad));
  }
});

test('every sign-in and onboarding page sends members on through safeNext', () => {
  const dir = path.resolve(__dirname, '..', 'src', 'components', 'auth');
  for (const file of ['SignInForm.tsx', 'GetStarted.tsx', 'InterestsPicker.tsx']) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.match(text, /safeNext\(/, `${file} must use safeNext`);
    assert.doesNotMatch(text, /router\.(push|replace)\(next\b/, `${file} must not navigate to the raw next value`);
    assert.doesNotMatch(text, /startsWith\('\/\/'\)/, `${file} must not use its own weaker check`);
  }
});

test('the website lets its own pages use the camera (pass scanner) and microphone (voice notes)', () => {
  const config = fs.readFileSync(path.resolve(__dirname, '..', 'next.config.ts'), 'utf8');
  const policy = config.match(/Permissions-Policy', value: '([^']*)'/)?.[1] ?? '';
  assert.match(policy, /camera=\(self\)/);
  assert.match(policy, /microphone=\(self\)/);
});
