/*
 * A ratchet on colours written straight into screens.
 *
 * Colours belong in the design tokens (packages/design-tokens) and reach screens
 * through useTheme().colors. A hex or rgb() typed into a screen ignores the theme,
 * so this test counts them in apps/native/app and apps/native/src, leaving out
 * src/ui (the design system itself). The counts may go down, never up.
 *
 * What counts: a hex colour of 3, 4, 6 or 8 digits inside matching quotes
 * ('#fff', "#080A10", `#080A10CC`) and every rgb( or rgba( call.
 *
 * Lowering the ceilings (do it whenever you remove some):
 *   1. npx jest test/colour-literals.test.ts --verbose --reporters=default
 *   2. The test names show the counts found now, e.g. "quoted hex colours: 96 (ceiling 115)".
 *      (Jest's --json output carries the same names.)
 *   3. Put those numbers in HEX_CEILING and RGB_CEILING below.
 * Never raise them: use a theme colour instead (a new role goes in the token package).
 */
import fs from 'fs';
import path from 'path';

/**
 * Measured on 2026-12-14 at the start of the Midnight Horizon redesign (Stage 2): 115 hex, 68 rgb/rgba.
 * Lowered at the end of Stage 2, when the sign-in screen moved onto theme colours: 115 hex, 65 rgb/rgba.
 * Lowered on 2026-12-22, when screens moved onto the roles of the four colour themes: 42 hex, 56 rgb/rgba.
 * What is left stands on photos and scrims, on dark panels, on QR codes or belongs to WhatsApp.
 */
const HEX_CEILING = 42;
const RGB_CEILING = 56;

const ROOT = path.resolve(__dirname, '..');
const SKIP = path.join(ROOT, 'src', 'ui');
const HEX = /(['"`])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\1/g;
const RGB = /\brgba?\(/g;

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (full !== SKIP) sourceFiles(full, out);
    } else if (/\.(tsx?|jsx?)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

interface Count {
  total: number;
  byFile: Array<[file: string, count: number]>;
}

function count(files: string[], pattern: RegExp): Count {
  const byFile: Count['byFile'] = [];
  for (const file of files) {
    const n = (fs.readFileSync(file, 'utf8').match(pattern) ?? []).length;
    if (n) byFile.push([path.relative(ROOT, file), n]);
  }
  byFile.sort((a, b) => b[1] - a[1]);
  return { total: byFile.reduce((sum, [, n]) => sum + n, 0), byFile };
}

function staysUnder(kind: string, found: Count, ceiling: number) {
  if (found.total <= ceiling) return;
  const where = found.byFile.map(([file, n]) => `  ${file}: ${n}`).join('\n');
  throw new Error(
    `${found.total} ${kind}, more than the ceiling of ${ceiling}. Use a theme colour (useTheme().colors) instead.\nBy file:\n${where}`,
  );
}

const files = [...sourceFiles(path.join(ROOT, 'app')), ...sourceFiles(path.join(ROOT, 'src'))];
const hex = count(files, HEX);
const rgb = count(files, RGB);

describe('colour literals in screens', () => {
  test('the scan reads the screens and leaves out the design system', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => f.startsWith(SKIP))).toBe(false);
    expect(files.some((f) => f.includes(`${path.sep}app${path.sep}`))).toBe(true);
  });

  test('what counts as a literal', () => {
    const sample = `a: '#fff', b: "#080A10", c: \`#00000080\`, d: 'rgba(0,0,0,0.5)', e: rgb(1,2,3) // issue #123, '#12345'`;
    expect(sample.match(HEX)).toEqual(["'#fff'", '"#080A10"', '`#00000080`']);
    expect(sample.match(RGB)).toHaveLength(2);
  });

  test(`quoted hex colours: ${hex.total} (ceiling ${HEX_CEILING})`, () => {
    staysUnder('quoted hex colours', hex, HEX_CEILING);
  });

  test(`rgb() and rgba() colours: ${rgb.total} (ceiling ${RGB_CEILING})`, () => {
    staysUnder('rgb()/rgba() colours', rgb, RGB_CEILING);
  });
});
