import { writeFileSync } from 'node:fs';
import { themesCss } from '../src/themes-css';

const out = new URL('../../../apps/web/src/app/themes.css', import.meta.url);
writeFileSync(out, themesCss());
console.log(`Wrote ${out.pathname}`);
