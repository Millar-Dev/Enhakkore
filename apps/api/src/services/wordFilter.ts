/**
 * Word filter for the Content Moderation Control Centre.
 *
 * A word-based first filter, nothing more: it finds listed words and phrases
 * in a post, including the usual disguises, and reports which ones it found.
 * It does not understand context, sarcasm, coded threats or images, and must
 * never be described as if it did. Deciding what happens to a post (publish or
 * hold) is the caller's job; this module only reads text.
 *
 * Pure code: no database, no network, no clock. The caller loads the library
 * and the category switches, compiles them once, and scans many posts.
 *
 * How a post is read:
 *  1. It is split into words, remembering where each word sits in the
 *     original text so a match can be highlighted exactly.
 *  2. Each word is folded: Unicode compatibility forms (fullwidth and
 *     "mathematical" letters), case, accents, hidden and zero-width
 *     characters, apostrophes, look-alike Cyrillic/Greek letters, and number
 *     or symbol substitutions (sh1t, $hit, @ss) are all reduced to plain
 *     letters. Numbers on their own ("455", "$100") are left alone.
 *  3. Stretched letters are tried both ways (fuuuck -> fuck, asssss -> ass).
 *     Only runs of three or more count, because Swahili spells many ordinary
 *     words with doubled vowels ("kuuma" is not "kuma").
 *  4. Letters spelled out one by one (f u c k, f.u.c.k) and words broken by
 *     punctuation without spaces (fu.ck, sh-it) are also tried joined up.
 *  5. Starred-out words (f**k, sh*t) are compared letter by letter with
 *     listed words of the same length.
 *
 * Words entered by administrators are never turned into regular expressions:
 * they are folded the same way and compared as plain strings, so no entry can
 * slow the server down or match more than it says.
 *
 * The work grows in step with the length of the post, never with its square:
 * a 20,000-character post of stretched or spelled-out letters is read in tens
 * of milliseconds (tests/m1-word-filter.test.ts keeps it that way).
 */
import type { ModerationCategory, ModerationMatchType } from '@enhakkore/shared';
import { MODERATION_CATEGORIES } from '@enhakkore/shared';

export interface FilterTermInput {
  id: string;
  term: string;
  category: ModerationCategory;
  matchType: ModerationMatchType;
  /** Missing means enabled. */
  enabled?: boolean;
}

export interface FilterMatch {
  termId: string;
  term: string;
  category: ModerationCategory;
  matchType: ModerationMatchType;
  /** UTF-16 offsets into the scanned text, for highlighting. */
  start: number;
  end: number;
  /** The text as the author wrote it, e.g. "f.u.c.k". */
  found: string;
}

export interface ScanResult {
  flagged: boolean;
  /** One entry per library term, at its first appearance, in text order. */
  matches: FilterMatch[];
  /** Distinct categories found, in the dashboard's category order. */
  categories: ModerationCategory[];
}

export type TermCheck = { ok: true; tokens: string[]; normalized: string } | { ok: false; reason: string };

export interface CompiledWordFilter {
  scan(text: string): ScanResult;
  /** Number of active terms after switches and validation. */
  readonly size: number;
  /** Library entries that could not be used, with the reason (shown to admins). */
  readonly skipped: ReadonlyArray<{ id: string; reason: string }>;
}

export const MAX_TERM_LENGTH = 100;
export const MAX_PHRASE_WORDS = 8;
/** Letters spelled out one at a time are joined for at most this many letters. */
const MAX_SPELLED_RUN = 20;
/** Words broken by punctuation are joined for at most this many pieces. */
const MAX_COMPOUND_PIECES = 4;
/** Stretched-letter runs explored per word (2^4 = 16 spellings at most). */
const MAX_STRETCH_RUNS = 4;

// ---------------------------------------------------------------------------
// Character tables
// ---------------------------------------------------------------------------

/** Letters that render as nothing and are used to hide words. */
const INVISIBLE_LETTERS = new Set(['\u115F', '\u1160', '\u3164', '\uFFA0', '\u17B4', '\u17B5']);
const APOSTROPHES = new Set(["'", '\u2019', '\u2018', '\u02BC', '`', '\u00B4']);
/** Symbols that stand in for letters, or star letters out, when written inside a word. */
const SYMBOLS = new Set(['@', '$', '!', '|', '+', '*']);
const WORDISH = /[\p{L}\p{N}\p{M}\p{Cf}]/u;
const LETTER = /\p{L}/u;
const DROP_WHEN_FOLDING = /[\p{M}\p{Cf}]/u;
const KEEP_AFTER_FOLDING = /[\p{L}\p{N}*]/u;

