/**
 * Lets the website be drawn in more than one colour theme.
 *
 * The pages were written with fixed colours (`bg-[#07090f]`, `text-white`, …).
 * This build step reads the finished stylesheet and gives every one of those
 * colours a ROLE: page, card, words, line, accent and so on. A rule like
 *
 *     .text-\[\#5d6474\] { color: #5d6474 }
 * becomes
 *     .text-\[\#5d6474\] { color: var(--t-muted, #5d6474) }
 *
 * A theme (src/app/themes.css, made from packages/design-tokens) fills the roles in.
 * Champagne Night in light mode fills in nothing, so every rule falls back to
 * the colour it always had, and that theme looks exactly as before.
 *
 * GROUNDS. The same word colour cannot work on white and on black. So every rule
 * that paints a ground also says which words belong on it: a dark band sets the
 * roles to their on-dark values for everything inside it, a white card in that
 * band sets them back, and an accent button sets them to "on accent".
 *
 * Red and green keep their meaning in every theme (see `bad` and `ok`).
 *
 * New code can use roles directly: `text-[color:var(--t-ink,#0b0e16)]`.
 */

/** Everything that changes with the ground it is on. */
const ON_GROUND = ['ink', 'soft', 'muted', 'faint', 'acc', 'fill', 'on', 'white', 'line', 'line2', 'hair', 'dline', 'knock', 'ok', 'bad', 'warn', 'info', 'solid', 'son', 'pill', 'pon'];
const WORDS = ['ink', 'soft', 'muted', 'faint', 'acc', 'white', 'ok', 'bad', 'warn', 'info'];
const LINES = ['line', 'line2', 'hair', 'dline'];

/** Words and lines on a filled control: all in the one colour that reads on it. */
const allIn = (colour) => [['--d-acc', colour], ...WORDS.map((v) => [`--t-${v}`, colour]), ...LINES.map((v) => [`--t-${v}`, `color-mix(in srgb, ${colour} 35%, transparent)`])];
const GROUNDS = {
  /** A page, card or field: light in light mode, dark in dark mode. */
  l: ON_GROUND.map((v) => [`--t-${v}`, `var(--l-${v})`]),
  /** A band or panel that is dark in both modes. */
  d: ON_GROUND.map((v) => [`--t-${v}`, `var(--d-${v})`]),
  /** An accent fill. A button on it swaps the two colours. */
  a: [...allIn('var(--t-on)'), ['--t-solid', 'var(--t-on)'], ['--t-son', 'var(--t-fill)'], ['--t-pill', 'var(--t-on)'], ['--t-pon', 'var(--t-fill)']],
  /** Dark controls: they turn light on a dark page, or they would disappear. */
  s: allIn('var(--t-son)'),
  p: allIn('var(--t-pon)'),
  /** Red and green fills carry white words in every theme. */
  r: allIn('var(--r-on)'),
};

/** A dark fill is a control, not a panel, when it is round or a button. */
const CONTROL = ':where(button, a, label, span, summary, [role="tab"], [role="button"]):where([class*="rounded-full"], button:not([class*="rounded-2xl"], [class*="rounded-3xl"]))';
/** The site's main button colour (`acacia-600`) is a panel instead when it is on a plain block. */
const SOLID = ':where(button, a, label, span, summary, input, [class*="rounded-full"])';
/** A sand fill is the page itself, not a tint, when it is as tall as the screen. */
const PAGE = ':where([class*="min-h-screen"], [class*="min-h-dvh"], [class*="min-h-svh"], [class*="min-h-[100"], main, body)';

const hexRgb = (h) => {
  h = h.slice(1);
  if (h.length <= 4) h = [...h].map((c) => c + c).join('');
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
};

