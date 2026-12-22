import { writeFileSync } from 'node:fs';
import { redesignCss } from '../src/redesign/css';

const out = new URL('../../../apps/web/src/app/redesign.css', import.meta.url);
writeFileSync(out, redesignCss());
console.log(`Wrote ${out.pathname}`);
