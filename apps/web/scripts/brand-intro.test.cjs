/**
 * Section 4 (hydration investigation follow-up): the brand intro must not start over when React rebuilds the
 * page after a hydration failure. React then wipes every attribute on <html>, so the old "data-intro=off"
 * marker was lost and the intro played again, even for visitors who prefer reduced motion.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.resolve(__dirname, '..', 'src');
const read = (p) => fs.readFileSync(path.join(SRC, p), 'utf8');
const env = (over = {}) => ({ decision: { play: true, at: 0 }, attribute: null, pathname: '/', reducedMotion: false, ...over });

test('the intro checks reduced motion, admin pages and "already seen" itself, without the <html> attribute', async () => {
  const { introAllowed } = await import('../src/lib/brandIntro.ts');
  assert.equal(introAllowed(env()), true, 'first visit with normal motion plays');
  assert.equal(introAllowed(env({ reducedMotion: true })), false, 'reduced motion never plays, even with the attribute gone');
  assert.equal(introAllowed(env({ pathname: '/admin' })), false);
  assert.equal(introAllowed(env({ pathname: '/admin/moderation' })), false);
  assert.equal(introAllowed(env({ pathname: '/administer' })), true, 'only the control centre is excluded');
  assert.equal(introAllowed(env({ decision: { play: false, at: 0 } })), false, 'already seen this session');
  assert.equal(introAllowed(env({ decision: undefined, attribute: 'off' })), false, 'falls back to the attribute');
  assert.equal(introAllowed(env({ decision: undefined })), true);
});

test('after a rebuild the intro never starts over: it fades if still running, otherwise stays away', async () => {
  const { introAfterRebuild, INTRO_TOTAL_MS } = await import('../src/lib/brandIntro.ts');
  assert.equal(introAfterRebuild(env(), 800), 'fade');
  assert.equal(introAfterRebuild(env(), INTRO_TOTAL_MS + 1), 'none');
  assert.equal(introAfterRebuild(env({ reducedMotion: true }), 800), 'none');
  assert.equal(introAfterRebuild(env({ pathname: '/admin' }), 800), 'none');
  assert.equal(introAfterRebuild(env({ decision: { play: false, at: 0 } }), 800), 'none');
  assert.equal(introAfterRebuild(env({ decision: undefined }), 800), 'none', 'no boot decision: do not guess, stay away');
});

test('BrandIntro keeps its decision on window, uses the shared checks and knows when it is rebuilt', () => {
  const text = read('components/site/BrandIntro.tsx');
  assert.match(text, /window\.__enhIntro=\{play:p,at:performance\.now\(\)\}/, 'boot script keeps its decision on window');
  assert.match(text, /introAllowed\(environment\(\)\)/);
  assert.match(text, /useSyncExternalStore\(noSubscription, \(\) => false, \(\) => true\)/, 'tells hydration from a rebuild');
  assert.match(text, /introAfterRebuild\(/);
  assert.doesNotMatch(text, /getAttribute\('data-intro'\) === 'off'\) \{ setGone/, 'no longer trusts the <html> attribute alone');
});

test('CSS hides the intro for reduced motion on its own, whatever happens to the <html> attribute', () => {
  const css = read('app/globals.css');
  assert.match(css, /html\[data-intro='off'\] \.enh-intro \{ display: none; \}/, 'first-paint rule kept');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.enh-intro \{ display: none; \} \}/);
});

test('footer link keys are unique within each group, and every destination is unchanged', async () => {
  const { FOOTER_COLUMNS, footerLinkKey } = await import('../src/components/site/footerLinks.ts');
  for (const column of FOOTER_COLUMNS) {
    const keys = column.links.map(footerLinkKey);
    assert.equal(new Set(keys).size, keys.length, `duplicate key in ${column.title}: ${keys}`);
  }
  assert.deepEqual(FOOTER_COLUMNS.map((c) => c.title), ['Explore', 'Community', 'Impact', 'Support']);
  assert.deepEqual(FOOTER_COLUMNS[0].links.map((l) => [l.label, l.href]), [
    ['Experiences', '/experiences'], ['Travel & trips', '/travel'], ['Discover places', '/experiences'],
    ['Food & dining', '/experiences?section=FOOD'], ['Destinations', '/destinations'],
  ]);
  const footer = read('components/site/Footer.tsx');
  assert.equal((footer.match(/<li key=\{footerLinkKey\(link\)\}>/g) || []).length, 2, 'both layouts use the unique key');
  assert.doesNotMatch(footer, /<li key=\{link\.href\}>/);
});

test('ThemeSync puts the saved theme back before the browser paints (no flash after a hydration rebuild)', () => {
  const text = read('components/site/ThemeSync.tsx');
  assert.match(text, /useLayoutEffect\(\(\) => followTheme\(\), \[\]\)/);
  assert.doesNotMatch(text, /useEffect\(\(\) => followTheme\(\), \[\]\)/, 'after the paint leaves one frame in the default theme');
});