/** What a colour is, by eye: its family and how light it is. */
function look({ r, g, b }) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 510, d = max - min;
  const s = d === 0 ? 0 : d / (255 - Math.abs(max + min - 255));
  let h = 0;
  if (d) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  let family = 'other';
  if (d < 14 || s < 0.1) family = 'neutral';
  else if (h >= 24 && h < 58) family = l > 0.9 && d < 26 ? 'neutral' : 'gold'; // ivory and sand count as paper
  else if (h >= 200 && h < 250 && (s < 0.42 || l < 0.13)) family = 'neutral'; // night, slate and ink
  else if (h >= 80 && h < 175) family = 'green';
  else if (h < 24 || h >= 335) family = 'red';
  return { l, family };
}
const NAMED = {
  // Sand and stone edges, a little too yellow for the rule above.
  '#e9e4da': 'neutral', '#ebe5da': 'neutral', '#ece7de': 'neutral', '#ece6da': 'neutral', '#d8d0c2': 'neutral', '#ebe4d6': 'neutral', '#e6e0d4': 'neutral', '#efe9dd': 'neutral', '#f1ece2': 'neutral', '#f4efe6': 'neutral', '#cfc8ba': 'neutral', '#e1ddd5': 'neutral',
  // Warnings, not gold.
  '#fff4e0': 'amber', '#fff7e6': 'amber', '#fdf3e2': 'amber', '#fde68a': 'amber', '#fbbf24': 'amber', '#8a5a00': 'amber', '#92400e': 'amber', '#9a6700': 'amber', '#f3d9a6': 'amber', '#f3dcae': 'amber',
  // Pale green and red, too pale for the rule above.
  '#eaf5ef': 'green', '#eef7f1': 'green', '#e7f6ee': 'green', '#fff5f3': 'red', '#fff7f5': 'red', '#fdf0ee': 'red',
  // The football pitch behind Predictions is decoration, so it follows the theme; it does not mean "verified".
  '#1f8f3a': 'pitch', '#0b1d12': 'pitch', '#0c3a1b': 'pitch',
  // WhatsApp's own green.
  '#25d366': 'keep',
};

/** The role of one colour in one kind of place, and the ground it makes there. Null: leave it alone. */
function roleOf(kind, rgb, token) {
  const hex = `#${[rgb.r, rgb.g, rgb.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const { a } = rgb;
  let { l, family } = look(rgb);
  family = token?.startsWith('pitch') ? 'gold' : NAMED[hex] ?? family; // the sports pages' accent
  if (family === 'keep' || family === 'other') return null;
  const white = hex === '#ffffff', black = hex === '#000000';

  if (kind === 'text') {
    if (white) return { role: 't-white' };
    if (family === 'neutral') return { role: l > 0.86 ? 't-white' : l > 0.7 ? 't-soft' : l > 0.42 ? 't-faint' : l > 0.27 ? 't-muted' : l > 0.12 ? 't-soft' : 't-ink' };
    if (family === 'gold') return { role: l > 0.7 ? 'd-acc' : 't-acc' }; // pale gold only ever stands on dark
    if (family === 'green') return { role: l > 0.85 ? 't-white' : 't-ok' };
    if (family === 'red') return { role: l > 0.9 ? 't-white' : 't-bad' };
    if (family === 'amber') return { role: 't-warn' };
    return null;
  }

  if (kind === 'line') {
    if (white) return { role: a < 0.95 ? 't-white' : 't-knock' };
    if (black) return a <= 0.25 ? { role: 't-hair', whole: true } : null;
    if (family === 'neutral') return { role: l > 0.88 ? 't-line' : l > 0.5 ? 't-line2' : 't-dline' };
    if (family === 'gold') return { role: l > 0.8 ? 't-line2' : 't-acc' };
    if (family === 'green') return { role: 't-ok', soften: l > 0.75 };
    if (family === 'red') return { role: 't-bad', soften: l > 0.75 };
    if (family === 'amber') return { role: 't-warn', soften: l > 0.75 };
    return null;
  }

  if (kind === 'glow') return family === 'gold' ? { role: 'glow' } : null;

  // Grounds, and the stops of a gradient.
  if (white) return a >= 0.55 ? { role: 'surface', ground: 'l' } : { role: 't-white' };
  if (black) return a <= 0.15 ? { role: 't-ink' } : { role: null, ground: 'd' };
  if (family === 'neutral') {
    if (l > 0.93 || (l > 0.88 && /grad|stop/.test(kind))) return /grad|stop/.test(kind) ? { role: 'page', ground: 'l' } : { role: 'tint', ground: 'l', page: true };
    if (l > 0.88) return { role: 'tint', ground: 'l', page: true };
    if (l > 0.6) return { role: 'track', ground: 'l' };
    if (l > 0.42) return { role: 'mid', ground: 'r' };
    if (a <= 0.15) return { role: 't-ink' };
    const night = l < 0.05 ? 'n0' : l < 0.11 ? 'n1' : l < 0.2 ? 'n2' : 'n3';
    if (kind === 'ground' && a === 1) {
      if (token === 'acacia-600' || token === 'ink') return { role: night, ground: 'd', control: ['t-solid', 's', SOLID] };
      return { role: night, ground: 'd', control: token?.startsWith('acacia') ? ['t-solid', 's', CONTROL] : ['t-pill', 'p', CONTROL] };
    }
    return { role: night, ground: 'd' };
  }
  if (family === 'gold' && /grad|stop/.test(kind) && l < 0.35) return { role: 'n3', ground: 'd' }; // bronze in a night sky
  if (family === 'gold') return l > 0.86 && kind !== 'metal' ? { role: 'atint', ground: 'l' } : kind === 'stop' ? { role: 't-stop', ground: 'a' } : { role: 't-fill', ground: 'a' };
  if (family === 'pitch') return { role: l > 0.3 ? 'n2' : l > 0.12 ? 'n1' : 'n0', ground: 'd' };
  if (/^(green|red)$/.test(family) && /grad|stop/.test(kind) && l <= 0.41) return { role: 'n2', ground: 'd' }; // a cover without a photo
  if (family === 'green') return l > 0.85 ? { role: 'ok-tint', ground: 'l' } : { role: l < 0.4 ? 'ok-fill' : null, ground: 'r' };
  if (family === 'red') return l > 0.85 ? { role: 'bad-tint', ground: 'l' } : { role: 'bad-fill', ground: 'r' };
  if (family === 'amber') return l > 0.85 ? { role: 'warn-tint', ground: 'l' } : { role: null, ground: 'l' };
  return null;
}

const KIND = (prop) => {
  if (prop === 'background-color' || prop === 'background') return 'ground';
  if (prop === 'background-image' || /^--tw-gradient-(from|via|to)$/.test(prop)) return 'grad';
  if (/^(color|fill|stroke|text-decoration-color|caret-color|-webkit-text-fill-color)$/.test(prop)) return 'text';
  if (/^(border|outline)/.test(prop) || prop === '--tw-ring-color' || prop === '--tw-ring-offset-color') return 'line';
  if (prop === 'accent-color') return 'accent';
  if (/^(box-shadow|--tw-shadow|--tw-shadow-color)$/.test(prop)) return 'glow';
  return null;
};

const NUM = String.raw`-?[\d.]+(?:e-?\d+)?%?`;
const COLOUR = new RegExp(String.raw`var\(--color-([a-z0-9-]+)\)|#[0-9a-fA-F]{3,8}\b|rgba?\(\s*(${NUM})[\s,]+(${NUM})[\s,]+(${NUM})(?:\s*[,/]\s*(${NUM}))?\s*\)|oklab\(\s*(${NUM})\s+(${NUM})\s+(${NUM})\s*(?:/\s*(${NUM}))?\s*\)`, 'g');
/** The optimised production stylesheet writes a colour with a strength (`bg-black/60`) as oklab. */
function oklabRgb(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const [r, g, bl] = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))));
  return { r, g, b: bl };
}
/** `<colour> 70%` inside color-mix: how strong it is there. (In a gradient the same is a place, not a strength.) */
const MIXED = /^\s+([\d.]+)%/;
const part = (v) => (v == null ? 1 : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));

