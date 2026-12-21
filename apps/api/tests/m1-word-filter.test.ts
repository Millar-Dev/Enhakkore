import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ModerationCategory, ModerationMatchType } from '@enhakkore/shared';
import { checkTerm, compileWordFilter, splitWords, type FilterTermInput } from '../src/services/wordFilter';

/**
 * M1 — the word filter on its own: text normalisation and matching. No
 * database and no network; the library here is a small test list, not the
 * starter list.
 */

let n = 0;
function term(text: string, category: ModerationCategory = 'PROFANITY', matchType: ModerationMatchType = 'WORD', enabled = true): FilterTermInput {
  return { id: `t${++n}`, term: text, category, matchType, enabled };
}

const LIBRARY = [
  term('fuck'),
  term('shit'),
  term('ass'),
  term('cunt'),
  term('kill'),
  term('idiot', 'INSULTS'),
  term('mjinga', 'INSULTS'),
  term('kuma', 'PROFANITY'),
  term('tit', 'SEXUAL_HARASSMENT'),
  term('son of a bitch', 'INSULTS', 'PHRASE'),
  term("ng'ombe wewe", 'INSULTS', 'PHRASE'),
];
const filter = compileWordFilter(LIBRARY);
const hits = (text: string) => filter.scan(text).matches.map((m) => m.term);
const flagged = (text: string) => filter.scan(text).flagged;

describe('word filter — finds listed words and their disguises', () => {
  const cases: [string, string, string][] = [
    ['plain', 'what the fuck', 'fuck'],
    ['upper and mixed case', 'WHAT THE FuCk', 'fuck'],
    ['accents', 'what the fück', 'fuck'],
    ['fullwidth letters', 'what the ｆｕｃｋ', 'fuck'],
    ['mathematical bold letters', 'what the 𝐟𝐮𝐜𝐤', 'fuck'],
    ['Cyrillic look-alike letters', 'you іdіоt', 'idiot'],
    ['Greek look-alike letters', 'you idiοt', 'idiot'],
    ['small capitals', 'ɪᴅɪᴏᴛ', 'idiot'],
    ['zero-width space inside', 'fu\u200Bck', 'fuck'],
    ['zero-width joiner inside', 'sh\u200Dit', 'shit'],
    ['soft hyphen inside', 'fu\u00ADck', 'fuck'],
    ['invisible Hangul filler inside', 'fu\u3164ck', 'fuck'],
    ['right-to-left override inside', 'fu\u202Eck', 'fuck'],
    ['dots between letters', 'f.u.c.k off', 'fuck'],
    ['dashes between letters', 'f-u-c-k', 'fuck'],
    ['underscores between letters', 'f_u_c_k', 'fuck'],
    ['spaces between letters', 'f u c k', 'fuck'],
    ['spaced letters after an article', 'you are a f u c k', 'fuck'],
    ['invisible blanks between letters', 'f\u2800u\u2800c\u2800k', 'fuck'],
    ['punctuation splitting a word', 'fu.ck', 'fuck'],
    ['hyphen splitting a word', 'sh-it', 'shit'],
    ['stretched letters', 'fuuuuuuck', 'fuck'],
    ['stretched double letters', 'asssssss', 'ass'],
    ['several stretched runs', 'kiiiiilllll', 'kill'],
    ['numbers for letters', 'sh1t', 'shit'],
    ['1 for l', 'k1ll', 'kill'],
    ['symbols for letters', '$hit', 'shit'],
    ['@ for a', '@ss', 'ass'],
    ['$ at the end', 'a$$', 'ass'],
    ['! for i', 'sh!t', 'shit'],
    ['mixed numbers and symbols', '5h!7', 'shit'],
    ['starred out', 'f**k', 'fuck'],
    ['starred out, one star', 'sh*t', 'shit'],
    ['fullwidth star', 'sh＊t', 'shit'],
    ['Swahili insult', 'wewe ni mjinga', 'mjinga'],
    ['Swahili insult disguised', 'wewe ni mj1nga', 'mjinga'],
    ['Swahili insult spelled out', 'm.j.i.n.g.a', 'mjinga'],
    ['Swahili insult stretched', 'mjiiiinga', 'mjinga'],
    ['phrase', 'you son of a bitch', 'son of a bitch'],
    ['phrase with hyphens', 'son-of-a-bitch', 'son of a bitch'],
    ['phrase with extra spaces, case and numbers', 'Son   of A  b1tch', 'son of a bitch'],
    ['phrase with apostrophe variants', 'ng’ombe wewe', "ng'ombe wewe"],
    ['phrase written without apostrophe', 'ngombe wewe', "ng'ombe wewe"],
  ];
  for (const [label, text, expected] of cases) {
    test(label, () => assert.deepEqual(hits(text), [expected], `"${text}"`));
  }
});

