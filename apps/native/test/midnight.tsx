import { render as plain, renderHook as plainHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { buildTheme, ThemeProvider } from '../src/ui/theme';

/*
 * The kit's looks were agreed in Midnight Horizon, which is no longer the default
 * theme, so the tests that check exact colours ask for it by name. The other themes
 * are checked in colour-theme.test.tsx and in the token package's contrast tests.
 */
export const midnight = buildTheme('midnight-horizon', 'dark');

const InMidnight = ({ children }: { children: ReactNode }) => <ThemeProvider fixed={{ id: 'midnight-horizon', mode: 'dark' }}>{children}</ThemeProvider>;

export const render: typeof plain = ((ui: never, options?: object) => plain(ui, { wrapper: InMidnight, ...options })) as never;
export const renderHook: typeof plainHook = ((hook: never, options?: object) => plainHook(hook, { wrapper: InMidnight, ...options })) as never;
