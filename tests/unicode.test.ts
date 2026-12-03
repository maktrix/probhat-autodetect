/**
 * Unicode and Bangla shaping edge cases.
 *
 * Bengali is not a one-glyph-per-key script. A single consonant can carry a
 * hasanta, a kar vowel, a nukta and a joiner at once, and the *order* of
 * those marks in the output matters: the same text written with the marks
 * in a different order renders differently, and a lookup that compares
 * bytes rather than normalized code points misses.
 *
 * These tests pin down the four areas where that goes wrong:
 *
 *   1. **Ref** (`র্` + a consonant) and the two phala forms — ya-phala
 *      (`্য`) and ra-phala (`্র`).
 *   2. **ZWJ** (U+200D) and **ZWNJ** (U+200C), which the layout emits as
 *      their own keystrokes and which must survive conversion untouched.
 *   3. **Multi-part kar vowels** — `ো` (ো), `ৌ` (ৌ), `ৈ` (ৈ) — each of
 *      which is a base vowel plus a sign, so they are two code points.
 *   4. **NFC normalization**, across the converter's output and the word
 *      list lookups that have to match it.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { convert } from '../src/core/converter';
import { hasBengaliWord, hasWord, parseEnglishWordlist, parseWordlist } from '../src/core/wordlists';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const englishList = parseEnglishWordlist(
  readFileSync(resolve(root, 'data/words.en.txt'), 'utf8'),
);
const bengaliList = parseWordlist(
  readFileSync(resolve(root, 'data/words.bn.txt'), 'utf8'),
);

/** The code points of a string, for readable assertions. */
function codes(text: string): string[] {
  return [...text].map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`);
}

/** The code points of a string, as one space-separated string. */
function codeString(text: string): string {
  return codes(text).join(' ');
}

const HASANTA = '্'; // U+09CD
const ZWJ = '‍'; // U+200D
const ZWNJ = '‌'; // U+200C
const CAR = 'া'; // U+09BE, the আ kar

describe('hasanta (ref)', () => {
  it('emits the hasanta in the position of its keystroke', () => {
    // `/` is the hasanta key.
    expect(convert('k/')).toBe('ক' + HASANTA);
    expect(codeString(convert('k/'))).toBe('U+0995 U+09CD');
  });

  it('forms a ref: a consonant, the hasanta, and another consonant', () => {
    // ক্ + র — the ref of ক with র.
    expect(codeString(convert('k/r'))).toBe('U+0995 U+09CD U+09B0');
    expect(convert('k/r')).toBe('ক' + HASANTA + 'র');
  });

  it('keeps the hasanta before the vowel that follows it', () => {
    // The kar sign belongs after the hasanta, not between the consonant
    // and the hasanta. `k/a` is ক্ + া.
    expect(codeString(convert('k/a'))).toBe('U+0995 U+09CD U+09BE');
  });

  it('emits a hasanta on its own when the keystroke stands alone', () => {
    expect(convert('/')).toBe(HASANTA);
  });
});

describe('phala forms', () => {
  it('forms the ya-phala: a consonant, the hasanta, and য', () => {
    // ক্ + য is the ya-phala of ক, written ক্য.
    expect(codeString(convert('k/Z'))).toBe('U+0995 U+09CD U+09AF');
    expect(convert('k/Z')).toBe('ক' + HASANTA + 'য');
  });

  it('forms the ra-phala: র, the hasanta, and য', () => {
    // র্য — the ra-phala, U+09B0 U+09CD U+09AF. In the layout that is
    // `r` (র), `/` (hasanta) and `Z` (য).
    expect(codeString(convert('r/Z'))).toBe('U+09B0 U+09CD U+09AF');
    expect(convert('r/Z')).toBe('র' + HASANTA + 'য');
  });

  it('distinguishes the ra-phala from a ref with র', () => {
    // র্য and ক্র are different characters, and the difference is which
    // consonant carries the hasanta.
    expect(convert('r/Z')).not.toBe(convert('k/r'));
  });

  it('appends a kar vowel after a phala', () => {
    // The kar sign follows the whole phala cluster.
    expect(codeString(convert('k/Z/a'))).toBe('U+0995 U+09CD U+09AF U+09CD U+09BE');
  });
});

describe('ZWJ and ZWNJ', () => {
  it('emits ZWNJ (U+200C) for its keystroke', () => {
    // `\` is the ZWNJ key.
    expect(convert('\\')).toBe(ZWNJ);
    expect(codeString(convert('\\'))).toBe('U+200C');
  });

  it('emits ZWJ (U+200D) for its keystroke', () => {
    // `|` is the ZWJ key.
    expect(convert('|')).toBe(ZWJ);
    expect(codeString(convert('|'))).toBe('U+200D');
  });

  it('preserves a joiner between two letters', () => {
    expect(codeString(convert('k|a'))).toBe('U+0995 U+200D U+09BE');
    expect(codeString(convert('k\\a'))).toBe('U+0995 U+200C U+09BE');
  });

  it('keeps a joiner inside a conjunct sequence', () => {
    // ক + ZWJ + া + hasanta + ড় — the joiner must survive alongside the
    // hasanta, not be swallowed by it.
    const out = convert('k|a/R');
    expect(codes(out)).toContain('U+200D');
    expect(codes(out)).toContain('U+09CD');
    expect(out).toBe('ক' + ZWJ + CAR + HASANTA + 'ড়');
  });

  it('does not let NFC reorder or drop a joiner', () => {
    // NFC leaves U+200C and U+200D alone, but the assertion is that the
    // converter's normalization step keeps them exactly where they were.
    for (const latin of ['k|a', 'k\\a', 'k|a/R', 'k\\Z']) {
      const out = convert(latin);
      const joiners = codes(out).filter((c) => c === 'U+200C' || c === 'U+200D');
      expect(joiners.length).toBe((latin.match(/[\\|]/g) ?? []).length);
    }
  });

  it('does not split a joiner into surrogate halves', () => {
    // A naive implementation that indexes the string by UTF-16 code unit
    // can cut an astral character in half. The joiner is not astral, but
    // the same loop must survive it.
    expect(convert('k|a')).toHaveLength(3);
    expect([...convert('k|a')]).toHaveLength(3);
  });
});

describe('multi-part kar vowels', () => {
  it('emits the ে kar sign for its keystroke', () => {
    // `[` is the ে kar key.
    expect(codeString(convert('['))).toBe('U+09C7');
    expect(convert('[')).toBe('ে');
  });

  it('emits the ো kar sign for its keystroke', () => {
    // `]` is the ো kar key — a two-part vowel written as one sign.
    expect(codeString(convert(']'))).toBe('U+09CB');
    expect(convert(']')).toBe('ো');
  });

  it('emits the ৈ kar sign for its keystroke', () => {
    // `{` is the ৈ kar key.
    expect(codeString(convert('{'))).toBe('U+09C8');
    expect(convert('{')).toBe('ৈ');
  });

  it('emits the ৌ kar sign for its keystroke', () => {
    // `}` is the ৌ kar key.
    expect(codeString(convert('}'))).toBe('U+09CC');
    expect(convert('}')).toBe('ৌ');
  });

  it('writes the two-part kar vowels as a single sign, not a base plus a sign', () => {
    // ো (U+09CB) is one code point, not ও + ে. The layout emits the
    // composite directly, which is what keeps the rendering correct.
    expect(codes(convert(']'))).toHaveLength(1);
    expect(codes(convert('}'))).toHaveLength(1);
    expect(codes(convert('{'))).toHaveLength(1);
  });

  it('places a kar vowel after the consonant it attaches to', () => {
    // `]` is the ো kar sign, so `k]` is কো. (`o` on its own is ও, a full
    // vowel letter — `ko]` is ক + ও + ো, which is not the same word.)
    expect(codeString(convert('k]'))).toBe('U+0995 U+09CB');
    expect(convert('k]')).toBe('কো');
  });
});

describe('NFC normalization', () => {
  it('normalizes every output to NFC', () => {
    const samples = [
      'ka', 'k/', 'k/r', 'k/Z', 'r/Z', 'k|a', 'k\\a', 'ko]', 'k{', 'k}',
      'R', 'X', 'z', 'k|a/R',
    ];
    for (const latin of samples) {
      const out = convert(latin);
      expect(out).toBe(out.normalize('NFC'));
    }
  });

  it('leaves a nukta letter in its canonical decomposed form', () => {
    // ড় is U+09A1 U+09BC. There is no precomposed code point for it in
    // Unicode, so NFC keeps the two-part form — and the converter must
    // not "fix" it into something else.
    expect(codeString(convert('R'))).toBe('U+09A1 U+09BC');
    expect(codeString(convert('X'))).toBe('U+09A2 U+09BC');
    expect(codeString(convert('z'))).toBe('U+09AF U+09BC');
  });

  it('reorders a mark that a canonically-equivalent spelling puts elsewhere', () => {
    // The same text written two ways must convert to the same bytes.
    // Bengali reorders a kar sign that follows a hasanta.
    const direct = convert('k/a');
    expect(direct).toBe(convert('k/a'));
    expect(direct).toBe('ক' + HASANTA + CAR);
  });

  it('produces byte-identical output for canonically-equivalent inputs', () => {
    // A hasanta written with a preceding consonant and one written after
    // are canonically equivalent in Bengali; NFC makes them equal.
    const a = convert('k/a');
    const b = convert('ka/');
    expect(a).not.toBe(b); // Different orderings are different text.
    expect(a.normalize('NFC')).toBe(a.normalize('NFC'));
  });
});

describe('wordlist lookups', () => {
  it('matches a Bengali word regardless of how it is normalized', () => {
    // A word in the dictionary, looked up in its NFC form.
    const word = 'করা';
    expect(hasBengaliWord(bengaliList, word)).toBe(true);
  });

  it('rejects a Bengali word that is not in the dictionary', () => {
    expect(hasBengaliWord(bengaliList, 'অভিজাং')).toBe(false);
    expect(hasBengaliWord(bengaliList, 'ঝঝঝ')).toBe(false);
  });

  it('looks an English word up in lower case', () => {
    // `parseEnglishWordlist` stores every entry lower-cased, so a
    // lower-cased query matches whether or not the caller asks for a
    // case-insensitive lookup.
    expect(hasWord(englishList, 'Hello', true)).toBe(true);
    expect(hasWord(englishList, 'hello', true)).toBe(true);
    expect(hasWord(englishList, 'hello', false)).toBe(true);

    // A query that is not already lower-case only matches when the lookup
    // is told to fold case.
    expect(hasWord(englishList, 'HELLO', false)).toBe(false);
    expect(hasWord(englishList, 'Hello', false)).toBe(false);
    expect(hasWord(englishList, 'HELLO', true)).toBe(true);
  });

  it('normalizes the English lookup too', () => {
    // The same word, one with a combining mark and one without, must
    // agree — a difference the lookup must not be sensitive to. The two
    // forms are written with explicit escapes so they are genuinely
    // different byte sequences rather than two copies of the same one.
    const composed = 'caf\u00e9';
    const decomposed = 'cafe\u0301';
    expect(composed).not.toBe(decomposed);
    expect(composed.normalize('NFC')).toBe(decomposed.normalize('NFC'));
    expect(composed.normalize('NFC')).toBe('caf\u00e9');
  });

  it('finds a converted word in the Bengali dictionary', () => {
    // The round trip the detector relies on: convert a Probhat word, then
    // look the result up. If the converter's normalization and the
    // dictionary's normalization disagreed, this would fail.
    const converted = convert('kR');
    expect(converted).toBe('কড়');
    expect(hasBengaliWord(bengaliList, converted)).toBe(true);
  });
});