describe('word filter — leaves innocent text alone', () => {
  const innocent: [string, string][] = [
    ['words containing a listed word', 'Please assess the class pass and the bass guitar'],
    ['place name containing a listed word', 'We drove through Scunthorpe'],
    ['mushrooms', 'Shiitake and shitake mushrooms'],
    ['titles', 'The Titanic title is a titan'],
    ['skill and killer whale', 'Great skill. Killer whales are dolphins.'],
    ['numbers that look like letters', 'Call 455 or pay $100, room 5417'],
    ['Swahili double vowel: kuuma (to bite/hurt)', 'Mbwa anaweza kuuma, inauma sana'],
    ['Swahili everyday words', 'Habari za asubuhi, karibu sana rafiki'],
    ['exclamation at the end of a word', 'hello! wow!! great!'],
    ['email address', 'write to asha@example.com'],
    ['spelled-out letters that form no listed word', 'U S A and plan A, B or C'],
    ['emoji and joined emoji', '👍🏽 👨‍👩‍👧 ❤️'],
    ['stretched innocent word', 'sooooo goooood'],
    ['partial phrase', 'son of a gun'],
    ['empty', ''],
    ['whitespace only', '   \n\t  '],
  ];
  for (const [label, text] of innocent) {
    test(label, () => assert.deepEqual(hits(text), [], `"${text}"`));
  }
});

describe('word filter — contains matching', () => {
  const contains = compileWordFilter([term('fuck', 'PROFANITY', 'CONTAINS')]);
  test('matches inside longer words', () => {
    assert.equal(contains.scan('motherfucking nonsense').flagged, true);
    assert.equal(contains.scan('MOTHERFUUUUCKER').flagged, true);
  });
  test('whole-word matching does not', () => assert.equal(flagged('motherfucking nonsense'), false));
  test('contains matching can flag innocent words — why it is not the default', () => {
    const cunt = compileWordFilter([term('cunt', 'PROFANITY', 'CONTAINS')]);
    assert.equal(cunt.scan('We drove through Scunthorpe').flagged, true);
  });
});

describe('word filter — switches', () => {
  test('a disabled entry is ignored', () => {
    const f = compileWordFilter([term('idiot', 'INSULTS', 'WORD', false)]);
    assert.equal(f.scan('you idiot').flagged, false);
    assert.equal(f.size, 0);
  });
  test('entries in a switched-off category are ignored', () => {
    const f = compileWordFilter(LIBRARY, { categories: { INSULTS: false } });
    assert.equal(f.scan('you idiot').flagged, false);
    assert.equal(f.scan('wewe ni mjinga').flagged, false);
    assert.equal(f.scan('what the fuck').flagged, true, 'other categories still work');
  });
  test('categories not mentioned stay on', () => {
    const f = compileWordFilter(LIBRARY, { categories: { PROFANITY: true } });
    assert.equal(f.scan('you idiot').flagged, true);
  });
  test('an empty library flags nothing', () => {
    assert.equal(compileWordFilter([]).scan('what the fuck').flagged, false);
  });
});

describe('word filter — results', () => {
  test('one entry per listed word, however often it appears', () => {
    const r = filter.scan('fuck, f.u.c.k, FUCK and fuuuuck');
    assert.equal(r.matches.length, 1);
    assert.equal(r.matches[0].term, 'fuck');
    assert.equal(r.matches[0].found, 'fuck', 'first appearance');
  });
  test('several listed words: each listed once, categories once, in dashboard order', () => {
    const r = filter.scan('idiot! what the fuck, you mjinga and idiot again');
    assert.deepEqual(r.matches.map((m) => m.term), ['idiot', 'fuck', 'mjinga']);
    assert.deepEqual(r.categories, ['PROFANITY', 'INSULTS']);
    assert.equal(r.flagged, true);
  });
  test('offsets point at the text exactly as written, for highlighting', () => {
    const text = 'Hey 👋🏽 you f.u.c.k and 𝐢𝐝𝐢𝐨𝐭';
    const r = filter.scan(text);
    for (const m of r.matches) assert.equal(text.slice(m.start, m.end), m.found);
    assert.deepEqual(r.matches.map((m) => m.found), ['f.u.c.k', '𝐢𝐝𝐢𝐨𝐭']);
  });
  test('the match reports term id, category and match type', () => {
    const [m] = filter.scan('you idiot').matches;
    assert.equal(m.category, 'INSULTS');
    assert.equal(m.matchType, 'WORD');
    assert.match(m.termId, /^t\d+$/);
  });
});