/** Look-alike letters from other scripts, and Latin variants, after lowercasing. */
const CONFUSABLES: Record<string, string> = {
  // Cyrillic
  а: 'a', в: 'b', е: 'e', ё: 'e', з: '3', к: 'k', м: 'm', н: 'h', о: 'o', п: 'n', р: 'p', с: 'c', т: 't', у: 'y', х: 'x',
  ь: 'b', ѕ: 's', і: 'i', ї: 'i', ј: 'j', һ: 'h', ԁ: 'd', ԛ: 'q', ԝ: 'w', ӏ: 'l',
  // Greek
  α: 'a', β: 'b', γ: 'y', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', ς: 's', τ: 't', υ: 'u', χ: 'x', ω: 'w',
  // Latin variants and small capitals
  ı: 'i', ł: 'l', ø: 'o', đ: 'd', ħ: 'h', ß: 'ss', æ: 'ae', œ: 'oe', ŀ: 'l', ƒ: 'f', ɑ: 'a', ɡ: 'g',
  ᴀ: 'a', ʙ: 'b', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ғ: 'f', ɢ: 'g', ʜ: 'h', ɪ: 'i', ᴊ: 'j', ᴋ: 'k', ʟ: 'l', ᴍ: 'm', ɴ: 'n',
  ᴏ: 'o', ᴘ: 'p', ǫ: 'q', ʀ: 'r', ꜱ: 's', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ʏ: 'y', ᴢ: 'z',
};

/** Number and symbol substitutions, applied only to words that also contain letters. */
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i', '|': 'i', '+': 't' };
/** "1" and "|" are also commonly an "l" (k1ll). */
const LEET_ALT: Record<string, string> = { '1': 'l', '|': 'l' };

// ---------------------------------------------------------------------------
// Splitting text into words
// ---------------------------------------------------------------------------

interface RawToken {
  raw: string;
  start: number;
  end: number;
}

type CharClass = 'word' | 'apos' | 'sym' | 'sep';

function classify(ch: string): CharClass {
  if (INVISIBLE_LETTERS.has(ch)) return 'word';
  if (APOSTROPHES.has(ch)) return 'apos';
  const folded = ch.normalize('NFKC');
  if (APOSTROPHES.has(folded)) return 'apos';
  if (SYMBOLS.has(folded)) return 'sym';
  for (const c of folded) if (WORDISH.test(c)) return 'word';
  return 'sep';
}

function symbolKeeps(symbol: string, wordBefore: boolean, wordAfter: boolean): boolean {
  switch (symbol) {
    case '@':
    case '$':
      return wordBefore || wordAfter; // @ss, a$$
    case '!':
    case '|':
      return wordAfter; // sh!t, !diot — but "hello!" stays punctuation
    default:
      return wordBefore && wordAfter; // f**k, a+b
  }
}

