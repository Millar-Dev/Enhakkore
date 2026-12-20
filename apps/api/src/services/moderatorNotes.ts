/**
 * Cleans a moderator's note on a held post when the post's content is
 * removed (90 days after its author deleted their account).
 *
 * The note stays: the moderator's own observation is legitimate moderation
 * evidence. What goes is anything that would keep the deleted member's
 * content or contact details alive after the post itself is gone:
 *  - passages copied from the post (a run of at least four words that also
 *    appears, in order, in the post; the whole text when the post is shorter);
 *  - email addresses, phone numbers and links, wherever they came from.
 * Each is replaced by a short marker so the note still reads sensibly.
 *
 * Only notes on deleted members' held posts are cleaned; notes on everyone
 * else's posts are never touched (see heldPostRetention).
 */

export const COPIED_TEXT_MARKER = '[post text removed]';
export const EMAIL_MARKER = '[email removed]';
export const PHONE_MARKER = '[phone removed]';
export const LINK_MARKER = '[link removed]';

/** Shortest copied run that counts as a quotation of the post. */
const MIN_COPIED_WORDS = 4;

const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|co|tz|ke|ug|io|me|app|ly|info|biz|link|gl|xyz|online|site)\b(?:\/[^\s<>"]*)?/giu;
const PHONE = /\(?\+?\d[\d\s().-]{7,}\d/g;
const OPEN_QUOTES = '"“‘\'«';
const CLOSE_QUOTES = '"”’\'»';

interface Token {
  word: string;
  start: number;
  end: number;
}

function tokens(text: string): Token[] {
  return [...text.matchAll(WORD)].map((m) => ({ word: m[0].toLowerCase().replace(/’/g, "'"), start: m.index!, end: m.index! + m[0].length }));
}

/** Every string inside the submitted post (its text, title, captions and so on). */
function textsOf(payload: unknown, depth = 0, out: string[] = []): string[] {
  if (depth > 8 || payload == null) return out;
  if (typeof payload === 'string') out.push(payload);
  else if (Array.isArray(payload)) for (const item of payload) textsOf(item, depth + 1, out);
  else if (typeof payload === 'object') for (const value of Object.values(payload as Record<string, unknown>)) textsOf(value, depth + 1, out);
  return out;
}

/** Which of the note's words belong to a passage copied from one of the post's texts. */
function copiedWords(note: Token[], sources: string[]): boolean[] {
  const copied = note.map(() => false);
  for (const source of sources) {
    const words = tokens(source).map((t) => t.word);
    if (words.length < 2) continue; // a single word (often the flagged word itself) is not a quotation
    const needed = Math.min(MIN_COPIED_WORDS, words.length);
    // Longest run of matching words ending at each pair of positions.
    let previous = new Array<number>(words.length + 1).fill(0);
    for (let i = 1; i <= note.length; i++) {
      const current = new Array<number>(words.length + 1).fill(0);
      for (let j = 1; j <= words.length; j++) {
        if (note[i - 1]!.word === words[j - 1]) {
          current[j] = previous[j - 1]! + 1;
          if (current[j]! >= needed) for (let k = i - current[j]!; k < i; k++) copied[k] = true;
        }
      }
      previous = current;
    }
  }
  return copied;
}

function removeCopiedPassages(note: string, sources: string[]): string {
  const words = tokens(note);
  const copied = copiedWords(words, sources);
  let out = '';
  let cursor = 0;
  for (let i = 0; i < words.length; i++) {
    if (!copied[i]) continue;
    let j = i;
    while (j + 1 < words.length && copied[j + 1]) j++;
    let start = words[i]!.start;
    let end = words[j]!.end;
    // A quotation's own quote marks go with it.
    if (start > 0 && OPEN_QUOTES.includes(note[start - 1]!) && end < note.length && CLOSE_QUOTES.includes(note[end]!)) {
      start -= 1;
      end += 1;
    }
    out += note.slice(cursor, start) + COPIED_TEXT_MARKER;
    cursor = end;
    i = j;
  }
  return out + note.slice(cursor);
}

function digits(value: string): number {
  return (value.match(/\d/g) ?? []).length;
}

/**
 * The note with copied post text, email addresses, phone numbers and links
 * replaced by markers. `payload` is the held post as the author submitted it
 * (JSON text). Returns the note unchanged when there is nothing to remove.
 */
export function cleanModeratorNote(note: string | null, payload: string): string | null {
  if (!note) return note;
  let sources: string[] = [];
  try {
    sources = textsOf(JSON.parse(payload));
  } catch {
    sources = [payload];
  }
  let cleaned = removeCopiedPassages(note, sources);
  cleaned = cleaned.replace(EMAIL, EMAIL_MARKER);
  cleaned = cleaned.replace(LINK, LINK_MARKER);
  cleaned = cleaned.replace(PHONE, (match) => (digits(match) >= 9 ? PHONE_MARKER : match));
  // One marker for a run of the same marker.
  cleaned = cleaned.replace(/(\[(?:post text|email|phone|link) removed\])(?:[\s,;]*\1)+/g, '$1');
  return cleaned === note ? note : cleaned.trim();
}