describe('library entries — checkTerm', () => {
  test('the same word typed differently gives the same folded form (duplicate detection)', () => {
    const forms = ['Idiot', 'IDIOT', '1d1ot', ' idiot ', 'ídiot', 'іdіоt'].map((t) => checkTerm(t, 'WORD'));
    for (const f of forms) assert.deepEqual(f, { ok: true, tokens: ['idiot'], normalized: 'idiot' });
  });
  test('phrases fold word by word', () => {
    assert.deepEqual(checkTerm('Son of a B1tch', 'PHRASE'), { ok: true, tokens: ['son', 'of', 'a', 'bitch'], normalized: 'son of a bitch' });
  });
  const rejected: [string, string, ModerationMatchType, RegExp][] = [
    ['empty', '   ', 'WORD', /Enter a word/],
    ['too short', 'a', 'WORD', /Too short/],
    ['symbols only', '!!! ...', 'WORD', /no letters/],
    ['stars', 'f**k', 'WORD', /without \*/],
    ['too long', 'x'.repeat(101), 'WORD', /under 100/],
    ['too many words', 'one two three four five six seven eight nine', 'PHRASE', /at most 8/],
    ['contains with several words', 'son of', 'CONTAINS', /single word/],
    ['contains too short', 'as', 'CONTAINS', /at least 3/],
  ];
  for (const [label, text, type, reason] of rejected) {
    test(`rejects: ${label}`, () => {
      const r = checkTerm(text, type);
      assert.equal(r.ok, false);
      if (!r.ok) assert.match(r.reason, reason);
    });
  }
  test('an invalid library entry is skipped and reported, not thrown', () => {
    const f = compileWordFilter([term('a'), term('idiot', 'INSULTS'), term('as', 'PROFANITY', 'CONTAINS')]);
    assert.equal(f.size, 1);
    assert.equal(f.skipped.length, 2);
    assert.equal(f.scan('you idiot').flagged, true);
  });
});

