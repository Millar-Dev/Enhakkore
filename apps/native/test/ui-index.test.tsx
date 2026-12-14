/*
 * The design system as a whole (src/ui), after Stage 2 brought its pieces together.
 *
 * - The barrel (src/ui/index.ts) offers every module, so screens import from '@/ui' alone.
 * - Every name it offers is really there at run time (a require cycle would leave some undefined).
 * - Nothing inside src/ui imports the barrel back, or a feature.
 * - No colours typed into the design system: they come from the token package.
 * - Icons and fonts are imported one at a time (a barrel import bundles the whole family).
 * - Nothing animates for ever (battery): every repeat has an end.
 * - The parts work together under the providers the root layout mounts.
 * - Text inputs may shrink, so the controls beside them stay inside the field on the web too.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import fs from 'fs';
import path from 'path';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { initI18n } from '@/core/i18n';
import * as ui from '@/ui';
import {
  Button,
  ConfirmProvider,
  FilterChips,
  MediaCard,
  Screen,
  ScreenHeader,
  SearchField,
  SectionHeader,
  TextField,
  ThemeProvider,
  ToastProvider,
  useConfirm,
  useToast,
} from '@/ui';

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

const ROOT = path.resolve(__dirname, '..');
const UI = path.join(ROOT, 'src', 'ui');

/** Modules the barrel leaves out on purpose (src/ui/index.ts says why); icons/names reaches screens through Icon. */
const NOT_IN_BARREL = ['CrashScreen', 'fonts', 'TabIcons', 'index', 'icons/registry', 'icons/names'];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (/\.(tsx?|jsx?)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** A module's name as the barrel imports it: src/ui/icons/WhatsAppIcon.tsx -> 'icons/WhatsAppIcon'. */
const moduleName = (file: string) => path.relative(UI, file).replace(/\\/g, '/').replace(/\.(tsx?|jsx?)$/, '');
const read = (file: string) => fs.readFileSync(file, 'utf8');
const relative = (file: string) => path.relative(ROOT, file).replace(/\\/g, '/');

const uiFiles = sourceFiles(UI);
const appFiles = [...sourceFiles(path.join(ROOT, 'app')), ...sourceFiles(path.join(ROOT, 'src'))];

describe('the barrel', () => {
  const barrel = read(path.join(UI, 'index.ts'));

  test('offers every design-system module, apart from the few left out on purpose', () => {
    const missing = uiFiles
      .map(moduleName)
      .filter((name) => !NOT_IN_BARREL.includes(name))
      .filter((name) => !barrel.includes(`from './${name}'`));
    expect(missing).toEqual([]);
  });

  test('every name it offers is defined when the app runs', () => {
    const names = Object.keys(ui);
    expect(names.length).toBeGreaterThan(80);
    const undefinedNames = names.filter((name) => (ui as Record<string, unknown>)[name] === undefined);
    expect(undefinedNames).toEqual([]);
    // Taps back from the phone come as one namespace, so bare names like `success` never clash.
    expect(Object.keys(ui.haptics).sort()).toEqual(['impactLight', 'selection', 'success', 'warning']);
    // The skeleton's shapes hang off Skeleton too: <Skeleton.Card />.
    expect(ui.Skeleton.Card).toBe(ui.SkeletonCard);
  });

  test('nothing inside src/ui imports the barrel back or reaches into a feature', () => {
    const intoBarrel = /(?:from\s+|import\(|require\()\s*['"](?:@\/ui(?:\/index)?|\.{1,2}(?:\/index)?)['"]/;
    const intoFeature = /['"]@\/features\//;
    const offenders = uiFiles
      .filter((file) => moduleName(file) !== 'index')
      .filter((file) => intoBarrel.test(read(file)) || intoFeature.test(read(file)))
      .map(relative);
    expect(offenders).toEqual([]);
  });
});

describe('house rules the whole app keeps', () => {
  test('no colour is typed into the design system (CrashScreen keeps its own, so it works when all else fails)', () => {
    const hex = /(['"`])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\1/;
    // A typed rgb()/rgba() starts with a digit; ImageScrim rebuilds token colours with a template, which is fine.
    const rgb = /\brgba?\(\s*\d/;
    const offenders = uiFiles
      .filter((file) => moduleName(file) !== 'CrashScreen')
      .filter((file) => hex.test(read(file)) || rgb.test(read(file)))
      .map(relative);
    expect(offenders).toEqual([]);
  });

  test('icons and fonts are imported one at a time, never a whole family', () => {
    const wholeFamily = /(?:from\s+|import\(|require\()\s*['"](?:lucide-react-native|@expo-google-fonts\/[a-z0-9-]+)['"]/;
    expect(appFiles.filter((file) => wholeFamily.test(read(file))).map(relative)).toEqual([]);
  });

  test('nothing animates for ever: no loops or intervals, and every withRepeat has an end', () => {
    const problems: string[] = [];
    for (const file of appFiles) {
      const source = read(file);
      const where = relative(file);
      if (/\bAnimated\.loop\(/.test(source)) problems.push(`${where}: Animated.loop`);
      // Timers that are not animations live in features (Nearby shares a location on one); the design system and layouts have none.
      const inChrome = where.startsWith('src/ui/') || where.startsWith('app/');
      if (inChrome && /\bsetInterval\(/.test(source)) problems.push(`${where}: setInterval`);
      for (const match of source.matchAll(/\bwithRepeat\(/g)) {
        const reps = repeatCount(source, match.index + match[0].length - 1);
        if (!(reps > 0 && Number.isFinite(reps))) problems.push(`${where}: withRepeat without a fixed, positive count`);
      }
    }
    expect(problems).toEqual([]);
  });
});

/**
 * How many times a withRepeat call repeats, from its second argument: a number, or a const
 * set to a number in the same file. Reanimated repeats for ever on 0 or less, and its default is 2.
 * NaN when it cannot tell (a negative number, Infinity, or a value worked out at run time).
 */
function repeatCount(source: string, open: number): number {
  const args: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
      if (depth === 0) {
        args.push(source.slice(start, i).trim());
        break;
      }
    } else if (ch === ',' && depth === 1) {
      args.push(source.slice(start, i).trim());
      start = i + 1;
    }
  }
  const count = args[1];
  if (count === undefined || count === '') return 2;
  if (/^\d+$/.test(count)) return Number(count);
  if (/^[A-Za-z_$][\w$]*$/.test(count)) {
    const constant = new RegExp(`\\bconst\\s+${count}\\s*=\\s*(\\d+)\\s*;`).exec(source);
    if (constant) return Number(constant[1]);
  }
  return Number.NaN;
}

describe('the parts together', () => {
  beforeAll(() => {
    initI18n('en');
  });
  afterEach(() => jest.useRealTimers());

  /** A small screen built only from '@/ui', under the providers app/_layout.tsx mounts, in the same order. */
  function Demo() {
    const toast = useToast();
    const confirm = useConfirm();
    const [category, setCategory] = useState<'all' | 'food'>('all');
    const leave = async () => {
      if (await confirm({ title: 'Leave the group?', confirmLabel: 'Leave', destructive: true })) {
        toast.show({ message: 'You left the group', tone: 'success' });
      }
    };
    return (
      <Screen header={<ScreenHeader variant="large" title="Explore" subtitle="Places near you" account={false} testID="header" />} testID="screen">
        <SectionHeader title="Featured" testID="section" />
        <FilterChips
          label="Categories"
          items={[
            { key: 'all', label: 'All' },
            { key: 'food', label: 'Food & Drink' },
          ]}
          selected={category}
          onSelect={setCategory}
          testID="chips"
        />
        <MediaCard title="Arusha Escape" subtitle="Arusha, Tanzania" onPress={() => undefined} width={320} testID="card" />
        <Button label="Leave group" onPress={leave} testID="leave" />
      </Screen>
    );
  }

  test('a screen made from the barrel renders, and confirm and toast work under the root providers', async () => {
    jest.useFakeTimers();
    await render(
      <ThemeProvider>
        <ToastProvider>
          <ConfirmProvider>
            <Demo />
          </ConfirmProvider>
        </ToastProvider>
      </ThemeProvider>,
    );

    expect(screen.getByTestId('header-title')).toHaveTextContent('Explore');
    expect(screen.getByTestId('section-title')).toHaveTextContent('Featured');
    expect(screen.getByTestId('card')).toBeTruthy();

    // One chip at a time: a tab list whose chosen chip follows the press.
    expect(screen.getByTestId('chips-all')).toBeSelected();
    await fireEvent.press(screen.getByTestId('chips-food'));
    expect(screen.getByTestId('chips-food')).toBeSelected();
    expect(screen.getByTestId('chips-all')).not.toBeSelected();

    // The button asks first (ConfirmProvider), then says it is done (ToastProvider).
    await fireEvent.press(screen.getByTestId('leave'));
    expect(screen.getByTestId('confirm-dialog')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('confirm-ok'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(400);
    });
    // (A regex: the success icon draws a glyph of its own in front of the words.)
    expect(screen.getByTestId('toast')).toHaveTextContent(/You left the group/);
  });

  test('text inputs may shrink, so "Show password" and the clear button stay inside their fields', async () => {
    // On the web an <input> keeps about 20 characters of width unless told it may shrink; at 360
    // points that pushed the sign-in screen's "Show password" past the field's edge.
    await render(
      <ThemeProvider>
        <TextField label="Password" secret showLabel="Show password" hideLabel="Hide password" testID="password" />
        <SearchField value="Arusha" onChangeText={() => undefined} placeholder="Search" testID="search" />
      </ThemeProvider>,
    );
    for (const testID of ['password', 'search']) {
      expect(StyleSheet.flatten(screen.getByTestId(testID).props.style)).toMatchObject({ flex: 1, minWidth: 0 });
    }
  });
});