/** Splits text into words with their offsets. Never throws, whatever the input. */
export function splitWords(text: string): RawToken[] {
  const chars: { ch: string; start: number; cls: CharClass; keep: boolean }[] = [];
  let offset = 0;
  for (const ch of text) {
    const cls = classify(ch);
    chars.push({ ch, start: offset, cls, keep: cls === 'word' });
    offset += ch.length;
  }
  // Apostrophes and symbols count as part of a word only when the word around
  // them makes that plausible; otherwise they are punctuation.
  for (let i = 0; i < chars.length; ) {
    if (chars[i].cls !== 'apos' && chars[i].cls !== 'sym') {
      i++;
      continue;
    }
    let j = i;
    while (j < chars.length && (chars[j].cls === 'apos' || chars[j].cls === 'sym')) j++;
    const before = i > 0 && chars[i - 1].cls === 'word';
    const after = j < chars.length && chars[j].cls === 'word';
    for (let k = i; k < j; k++) {
      const c = chars[k];
      c.keep = c.cls === 'apos' ? before && after : symbolKeeps(c.ch.normalize('NFKC'), before, after);
    }
    i = j;
  }
  const tokens: RawToken[] = [];
  for (let i = 0; i < chars.length; ) {
    if (!chars[i].keep) {
      i++;
      continue;
    }
    let j = i;
    let raw = '';
    while (j < chars.length && chars[j].keep) raw += chars[j++].ch;
    const last = chars[j - 1];
    tokens.push({ raw, start: chars[i].start, end: last.start + last.ch.length });
    i = j;
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// Folding a word to plain letters
// ---------------------------------------------------------------------------

function fold(raw: string): string {
  const lowered = raw.normalize('NFKC').toLowerCase().normalize('NFD');
  let kept = '';
  for (const ch of lowered) {
    if (INVISIBLE_LETTERS.has(ch) || APOSTROPHES.has(ch) || DROP_WHEN_FOLDING.test(ch)) continue;
    kept += ch;
  }
  let out = '';
  for (const ch of kept.normalize('NFC')) out += CONFUSABLES[ch] ?? ch;
  return out;
}

function substitute(folded: string, table: Record<string, string>): string {
  let out = '';
  for (const ch of folded) {
    const mapped = table[ch] ?? LEET[ch] ?? ch;
    if (KEEP_AFTER_FOLDING.test(mapped)) out += mapped;
  }
  return out;
}

function stripSymbols(folded: string): string {
  let out = '';
  for (const ch of folded) if (KEEP_AFTER_FOLDING.test(ch)) out += ch;
  return out;
}

interface FoldedWord {
  /** Main spelling first; a second one when "1" or "|" could also be an "l". */
  forms: string[];
  /** Contains '*' standing for hidden letters. */
  masked: boolean;
}

export function foldWord(raw: string): FoldedWord {
  const folded = fold(raw);
  let hasLetter = false;
  for (const ch of folded) if (LETTER.test(ch)) hasLetter = true;
  if (!hasLetter) return { forms: [stripSymbols(folded).replace(/\*/g, '')], masked: false };
  const main = substitute(folded, {});
  const forms = [main];
  if (/[1|]/.test(folded)) {
    const alt = substitute(folded, LEET_ALT);
    if (alt !== main) forms.push(alt);
  }
  return { forms, masked: main.includes('*') };
}

/**
 * fuuuck -> {fuck, fuuck}; only runs of 3+ identical letters are treated as stretched.
 *
 * Runs after the first MAX_STRETCH_RUNS are always shortened to one letter.
 * Built in one pass over the word plus one short join per spelling, so a very
 * long word with thousands of runs costs time in proportion to its length.
 */
function stretchVariants(word: string): string[] {
  // The word as: plain[0] run[0] plain[1] run[1] … plain[last].
  const plain: string[] = [];
  const runs: string[] = [];
  let piece = '';
  const chars = Array.from(word);
  for (let i = 0; i < chars.length; ) {
    let j = i + 1;
    while (j < chars.length && chars[j] === chars[i]) j++;
    if (j - i >= 3) {
      plain.push(piece);
      runs.push(chars[i]);
      piece = '';
    } else {
      piece += chars[i].repeat(j - i);
    }
    i = j;
  }
  plain.push(piece);
  if (!runs.length) return [word];
  const explored = Math.min(runs.length, MAX_STRETCH_RUNS);
  // Everything after the last explored run is the same in every spelling.
  let tail = plain[explored];
  for (let r = explored; r < runs.length; r++) tail += runs[r] + plain[r + 1];
  const variants: string[] = [];
  for (let mask = 0; mask < 1 << explored; mask++) {
    let out = plain[0];
    for (let r = 0; r < explored; r++) {
      out += (mask >> r) & 1 ? runs[r] + runs[r] : runs[r];
      if (r + 1 < explored) out += plain[r + 1];
    }
    variants.push(out + tail);
  }
  return variants;
}

function spellings(forms: string[]): Set<string> {
  const out = new Set<string>();
  for (const form of forms) {
    if (!form) continue;
    out.add(form);
    for (const v of stretchVariants(form)) out.add(v);
  }
  return out;
}

/**
 * Every run of the same letter shortened to one: "fuuuck" and "fuck" both give
 * "fuck". Stretched spellings only shorten runs, so a word and all its
 * spellings give the same result. Used as a quick first check before trying
 * every spelling of a joined-up word.
 */
function collapseRuns(word: string): string {
  let out = '';
  let last = '';
  for (const ch of word) {
    if (ch !== last) out += ch;
    last = ch;
  }
  return out;
}

const SURROGATE = /[\uD800-\uDFFF]/;

/** A word and its stretched spellings, for joined-up pieces (duplicates are harmless). */
function joinedSpellings(joined: string): string[] {
  return [joined, ...stretchVariants(joined)];
}

function length(word: string): number {
  return Array.from(word).length;
}

/**
 * f**k vs fuck: same length, every visible letter equal, enough letters visible.
 * Both are given as letters (code points), split once by the caller.
 */
function maskFits(p: readonly string[], w: readonly string[]): boolean {
  if (p.length !== w.length || p[0] === '*') return false;
  let visible = 0;
  for (let i = 0; i < p.length; i++) {
    if (p[i] === '*') continue;
    if (p[i] !== w[i]) return false;
    visible++;
  }
  return visible >= 2 && visible * 2 >= p.length;
}

// ---------------------------------------------------------------------------
// Library entries
// ---------------------------------------------------------------------------

/**
 * Checks an administrator's entry and gives the folded form used for matching
 * and for spotting duplicates ("Idiot", "IDIOT" and "1d1ot" are the same entry).
 */
export function checkTerm(raw: string, matchType: ModerationMatchType): TermCheck {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return { ok: false, reason: 'Enter a word or phrase.' };
  if (trimmed.length > MAX_TERM_LENGTH) return { ok: false, reason: `Keep it under ${MAX_TERM_LENGTH} characters.` };
  if (trimmed.normalize('NFKC').includes('*')) {
    return { ok: false, reason: 'Type the word in full, without *. Starred-out and disguised spellings are caught automatically.' };
  }
  const tokens = splitWords(trimmed)
    .map((t) => foldWord(t.raw).forms[0])
    .filter(Boolean);
  if (!tokens.length) return { ok: false, reason: 'That entry has no letters or numbers.' };
  if (length(tokens.join('')) < 2) return { ok: false, reason: 'Too short. Use at least 2 letters.' };
  if (tokens.length > MAX_PHRASE_WORDS) return { ok: false, reason: `A phrase can have at most ${MAX_PHRASE_WORDS} words.` };
  if (matchType === 'CONTAINS') {
    if (tokens.length > 1) return { ok: false, reason: 'Contains matching works on a single word. Choose Phrase for several words.' };
    if (length(tokens[0]) < 3) return { ok: false, reason: 'Contains matching needs at least 3 letters, or it would flag far too many innocent words.' };
  }
  return { ok: true, tokens, normalized: tokens.join(' ') };
}

// ---------------------------------------------------------------------------
// Compiling and scanning
// ---------------------------------------------------------------------------

interface CompiledTerm {
  id: string;
  term: string;
  category: ModerationCategory;
  matchType: ModerationMatchType;
  tokens: string[];
  /** Each token as letters (code points), for starred-word comparison. */
  letters: string[][];
}

interface ScanWord {
  start: number;
  end: number;
  base: string;
  /** Length of base in letters (code points). */
  len: number;
  /** base as letters; only filled in for starred words. */
  letters: string[];
  masked: boolean;
  spellings: Set<string>;
}

/**
 * Starred words are compared only with entries of the same length that start
 * with the same letter (a starred word must show its first letter to match).
 */
const maskKey = (len: number, first: string | undefined) => `${len}:${first ?? ''}`;

const CATEGORY_ORDER = new Map<string, number>(MODERATION_CATEGORIES.map((c, i) => [c.key, i]));

/**
 * Builds a filter from the library. Disabled entries, and entries in switched
 * off categories, are left out. Invalid entries are skipped and reported,
 * never thrown, so one bad entry cannot stop moderation.
 */
export function compileWordFilter(
  terms: readonly FilterTermInput[],
  options: { categories?: Partial<Record<ModerationCategory, boolean>> } = {},
): CompiledWordFilter {
  const words = new Map<string, CompiledTerm[]>();
  const phrases = new Map<string, CompiledTerm[]>();
  const allPhrases: CompiledTerm[] = [];
  const contains: CompiledTerm[] = [];
  // Contains entries are found through their first three characters, so a word
  // is checked against only the entries that could start at each position
  // instead of against every entry. Characters are UTF-16 units, as in
  // String.includes, and every Contains entry has at least three.
  const containsByStart = new Map<number, Map<number, CompiledTerm[]>>();
  const wordsByMask = new Map<string, CompiledTerm[]>();
  const containsByMask = new Map<string, CompiledTerm[]>();
  const phrasesByMask = new Map<string, CompiledTerm[]>();
  // For the quick check on joined-up words: entries with their letter runs shortened.
  const collapsedWords = new Set<string>();
  const containsByCollapsedStart = new Map<string, string[]>();
  const containsByCollapsedEnd = new Map<string, string[]>();
  const skipped: { id: string; reason: string }[] = [];
  let size = 0;

  const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };

  for (const t of terms) {
    if (t.enabled === false) continue;
    if (options.categories?.[t.category] === false) continue;
    const check = checkTerm(t.term, t.matchType);
    if (!check.ok) {
      skipped.push({ id: t.id, reason: check.reason });
      continue;
    }
    const letters = check.tokens.map((token) => Array.from(token));
    const compiled: CompiledTerm = { id: t.id, term: t.term, category: t.category, matchType: t.matchType, tokens: check.tokens, letters };
    const firstKey = maskKey(letters[0].length, letters[0][0]);
    size++;
    if (t.matchType === 'CONTAINS') {
      contains.push(compiled);
      const token = check.tokens[0];
      const outer = token.charCodeAt(0) * 0x10000 + token.charCodeAt(1);
      let inner = containsByStart.get(outer);
      if (!inner) containsByStart.set(outer, (inner = new Map()));
      push(inner, token.charCodeAt(2), compiled);
      push(containsByMask, firstKey, compiled);
      const collapsed = collapseRuns(token);
      push(containsByCollapsedStart, collapsed[0], collapsed);
      push(containsByCollapsedEnd, collapsed[collapsed.length - 1], collapsed);
    } else if (check.tokens.length === 1) {
      push(words, check.tokens[0], compiled);
      push(wordsByMask, firstKey, compiled);
      collapsedWords.add(collapseRuns(check.tokens[0]));
    } else {
      push(phrases, check.tokens[0], compiled);
      push(phrasesByMask, firstKey, compiled);
      allPhrases.push(compiled);
    }
  }

  function scan(text: string): ScanResult {
    const found = new Map<string, FilterMatch>();
    const record = (term: CompiledTerm, start: number, end: number) => {
      const existing = found.get(term.id);
      if (existing && existing.start <= start) return;
      found.set(term.id, { termId: term.id, term: term.term, category: term.category, matchType: term.matchType, start, end, found: text.slice(start, end) });
    };
    if (!size || typeof text !== 'string' || !text) return { flagged: false, matches: [], categories: [] };

    const scanWords: ScanWord[] = [];
    for (const token of splitWords(text)) {
      const { forms, masked } = foldWord(token.raw);
      if (!forms[0]) continue;
      const letters = masked ? Array.from(forms[0]) : [];
      scanWords.push({
        start: token.start,
        end: token.end,
        base: forms[0],
        len: masked ? letters.length : length(forms[0]),
        letters,
        masked,
        spellings: masked ? new Set() : spellings(forms),
      });
    }

    const checkSpellings = (candidates: Iterable<string>, start: number, end: number) => {
      for (const s of candidates) {
        for (const term of words.get(s) ?? []) record(term, start, end);
        if (!contains.length) continue;
        // The same as s.includes(entry) for every Contains entry, found by position.
        for (let at = 0; at + 3 <= s.length; at++) {
          const list = containsByStart.get(s.charCodeAt(at) * 0x10000 + s.charCodeAt(at + 1))?.get(s.charCodeAt(at + 2));
          if (list) for (const term of list) if (s.startsWith(term.tokens[0], at)) record(term, start, end);
        }
      }
    };
    /**
     * Letters or pieces joined up (f u c k, fu.ck). Every spelling of the
     * joined word has the same letters once runs are shortened, so when that
     * shortened form can neither be a listed word nor contain a Contains
     * entry's shortened form, no spelling can match and the full check is
     * skipped. This changes nothing that is found: it only saves work on long
     * runs of single letters. Text with characters outside the Basic
     * Multilingual Plane always gets the full check.
     */
    const checkJoined = (joined: string, start: number, end: number) => {
      if (!SURROGATE.test(joined)) {
        const c = collapseRuns(joined);
        let possible = collapsedWords.has(c);
        for (let at = 0; at < c.length && !possible; at++) {
          for (const entry of containsByCollapsedStart.get(c[at]) ?? []) {
            if (c.startsWith(entry, at)) {
              possible = true;
              break;
            }
          }
        }
        if (!possible) return;
      }
      checkSpellings(joinedSpellings(joined), start, end);
    };
    const fits = (word: ScanWord, term: CompiledTerm, k: number) =>
      word.spellings.has(term.tokens[k]) || (word.masked && maskFits(word.letters, term.letters[k]));

    // Each word on its own.
    for (const w of scanWords) {
      if (w.masked) {
        const key = maskKey(w.len, w.letters[0]);
        for (const term of wordsByMask.get(key) ?? []) if (maskFits(w.letters, term.letters[0])) record(term, w.start, w.end);
        // A starred word the same length as a Contains entry: "f*ck" for "fuck".
        for (const term of containsByMask.get(key) ?? []) if (maskFits(w.letters, term.letters[0])) record(term, w.start, w.end);
      } else {
        checkSpellings(w.spellings, w.start, w.end);
      }
    }

    // Letters spelled out one by one: f u c k, f.u.c.k, "you are a f u c k".
    for (let i = 0; i < scanWords.length; i++) {
      if (scanWords[i].masked || scanWords[i].len !== 1) continue;
      // The quick check of checkJoined, kept up to date one letter at a time:
      // the shortened form only ever grows at its end, so a Contains entry
      // that fits once keeps fitting, and a new fit must end at the new letter.
      let joined = '';
      let shortened = '';
      let containsFits = false;
      let fullCheckOnly = false;
      for (let j = i; j < scanWords.length && j - i < MAX_SPELLED_RUN; j++) {
        const w = scanWords[j];
        if (w.masked || w.len !== 1) break;
        joined += w.base;
        if (SURROGATE.test(w.base)) fullCheckOnly = true;
        if (!fullCheckOnly && !shortened.endsWith(w.base)) {
          shortened += w.base;
          if (!containsFits) for (const entry of containsByCollapsedEnd.get(w.base) ?? []) if (shortened.endsWith(entry)) containsFits = true;
        }
        if (j - i < 2) continue;
        if (fullCheckOnly || containsFits || collapsedWords.has(shortened)) checkSpellings(joinedSpellings(joined), scanWords[i].start, w.end);
      }
    }

    // Words broken by punctuation with no space: fu.ck, sh-it.
    for (let i = 0; i < scanWords.length; i++) {
      if (scanWords[i].masked) continue;
      let joined = scanWords[i].base;
      for (let j = i + 1; j < scanWords.length && j - i < MAX_COMPOUND_PIECES; j++) {
        const gap = text.slice(scanWords[j - 1].end, scanWords[j].start);
        if (/[\s\p{Z}]/u.test(gap) || scanWords[j].masked) break;
        joined += scanWords[j].base;
        checkJoined(joined, scanWords[i].start, scanWords[j].end);
      }
    }

    // Phrases, word by word.
    if (allPhrases.length) {
      for (let i = 0; i < scanWords.length; i++) {
        const w = scanWords[i];
        const candidates = new Set<CompiledTerm>();
        // A starred first word can only fit phrases whose first word has the same length and first letter.
        if (w.masked) for (const p of phrasesByMask.get(maskKey(w.len, w.letters[0])) ?? []) candidates.add(p);
        else for (const s of w.spellings) for (const p of phrases.get(s) ?? []) candidates.add(p);
        for (const phrase of candidates) {
          if (i + phrase.tokens.length > scanWords.length) continue;
          let ok = true;
          for (let k = 0; k < phrase.tokens.length && ok; k++) ok = fits(scanWords[i + k], phrase, k);
          if (ok) record(phrase, w.start, scanWords[i + phrase.tokens.length - 1].end);
        }
      }
    }

    const matches = [...found.values()].sort((a, b) => a.start - b.start || a.termId.localeCompare(b.termId));
    const categories = [...new Set(matches.map((m) => m.category))].sort((a, b) => (CATEGORY_ORDER.get(a) ?? 99) - (CATEGORY_ORDER.get(b) ?? 99));
    return { flagged: matches.length > 0, matches, categories };
  }

  return { scan, size, skipped };
}