module.exports = (options = {}) => ({
  postcssPlugin: 'enhakkore-theme-roles',
  prepare(result) {
    const file = (result.opts.from ?? '').replace(/\\/g, '/');
    if (!/globals\.css($|\?)/.test(file) && !options.everyFile) return {};
    return {
      OnceExit(root, { AtRule, Declaration, Rule }) {
        /** What each token was at the start (`--color-ink: #0b0e16`), to know what a use of it means. */
        const tokens = new Map();
        root.walkDecls(/^--color-/, (d) => {
          const name = d.prop.slice(8);
          if (!tokens.has(name) && /^#[0-9a-fA-F]{3,8}$/.test(d.value.trim())) tokens.set(name, d.value.trim());
        });

        // A list first: rules added below must not be read again.
        const decls = [];
        root.walkDecls((d) => { decls.push(d); });
        for (const decl of decls) {
          let kind = KIND(decl.prop);
          if (!kind || decl.parent.type !== 'rule' && decl.parent.type !== 'atrule') continue;
          if (decl.parent.type === 'atrule' && /^(property|theme|font-face)$/.test(decl.parent.name)) continue;
          if (!/#|rgb|oklab|var\(--color-/.test(decl.value)) continue;
          if (kind === 'ground' && /gradient\(/.test(decl.value)) kind = 'grad';
          // A gold button: pale gold running into gold. All of it is the accent.
          const metal = kind === 'grad' && /#f6ecd6|#ecd9ae/.test(decl.value) && /#(d4b07a|b38a52|e3c891)(?![0-9a-f])/.test(decl.value);
          const focus = /^outline/.test(decl.prop);
          const isPageRule = decl.parent.type === 'rule' && /(^|,)\s*body\s*(,|$)/.test(decl.parent.selector);

          let ground = null, control = null, page = false, count = 0;
          const value = decl.value.replace(COLOUR, (text, token, r, g, b, alpha, okL, okA, okB, okAlpha, at) => {
            const known = token ? tokens.get(token) : null;
            if (token && !known) return text;
            const rgb = token ? hexRgb(known) : text[0] === '#' ? hexRgb(text) : okL ? { ...oklabRgb(part(okL), +okA, +okB), a: part(okAlpha) } : { r: Math.round(+r), g: Math.round(+g), b: Math.round(+b), a: part(alpha) };
            if ([rgb.r, rgb.g, rgb.b].some(Number.isNaN)) return text;
            const mixed = /color-mix\([^()]*$/.test(decl.value.slice(0, at)) ? MIXED.exec(decl.value.slice(at + text.length)) : null;
            const strength = mixed ? parseFloat(mixed[1]) / 100 : rgb.a;
            if (strength === 0) return text;
            count += 1;
            let found = kind === 'accent' ? { role: 't-fill' } : roleOf(/^--tw-gradient-(via|to)$/.test(decl.prop) ? 'stop' : metal ? 'metal' : kind, { ...rgb, a: strength }, token);
            if (!found) return text;
            if (focus && found.role === 't-dline') found = { role: 't-acc' };
            if (isPageRule && found.role === 'surface') found = { role: 'page' };
            // A faint tint, glow or scrim does not decide what the words on it are.
            if (strength >= (kind === 'grad' || /^[ar]$/.test(found.ground) ? 0.5 : 0.3)) ground ??= found.ground ?? null;
            control ??= found.control ?? null;
            page ||= !!found.page;
            if (!found.role) return text;
            // Written with its strength inside (rgba, #rrggbbaa): keep the strength, change the colour.
            if (!mixed && rgb.a < 1 && !found.whole) return `color-mix(in srgb, var(--${found.role}, rgb(${rgb.r} ${rgb.g} ${rgb.b})) ${+(rgb.a * 100).toFixed(2)}%, transparent)`;
            const role = found.soften ? `var(--${found.role}-line, ${text})` : `var(--${found.role}, ${text})`;
            return role;
          });
          if (!count) continue;
          if (value !== decl.value) decl.value = value;
          if (decl.parent.type !== 'rule' || (kind !== 'ground' && kind !== 'grad') || !ground) continue;
          // The middle and end of a gradient do not decide its ground; its start does.
          if (/^--tw-gradient-(via|to)$/.test(decl.prop)) continue;

          const rule = decl.parent;
          const set = (target, name) => { for (const [prop, v] of GROUNDS[name]) target.append(new Declaration({ prop, value: v })); };
          set(rule, ground);
          // Gold further along a gradient: a shade of the dark start, or the accent of an accent start.
          if (kind === 'grad') rule.append(new Declaration({ prop: '--t-stop', value: `var(--${ground === 'd' ? 'n3' : 't-fill'})` }));
          // Words that only inherit their colour would keep the one of the ground around this one.
          if (!/:(hover|focus|active|disabled)|::/.test(rule.selector)) {
            const words = new Rule({ selector: rule.selectors.map((s) => `:where(${s})`).join(', ') });
            words.append(new Declaration({ prop: 'color', value: 'var(--t-ink, inherit)' }));
            // It goes in the layer under the utilities: the page's own `text-white`, or a form field's colour, still wins.
            let block = words, top = rule;
            for (let up = rule.parent; up.type !== 'root'; up = up.parent) {
              if (up.type === 'atrule' && up.name !== 'layer') {
                const same = new AtRule({ name: up.name, params: up.params, nodes: [] });
                same.append(block);
                block = same;
              }
              top = up;
            }
            const low = new AtRule({ name: 'layer', params: 'components', nodes: [] });
            low.append(block);
            top.before(low);
          }
          const more = (where, paint, name) => {
            const extra = new Rule({ selector: rule.selectors.map((s) => (/::(before|after)/.test(s) ? s : withPart(s, where))).join(', ') });
            extra.append(new Declaration({ prop: decl.prop, value: paint, important: decl.important }));
            if (name) set(extra, name);
            rule.after(extra);
          };
          if (control && /^\.[^ ]*bg-|^\.[^ ]+$/.test(rule.selector)) more(control[2], decl.value.replace(/var\(--n\d/, `var(--${control[0]}`), control[1]);
          if (page && kind === 'ground' && /bg-/.test(rule.selector)) more(PAGE, decl.value.replace('var(--tint', 'var(--page'));
        }
      },
    };
  },
});
module.exports.postcss = true;
module.exports.ON_GROUND = ON_GROUND;

/** `.a:hover` with a further condition on the element itself: before any pseudo-class or -element. */
function withPart(selector, where) {
  let depth = 0;
  for (let i = selector.length - 1; i >= 0; i -= 1) {
    const c = selector[i];
    if (c === ')' && selector[i - 1] !== '\\') depth += 1;
    if (c === '(' && selector[i - 1] !== '\\') depth -= 1;
  }
  return depth === 0 ? `${selector}${where}` : selector;
}
