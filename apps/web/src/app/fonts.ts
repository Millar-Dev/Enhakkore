import { Newsreader, Plus_Jakarta_Sans } from 'next/font/google';

/**
 * Website type (redesign): Plus Jakarta Sans for the interface, Newsreader —
 * an editorial serif with optical sizes — for the few headings that use it.
 * Both are variable fonts, so every weight comes from one file each.
 */
const sans = Plus_Jakarta_Sans({
  subsets: ['latin', 'latin-ext'],
  variable: '--font-ds-sans',
  display: 'swap',
});

const serif = Newsreader({
  subsets: ['latin', 'latin-ext'],
  variable: '--font-ds-serif',
  display: 'swap',
  style: ['normal', 'italic'],
  axes: ['opsz'],
});

/** Class names that define the two font variables; put them on <html>. */
export const fontVariables = `${sans.variable} ${serif.variable}`;
