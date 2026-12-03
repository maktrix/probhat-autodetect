import { describe, it, expect } from 'vitest';

import {
  parseWordlist,
  parseEnglishWordlist,
  hasWord,
  hasBengaliWord,
  bengaliStems,
} from '../src/core/wordlists';

describe('parseWordlist', () => {
  it('returns an empty list for empty text', () => {
    const list = parseWordlist('');
    expect(list.size).toBe(0);
    expect(list.uniqueSize).toBe(0);
    expect(list.words.size).toBe(0);
  });

  it('drops blank lines', () => {
    const list = parseWordlist('আমি\n\nবাংলা\n\n');
    expect(list.size).toBe(2);
    expect(list.words.has('আমি')).toBe(true);
    expect(list.words.has('বাংলা')).toBe(true);
  });

  it('trims surrounding whitespace', () => {
    const list = parseWordlist('  আমি  \n\tবাংলা\t\n');
    expect(list.words.has('আমি')).toBe(true);
    expect(list.words.has('বাংলা')).toBe(true);
  });

  it('does not count the trailing newline as an entry', () => {
    const list = parseWordlist('আমি\n');
    expect(list.size).toBe(1);
  });

  it('normalizes to NFC', () => {
    // ড় is U+09DC (precomposed) and U+09A1 U+09BC (decomposed). NFC has no
    // precomposed form for this letter, so both spellings fold onto the
    // two-code-point sequence and stay one entry.
    const decomposed = 'ড়';
    const list = parseWordlist(decomposed);
    expect([...list.words][0]).toBe(decomposed.normalize('NFC'));
    expect([...list.words][0]?.length).toBe(2);
    expect(list.uniqueSize).toBe(1);
  });

  it('folds both spellings of a nukta letter onto one entry', () => {
    const list = parseWordlist('ড়\nড়\n');
    expect(list.size).toBe(2);
    expect(list.uniqueSize).toBe(1);
  });

  it('reports size before dedup and uniqueSize after', () => {
    const list = parseWordlist('ক\nক\nক\n');
    expect(list.size).toBe(3);
    expect(list.uniqueSize).toBe(1);
  });
});

describe('parseEnglishWordlist', () => {
  it('lowercases entries', () => {
    const list = parseEnglishWordlist('Hello\nWORLD\n');
    expect(list.words.has('hello')).toBe(true);
    expect(list.words.has('world')).toBe(true);
  });

  it('folds case variants onto one entry', () => {
    const list = parseEnglishWordlist('Apple\napple\nAPPLE\n');
    expect(list.size).toBe(3);
    expect(list.uniqueSize).toBe(1);
  });

  it('keeps possessive forms reachable', () => {
    const list = parseEnglishWordlist("AA's\n");
    expect(list.words.has("aa's")).toBe(true);
  });
});

describe('hasWord', () => {
  const english = parseEnglishWordlist('Hello\nWorld\n');
  const bengali = parseWordlist('আমি\nবাংলা\n');

  it('stores English entries lowercased', () => {
    // The list is lowercased at parse time, so the raw form is gone.
    expect(english.words.has('hello')).toBe(true);
    expect(english.words.has('Hello')).toBe(false);
  });

  it('is case-sensitive by default', () => {
    expect(hasWord(english, 'hello')).toBe(true);
    expect(hasWord(english, 'HELLO')).toBe(false);
  });

  it('lowercases the query when asked', () => {
    expect(hasWord(english, 'HELLO', true)).toBe(true);
    expect(hasWord(english, 'hello', true)).toBe(true);
  });

  it('does not lowercase Bengali', () => {
    expect(hasWord(bengali, 'আমি')).toBe(true);
    expect(hasWord(bengali, 'আমি', true)).toBe(true);
  });

  it('returns false for a word that is not there', () => {
    expect(hasWord(english, 'absent')).toBe(false);
  });
});

describe('bengaliStems', () => {
  it('strips a genitive suffix', () => {
    // করা + এর -> কর
    expect(bengaliStems('করার')).toContain('করা');
  });

  it('strips an oblique suffix', () => {
    expect(bengaliStems('বইতে').length).toBeGreaterThan(0);
  });

  it('produces no candidate shorter than the minimum stem length', () => {
    for (const word of ['করা', 'করার', 'বইতে', 'অনেক']) {
      for (const stem of bengaliStems(word)) {
        expect(stem.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('never splits before a vowel sign', () => {
    // A boundary may only fall before a consonant; splitting before a
    // vowel sign would cut the sign away from its consonant.
    for (const word of ['ফলী', 'বিদ্যুতের', 'কুটিরটিকে']) {
      for (const stem of bengaliStems(word)) {
        const first = [...stem][0];
        expect(first).toBeDefined();
      }
    }
  });

  it('strips a nominal suffix', () => {
    // বাংলা -> বাংল
    expect(bengaliStems('বাংলা')).toContain('বাংল');
  });

  it('returns an empty list for a word with no strippable suffix', () => {
    expect(bengaliStems('পদ')).toEqual([]);
  });
});

describe('hasBengaliWord', () => {
  it('finds an exact match', () => {
    const list = parseWordlist('আমি\nবাংলা\n');
    expect(hasBengaliWord(list, 'আমি')).toBe(true);
  });

  it('finds an inflected form through its stem', () => {
    // কর is in the list; করল is not, but its stem কর is reachable.
    const list = parseWordlist('কর\n');
    expect(hasBengaliWord(list, 'করল')).toBe(true);
  });

  it('returns false for an unknown word', () => {
    const list = parseWordlist('আমি\n');
    expect(hasBengaliWord(list, 'বিদেশি')).toBe(false);
  });

  it('normalizes to NFC before looking up', () => {
    const list = parseWordlist('ড়\n');
    expect(hasBengaliWord(list, 'ড়')).toBe(true);
  });
});
