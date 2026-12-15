#!/usr/bin/env node
/**
 * Responsive screenshot harness for the website redesign.
 *
 * Captures named routes at the five review widths, in light and dark, at
 * deviceScaleFactor 2, and records console errors per page (e.g. React key
 * warnings). Uses the Playwright that is installed on the machine; it is not
 * a dependency of the app.
 *
 *   node apps/web/scripts/screenshots.cjs \
 *     --base http://localhost:3000 \
 *     --out ./shots \
 *     --routes "explore=/,experiences=/experiences,travel=/travel" \
 *     [--widths 360,390,768,1280,1440] [--themes light,dark] [--full] [--wait 1500]
 *
 * Files: <out>/<route>-<width>-<theme>.png, plus <out>/console.json.
 * The first-visit brand intro is skipped; the theme is set through the same
 * saved preference a visitor's toggle writes.
 */
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const VIEWPORTS = {
  360: { width: 360, height: 780 }, // Samsung Galaxy class
  390: { width: 390, height: 844 },
  768: { width: 768, height: 1024 },
  1280: { width: 1280, height: 800 },
  1440: { width: 1440, height: 900 },
};

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

async function main() {
  const base = String(arg('base', 'http://localhost:3000')).replace(/\/$/, '');
  const out = path.resolve(String(arg('out', './shots')));
  const routes = String(arg('routes', 'explore=/'))
    .split(',')
    // Split on the first "=" only, so routes may carry a query string (?tab=events).
    .map((pair) => { const i = pair.indexOf('='); return i < 0 ? [pair, '/'] : [pair.slice(0, i), pair.slice(i + 1)]; })
    .map(([name, route]) => ({ name: name.trim(), route: (route || '/').trim() }));
  const widths = String(arg('widths', '360,390,768,1280,1440')).split(',').map(Number);
  const themes = String(arg('themes', 'light,dark')).split(',');
  const full = arg('full', false) === true;
  const wait = Number(arg('wait', 1200));
  const scale = Number(arg('scale', 2));
  fs.mkdirSync(out, { recursive: true });

  const browser = await chromium.launch();
  const log = {};
  try {
    for (const theme of themes) {
      for (const width of widths) {
        const viewport = VIEWPORTS[width] ?? { width, height: Math.round(width * 1.6) };
        const context = await browser.newContext({ viewport, deviceScaleFactor: scale, isMobile: width < 768, hasTouch: width < 1024, colorScheme: theme === 'dark' ? 'dark' : 'light', reducedMotion: 'reduce' });
        await context.addInitScript((pref) => {
          try {
            localStorage.setItem('enh-theme', pref);
            sessionStorage.setItem('enh-intro', '1');
          } catch { /* ignore */ }
        }, theme);
        for (const { name, route } of routes) {
          const page = await context.newPage();
          const errors = [];
          page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 400)); });
          page.on('pageerror', (err) => errors.push(`pageerror: ${String(err).slice(0, 400)}`));
          try {
            await page.goto(`${base}${route}`, { waitUntil: 'load', timeout: 90000 });
            // Pages keep sockets and polling open, so "network idle" may never come: wait briefly for it, then move on.
            await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);
          } catch (error) {
            errors.push(`goto: ${String(error).slice(0, 200)}`);
          }
          await page.waitForTimeout(wait);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth).catch(() => null);
          const file = path.join(out, `${name}-${width}-${theme}.png`);
          await page.screenshot({ path: file, fullPage: full });
          log[`${name}-${width}-${theme}`] = { route, horizontalOverflowPx: overflow, errors };
          console.log(`${path.basename(file)}${overflow ? `  ⚠ overflow ${overflow}px` : ''}${errors.length ? `  ⚠ ${errors.length} console error(s)` : ''}`);
          await page.close();
        }
        await context.close();
      }
    }
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(out, 'console.json'), JSON.stringify(log, null, 2));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
