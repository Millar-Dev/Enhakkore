import { THEME_INIT } from '@/lib/themeInit';

/**
 * Sets <html data-theme> before the first paint from the saved choice
 * (Light / Dark / System), so the page never flashes the wrong theme.
 */
export function ThemeScript() {
  return <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />;
}