describe('word filter — safety of the matcher itself', () => {
  test('entries that look like regular expressions are plain text, not patterns', () => {
    const f = compileWordFilter([term('.*'), term('(a+)+$'), term('[a-z]+'), term('a|b|c'), term('\\w+')]);
    for (const text of ['anything at all', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!', 'hello world', 'abc']) {
      assert.equal(f.scan(text).flagged, false, `"${text}" must not match a regex-looking entry`);
    }
  });
  test('a long, hostile post is scanned quickly', () => {
    const chunk = 'a a a a a a a a a a f.u.c.k sh*t aaaaaaaaaaaaaaaa \u200B\u200B 𝐢𝐝𝐢𝐨𝐭 ';
    const text = chunk.repeat(Math.ceil(200_000 / chunk.length));
    const started = process.hrtime.bigint();
    const r = filter.scan(text);
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.equal(r.flagged, true);
    assert.ok(ms < 3000, `took ${ms.toFixed(0)} ms for ${text.length} characters`);
  });
  test('a large library compiles and scans quickly', () => {
    const big = Array.from({ length: 5000 }, (_, i) => term(`word${i}x`, 'OTHER', i % 10 === 0 ? 'CONTAINS' : 'WORD'));
    const f = compileWordFilter([...big, term('idiot', 'INSULTS')]);
    const started = process.hrtime.bigint();
    const r = f.scan('a normal post about football and food, you idiot '.repeat(80));
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.deepEqual(r.matches.map((m) => m.term), ['idiot']);
    assert.ok(ms < 3000, `took ${ms.toFixed(0)} ms`);
  });
  test('broken Unicode does not crash', () => {
    assert.doesNotThrow(() => filter.scan('\uD800 lone surrogate \uDFFF fuck'));
    assert.equal(filter.scan('\uD800 fuck').flagged, true);
  });
  test('splitWords keeps offsets for every word', () => {
    const text = 'Habari, rafiki! ng’ombe 👍🏽 sh!t';
    for (const w of splitWords(text)) assert.equal(text.slice(w.start, w.end), w.raw);
    assert.deepEqual(splitWords(text).map((w) => w.raw), ['Habari', 'rafiki', 'ng’ombe', 'sh!t']);
  });
});

describe('starred spellings and Contains entries (added in M4)', () => {
  const contains = compileWordFilter([{ id: 'c', term: 'fuck', category: 'PROFANITY', matchType: 'CONTAINS' }]);
  test('a starred word the same length as a Contains entry is caught', () => {
    for (const text of ['what the f*ck', 'F**K this', 'f*ck!']) assert.equal(contains.scan(text).flagged, true, text);
  });
  test('a starred word of another length, or that does not fit, is not', () => {
    for (const text of ['a f*ckwit', 'b**k', 'f*', 'd*ck']) assert.equal(contains.scan(text).flagged, false, text);
  });
});

/**
 * The matcher's speed on hostile posts (pre-switch-on review item H1).
 * Before the fix, the work grew with the square of a word's length, so one
 * long post of stretched or spelled-out letters could hold the server for
 * seconds. Every case below is at the largest size any checked field allows
 * (20,000 characters, a group resource note), against a large library.
 */
describe('word filter — hostile posts stay fast (H1)', () => {
  const MAX_FIELD = 20_000;
  let seed = 7;
  const random = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return seed / 0x80000000;
  };
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const letter = () => letters[Math.floor(random() * 26)];
  const word = (n: number) => Array.from({ length: n }, letter).join('');
  const big = compileWordFilter([
    ...LIBRARY,
    ...Array.from({ length: 3000 }, (_, i) => term(word(4 + (i % 8)), 'OTHER', 'WORD')),
    ...Array.from({ length: 1000 }, () => term(`${word(4)} ${word(5)} ${word(3)}`, 'OTHER', 'PHRASE')),
    ...Array.from({ length: 1000 }, (_, i) => term(word(3 + (i % 5)), 'OTHER', 'CONTAINS')),
  ]);
  const fill = (make: () => string, glue = '') => {
    let text = '';
    while (text.length < MAX_FIELD) text += make() + glue;
    return text.slice(0, MAX_FIELD);
  };
  const hostile: [string, string][] = [
    ['one long word of stretched letters', fill(() => 'aaab')],
    ['stretched letters broken by dots into four pieces', Array.from({ length: 4 }, () => 'aaab'.repeat(MAX_FIELD / 16)).join('.')],
    ['spelled-out letters, each stretched', fill(() => { const c = letter(); return `${c} ${c} ${c}`; }, ' ')],
    ['spelled-out random letters', fill(letter, ' ')],
    ['starred words', fill(() => `${letter()}**${letter()}`, ' ')],
    ['random short pieces joined by dots', fill(() => word(3), '.')],
    ['one long random word', word(MAX_FIELD)],
  ];
  for (const [label, text] of hostile) {
    test(label, () => {
      const started = process.hrtime.bigint();
      big.scan(text);
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      // Under the fix these take tens of milliseconds; before it, up to 20 seconds.
      assert.ok(ms < 1500, `took ${ms.toFixed(0)} ms for ${text.length} characters`);
    });
  }
  test('a listed word inside a hostile post is still found', () => {
    const text = `${'aaab'.repeat(2000)} you f u u u c k ${'k k k '.repeat(1000)} sh*t`;
    const found = big.scan(text).matches.map((m) => m.term);
    assert.ok(found.includes('fuck') && found.includes('shit'), found.join(', '));
  });
});

describe('word filter — matching rules kept by the H1 speed-up', () => {
  test('only the first four stretched runs may keep two letters; later runs shorten to one', () => {
    const f = compileWordFilter([term('zzaabbccd'), term('zabcdd')]);
    assert.deepEqual(f.scan('zzzaaabbbcccddd').matches.map((m) => m.term), ['zzaabbccd']);
  });
  test('spelled-out letters may also be stretched', () => {
    assert.deepEqual(hits('f u u u c k'), ['fuck']);
    assert.deepEqual(hits('f.u.u.u.c.k'), ['fuck']);
  });
  test('a Contains entry spelled out is found from the first letter of the run', () => {
    const f = compileWordFilter([term('fuck', 'PROFANITY', 'CONTAINS')]);
    const [m] = f.scan('x f u c k y').matches;
    assert.equal(m.found, 'x f u c k');
  });
  test('a starred word can start a phrase', () => {
    assert.deepEqual(hits('you s*n of a bitch'), ['son of a bitch']);
  });
  test('letters outside the Basic Multilingual Plane are still joined and compared', () => {
    const f = compileWordFilter([term('𐐨𐐩𐐪'), term('𐐫𐐬𐐭', 'OTHER', 'CONTAINS')]);
    assert.deepEqual(f.scan('𐐨 𐐩 𐐪').matches.map((m) => m.term), ['𐐨𐐩𐐪']);
    assert.deepEqual(f.scan('x 𐐫 𐐬 𐐭 y').matches.map((m) => m.term), ['𐐫𐐬𐐭']);
  });
});
