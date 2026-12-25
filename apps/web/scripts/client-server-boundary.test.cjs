/**
 * U-1 guard: a browser ('use client') file must not import a server component that is an async function
 * (such as PublicShell, which reads the site settings on the server). Inside a browser page such a component
 * re-runs on every render: the live recap page asked for /public/site thousands of times and never showed
 * the recap, and Gaming Nearby had the same fault.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.resolve(__dirname, '..', 'src');
const isClient = (text) => /^\s*(['"])use client\1/.test(text.replace(/^(\s*\/\/.*\n|\s*\/\*[\s\S]*?\*\/)*/, ''));

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?)$/.test(e.name)) out.push(p);
  }
  return out;
}

function resolve(from, spec) {
  let base;
  if (spec.startsWith('@/')) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const c of [base, `${base}.tsx`, `${base}.ts`, `${base}.jsx`, `${base}.js`, path.join(base, 'index.tsx'), path.join(base, 'index.ts')]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

/** Names of async server components a file exports (only files without 'use client'). */
function asyncServerExports(file) {
  const text = fs.readFileSync(file, 'utf8');
  if (isClient(text)) return [];
  return [...text.matchAll(/export\s+(?:default\s+)?async\s+function\s+([A-Z]\w*)/g)].map((m) => m[1]);
}

function offenders() {
  const found = [];
  for (const file of walk(SRC)) {
    const text = fs.readFileSync(file, 'utf8');
    if (!isClient(text)) continue;
    for (const m of text.matchAll(/import\s+(?!type\b)([^;]*?)\s+from\s+['"]([^'"]+)['"]/g)) {
      const target = resolve(file, m[2]);
      if (!target) continue;
      const servers = asyncServerExports(target);
      if (!servers.length) continue;
      const names = m[1].replace(/[{}]/g, ' ').split(/[\s,]+/).filter(Boolean).map((n) => n.split(/\s+as\s+/)[0]);
      const hit = servers.filter((s) => names.includes(s) || /^[A-Z]/.test(m[1].trim()));
      if (hit.length) found.push(`${path.relative(SRC, file)} imports ${hit.join(', ')} from ${m[2]}`);
    }
  }
  return found;
}

test('the guard knows PublicShell is an async server component', () => {
  assert.ok(asyncServerExports(path.join(SRC, 'components/layout/PublicShell.tsx')).includes('PublicShell'));
});

test('no browser file imports an async server component', () => {
  assert.deepEqual(offenders(), []);
});
