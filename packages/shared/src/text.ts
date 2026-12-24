/**
 * Shortening text that people write (Repair 3, D-3).
 *
 * `text.slice(0, n)` counts UTF-16 units, so it can cut an emoji in half and
 * leave a lone surrogate. PostgreSQL refuses such text, so the save failed
 * ("something went wrong") and stories, reports and notifications were lost.
 * Cutting on whole code points is not enough either: a family emoji, a flag, a
 * skin tone, a keycap or a letter with a combining accent is several code
 * points that read as one character, and cutting inside it leaves a broken or
 * different character.
 *
 * shortenText cuts only between whole characters as a reader sees them
 * (grapheme clusters, Unicode UAX #29). The result is never longer than `max`
 * UTF-16 units, the same limit the old `.slice(0, max)` kept, so database
 * column sizes and screen layouts are unchanged.
 */

type Segmenter = { segment(input: string): Iterable<{ segment: string }> };

let segmenter: Segmenter | null | undefined;
function graphemeSegmenter(): Segmenter | null {
  if (segmenter !== undefined) return segmenter;
  const Ctor = (Intl as unknown as { Segmenter?: new (locale?: string, options?: { granularity: 'grapheme' }) => Segmenter }).Segmenter;
  segmenter = Ctor ? new Ctor(undefined, { granularity: 'grapheme' }) : null;
  return segmenter;
}

/** Marks that always belong to the character before them (used only when Intl.Segmenter is missing). */
const JOINS_PREVIOUS = /^[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe00-\ufe0f\ufe20-\ufe2f\u200d\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}\u{e0100}-\u{e01ef}]/u;

/** Fallback for runtimes without Intl.Segmenter: whole code points, keeping joiners, marks, tones and tags with their character. */
function roughGraphemes(text: string): string[] {
  const out: string[] = [];
  let joinNext = false;
  let regional = 0;
  for (const point of text) {
    const isRegional = /^[\u{1f1e6}-\u{1f1ff}]$/u.test(point);
    if (out.length && (joinNext || JOINS_PREVIOUS.test(point) || (isRegional && regional % 2 === 1))) out[out.length - 1] += point;
    else out.push(point);
    joinNext = point === '\u200d';
    regional = isRegional ? regional + 1 : 0;
  }
  return out;
}

/** The characters of a text as a reader sees them. */
export function graphemes(text: string): string[] {
  const seg = graphemeSegmenter();
  return seg ? Array.from(seg.segment(text), (part) => part.segment) : roughGraphemes(text);
}

/**
 * The longest start of `text` that is at most `max` UTF-16 units long and
 * ends on a whole character. With `ellipsis`, "…" is added when something was
 * cut (and counted inside `max`).
 */
export function shortenText(text: string | null | undefined, max: number, options: { ellipsis?: boolean } = {}): string {
  const value = text ?? '';
  if (value.length <= max) return value;
  const limit = Math.max(0, options.ellipsis ? max - 1 : max);
  let out = '';
  for (const part of graphemes(value)) {
    if (out.length + part.length > limit) break;
    out += part;
  }
  return options.ellipsis ? `${out}…` : out;
}

/**
 * Replaces any lone surrogate (half an emoji, left by an older cut elsewhere)
 * with U+FFFD, so the text can always be stored. Used at the shared places
 * where text is written (audit entries, notifications, activity lines, push).
 */
export function wellFormedText(text: string): string {
  return text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');
}
