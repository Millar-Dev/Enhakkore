import assert from 'node:assert/strict';
import { test } from 'node:test';
import { graphemes, shortenText } from '../src/text';

/** No lone surrogate anywhere (what PostgreSQL refused). */
function wellFormed(text: string) {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const n = text.charCodeAt(i + 1);
      if (!(n >= 0xdc00 && n <= 0xdfff)) return false;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) return false;
  }
  return true;
}

/** Every character of the result is a whole character of the original, in order. */
function wholeCharactersOf(cut: string, original: string) {
  const a = graphemes(cut);
  const b = graphemes(original);
  return a.every((part, i) => part === b[i]);
}

const CASES: { name: string; char: string }[] = [
  { name: 'simple emoji (surrogate pair)', char: '😀' },
  { name: 'family emoji (zero-width joiners)', char: '👨‍👩‍👧‍👦' },
  { name: 'flag (regional indicators)', char: '🇹🇿' },
  { name: 'skin-tone emoji', char: '👍🏾' },
  { name: 'variation selector', char: '❤️' },
  { name: 'keycap', char: '1️⃣' },
  { name: 'combining marks', char: 'e\u0301\u0323' },
  { name: 'subdivision flag (tag sequence)', char: '🏴󠁧󠁢󠁳󠁣󠁴󠁿' },
  { name: 'Devanagari conjunct', char: 'क्षि' },
];

for (const limit of [120, 140, 220, 300]) {
  for (const { name, char } of CASES) {
    test(`D-3: ${name} straddling character ${limit} is kept whole or left out`, () => {
      // Place the character so it starts one unit before the limit: any plain slice would cut it.
      const text = 'a'.repeat(limit - 1) + char + ' tail';
      const cut = shortenText(text, limit);
      assert.ok(cut.length <= limit, 'never longer than the limit');
      assert.ok(wellFormed(cut), 'no lone surrogate');
      assert.ok(wholeCharactersOf(cut, text), 'no broken character');
      assert.equal(cut, 'a'.repeat(limit - 1), 'the straddling character is left out, not split');
      // When it fits exactly, it is kept.
      const fits = 'a'.repeat(limit - char.length) + char + ' tail';
      assert.equal(shortenText(fits, limit), 'a'.repeat(limit - char.length) + char);
    });
  }
}

test('D-3: the old slice breaks these characters (why the helper exists)', () => {
  const text = 'a'.repeat(299) + '😀';
  assert.equal(wellFormed(text.slice(0, 300)), false);
  assert.equal(wellFormed(shortenText(text, 300)), true);
});

test('shortenText leaves short text alone and handles empty values', () => {
  assert.equal(shortenText('hello', 10), 'hello');
  assert.equal(shortenText('', 10), '');
  assert.equal(shortenText(null, 10), '');
  assert.equal(shortenText(undefined, 10), '');
  assert.equal(shortenText('hello', 0), '');
});

test('shortenText with an ellipsis stays within the limit', () => {
  const cut = shortenText('a'.repeat(9) + '👨‍👩‍👧‍👦', 10, { ellipsis: true });
  assert.equal(cut, 'a'.repeat(9) + '…');
  assert.ok(cut.length <= 10);
  assert.equal(shortenText('short', 10, { ellipsis: true }), 'short');
});

test('wellFormedText replaces half emojis and keeps whole ones', async () => {
  const { wellFormedText } = await import('../src/text');
  assert.equal(wellFormedText('ok 😀'), 'ok 😀');
  assert.equal(wellFormedText('cut \ud83d'), 'cut \ufffd');
  assert.equal(wellFormedText('\ude00 start'), '\ufffd start');
  assert.equal(wellFormedText('mid \ud83d text'), 'mid \ufffd text');
});
