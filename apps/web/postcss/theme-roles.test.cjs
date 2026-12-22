/** The step that gives every website colour a role. Its promise: with no theme values, the page looks exactly as written. */
const test = require('node:test');
const assert = require('node:assert/strict');
const postcss = require('postcss');
const themeRoles = require('./theme-roles.cjs');

const run = async (css) => (await postcss([themeRoles()]).process(css, { from: '/site/src/app/globals.css' })).css;
/** What the browser uses when no theme has set any value: every fallback. */
const plain = (css) => {
  const inner = /var\(--(?!color-)[\w-]+,\s*((?:[^()]|\([^()]*\))*)\)/;
  while (inner.test(css)) css = css.replace(inner, '$1');
  return css;
};
const value = (css, prop) => new RegExp(`(?:^|[{;\\s])${prop}:\\s*([^;}]+)`).exec(css)?.[1].trim();

test('each colour gets a role and keeps the original as its fallback', async () => {
  for (const [prop, colour] of [['color', '#5d6474'], ['color', '#0b0e16'], ['background-color', '#fff'], ['background-color', '#07090f'], ['background-color', '#d4b07a'], ['border-color', '#e9e4da']]) {
    const css = await run(`.x { ${prop}: ${colour}; }`);
    const got = css.split('.x')[css.split('.x').length - 1];
    assert.match(value(got, prop), /^var\(--[\w-]+, /, `${prop} ${colour} has a role`);
    assert.equal(value(plain(got), prop), colour);
  }
});

test('colours written with a strength are found too, also in the form the production build uses', async () => {
  for (const colour of ['rgba(7, 9, 15, 0.6)', '#07090f99', 'oklab(14.0404% -.000373021 -.0138282 / .6)']) {
    const got = value(await run(`.x { --tw-gradient-from: ${colour}; }`), '--tw-gradient-from');
    assert.match(got, /var\(--n0, rgb\(7 9 15\)\)/, colour);
    assert.match(got, /60(\.\d+)?%/, colour);
  }
});

test('a dark block turns the words on it light, without beating the page’s own text colour', async () => {
  const css = await run('.band-dark { background: #07090f; }');
  assert.match(css, /--t-ink: var\(--d-ink\)/);
  // The rule for inherited words sits in a low layer, so `text-white` still wins.
  assert.match(css, /@layer components\s*{\s*:where\(\.band-dark\)\s*{\s*color: var\(--t-ink, inherit\)/);
  const layered = await run('@layer utilities { .bg-x { background-color: #07090f; } }');
  assert.match(layered, /^@layer components\s*{\s*:where\(\.bg-x\)/, 'from inside a layer too');
  const wide = await run('@layer utilities { @media (min-width: 48rem) { .bg-x { background-color: #07090f; } } }');
  assert.match(wide, /^@layer components\s*{\s*@media \(min-width: 48rem\)\s*{\s*:where\(\.bg-x\)/, 'and only at its own screen size');
});

test('red and green keep their meaning', async () => {
  assert.match(await run('.x { color: #b42318; }'), /var\(--t-bad, #b42318\)/);
  assert.match(await run('.x { color: #1a6340; }'), /var\(--t-ok, #1a6340\)/);
});

test('other colours, and files that are not the site’s stylesheet, are left alone', async () => {
  const brand = '.wa { background-color: #25d366; }';
  assert.equal(await run(brand), brand);
  const map = '.map { color: #0b0e16; }';
  assert.equal((await postcss([themeRoles()]).process(map, { from: '/site/node_modules/maplibre.css' })).css, map);
});
