import { contrast, isHex } from './contrast';

/** The light palette values the guard checks against (see globals.css). */
const INK = '#15171f';
const PORCELAIN = '#f7f4ef';
const WHITE = '#ffffff';
const AA = 4.5;

export interface BrandOverrideResult {
  /** CSS declarations for :root, or '' when nothing applies. */
  css: string;
  /** Why each colour was or was not applied (for the design reference page). */
  notes: string[];
}

/**
 * The control centre's optional brand colours (Settings → Brand: primaryColor,
 * accentColor), made safe for the redesign:
 *
 * - They only re-tint the LEGACY tokens that older pages still use
 *   (`--color-acacia-600` for primary actions and links, `--color-clay-400`
 *   for the accent fill). The new semantic tokens (`--ds-*`) used by the
 *   navigation, the shared primitives and redesigned pages are never touched,
 *   so the new palette cannot be replaced from the admin.
 * - Each colour is applied only if it keeps WCAG AA text contrast:
 *   primary needs ≥ 4.5:1 for white text on it AND as link text on porcelain;
 *   accent needs ≥ 4.5:1 for ink text on it (it is a fill). Otherwise it is
 *   ignored and the design system's own colour stays.
 */
export function brandOverride(primaryColor: unknown, accentColor: unknown): BrandOverrideResult {
  // Navy & gold (site-wide): the legacy tokens now follow the theme, and their
  // fills carry navy type in both the navy and the ivory variant, so a colour
  // checked against white text would no longer be safe. Nothing is re-tinted;
  // the notes still say what the guard would have decided.
  return { css: '', notes: [NAVY_NOTE, ...legacyDecision(primaryColor, accentColor).notes] };
}

const NAVY_NOTE = 'Navy & gold is the site palette: brand colours from Settings are not applied (they were checked for the old light palette only).';

function legacyDecision(primaryColor: unknown, accentColor: unknown): BrandOverrideResult {
  const decl: string[] = [];
  const notes: string[] = [];
  if (isHex(primaryColor)) {
    const onWhite = contrast(WHITE, primaryColor);
    const asText = contrast(primaryColor, PORCELAIN);
    if (onWhite >= AA && asText >= AA) {
      decl.push(`--color-acacia-600:${primaryColor};`);
      notes.push(`primaryColor ${primaryColor} applied to legacy primary (white text ${onWhite.toFixed(2)}:1, as text ${asText.toFixed(2)}:1).`);
    } else {
      notes.push(`primaryColor ${primaryColor} ignored: fails AA (white text ${onWhite.toFixed(2)}:1, as text ${asText.toFixed(2)}:1).`);
    }
  }
  if (isHex(accentColor)) {
    const inkOn = contrast(INK, accentColor);
    if (inkOn >= AA) {
      decl.push(`--color-clay-400:${accentColor};`);
      notes.push(`accentColor ${accentColor} applied to legacy accent fill (ink text ${inkOn.toFixed(2)}:1).`);
    } else {
      notes.push(`accentColor ${accentColor} ignored: ink text on it is ${inkOn.toFixed(2)}:1 (< 4.5).`);
    }
  }
  return { css: decl.join(''), notes };
}
