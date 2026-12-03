import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { classify, classifySentence, tokenize, type ContextWord } from '../src/core/detector';
import { parseEnglishWordlist, parseWordlist } from '../src/core/wordlists';

const here = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(here, '..', 'data');

function readList(name: string): string {
  return readFileSync(resolve(DATA_DIR, name), 'utf8');
}

const lists = {
  english: parseEnglishWordlist(readList('words.en.txt')),
  bengali: parseWordlist(readList('words.bn.txt')),
};

describe('tokenize', () => {
  it('splits on whitespace', () => {
    expect(tokenize('one two\tthree\nfour')).toEqual(['one', 'two', 'three', 'four']);
  });

  it('keeps a hyphen inside a word', () => {
    // The hyphen is word-internal in Probhat: `R-yr` becomes ড়-এর.
    expect(tokenize('R-yr')).toEqual(['R-yr']);
  });

  it('keeps a dotted initialism in one token', () => {
    expect(tokenize('e.g. and U.S.A.')).toEqual(['e.g.', 'and', 'U.S.A.']);
  });

  it('splits a sentence-ending dot', () => {
    expect(tokenize('end.')).toEqual(['end']);
  });

  it('keeps Probhat symbol keys inside a word', () => {
    expect(tokenize('g/ram[r')).toEqual(['g/ram[r']);
    expect(tokenize('s&/c')).toEqual(['s&/c']);
  });

  it('drops trailing punctuation', () => {
    expect(tokenize('UT[Cil,')).toEqual(['UT[Cil']);
  });

  it('returns no tokens for empty or separator-only text', () => {
    expect(tokenize('')).toEqual([]);
    expect(tokenize('   ')).toEqual([]);
    expect(tokenize(',.;:')).toEqual([]);
  });
});

describe('classify — English words', () => {
  it('labels an ordinary English word as english', () => {
    const result = classify('computer', lists);
    expect(result.label).toBe('english');
    expect(result.englishKnown).toBe(true);
  });

  it('labels a dotted initialism as english', () => {
    for (const token of ['e.g.', 'i.e.', 'U.S.A.', 'Ph.D.']) {
      expect(classify(token, lists).label).toBe('english');
    }
  });

  it('labels an alphanumeric code as english', () => {
    for (const token of ['COVID-19', 'H-1N1', 'A4']) {
      expect(classify(token, lists).label).toBe('english');
    }
  });

  it('labels a hyphenated English compound as english', () => {
    for (const token of ['well-known', 'state-of-the-art', 'so-called', 'self-made']) {
      expect(classify(token, lists).label).toBe('english');
    }
  });

  it('labels a hyphenated English compound as english in context too', () => {
    const results = classifySentence('a well-known fact about long-term plans', lists);
    expect(results.map((r) => r.label)).toEqual([
      'english',
      'english',
      'english',
      'english',
      'english',
      'english',
    ]);
  });
});

describe('classify — Probhat words', () => {
  it('labels a converted Bengali word as probhat', () => {
    // `baLla` converts to বাংলা, a real Bengali word; it is not English.
    const result = classify('baLla', lists);
    expect(result.label).toBe('probhat');
    expect(result.bengaliKnown).toBe(true);
    expect(result.englishKnown).toBe(false);
  });

  it('labels a word with a hasanta slash as probhat', () => {
    const result = classify('g/ram[r', lists);
    expect(result.label).toBe('probhat');
    expect(result.scores.midWordSymbols).toBeGreaterThan(0);
  });

  it('labels a word with an interior capital as probhat', () => {
    const result = classify('kTpi', lists);
    expect(result.label).toBe('probhat');
    expect(result.scores.oddCapitalsPunctuation).toBeGreaterThan(0);
  });

  it('keeps the hyphen inside a Probhat compound', () => {
    // `R-yr` alone is genuinely ambiguous: `yr` is both English ("yr") and
    // Bengali (এর), and `R` alone is too. The sentence settles it, and the
    // hyphen survives the conversion either way.
    const result = classify('R-yr', lists, ['Uc/carN', 's/pS/t', 'kr[', 'Exane', 'pF[r']);
    expect(result.label).toBe('probhat');
    expect(result.converted).toBe('ড়-এর');
  });
});

describe('classify — hyphen compounds judged by their parts', () => {
  it('is probhat when a part is a Probhat marker', () => {
    expect(classify('&-kar[r', lists).label).toBe('probhat');
    expect(classify('teka-tip/pne', lists).label).toBe('probhat');
  });

  it('is probhat when a part is Bengali-only', () => {
    // `kar` is not an English word but is a valid Bengali word.
    expect(classify('y-kar', lists).label).toBe('probhat');
  });

  it('defers a single-letter compound to the context', () => {
    // `X-ray` and `M-yr` have the same shape; only the sentence separates them.
    const bare = classify('X-ray', lists);
    const inProbhat = classify('X-ray', lists, ['c&/cl', 's/bBab[r', 'In/q/rji*']);
    expect(inProbhat.label).toBe('probhat');
    expect(bare.label).not.toBe('probhat');
  });
});

describe('classify — context resolution', () => {
  it('resolves an ambiguous word by a Probhat marker in the window', () => {
    // `na` is both "na" and না; the neighbouring Probhat markers settle it.
    const result = classify('na', lists, ['c&/cl', 's/bBab[r', 'In/q/rji*', 'vr', 's/Fir']);
    expect(result.label).toBe('probhat');
  });

  it('resolves an ambiguous word by an English neighbour', () => {
    const result = classify('na', lists, ['the', 'quick', 'brown', 'fox', 'jumped']);
    expect(result.label).toBe('english');
  });

  it('keeps an English function word English inside a Probhat sentence', () => {
    const result = classify('of', lists, ['c&/cl', 's/bBab[r', 'In/q/rji*']);
    expect(result.label).toBe('english');
  });

  it('defaults to english when there is no context', () => {
    expect(classify('na', lists).label).toBe('english');
  });

  it('reaches a marker five tokens away', () => {
    // The window reaches five tokens either side, and the density weighs
    // the far marker less than the near ones — but a window that is mostly
    // Probhat still carries the word with it.
    const context = ['c&/cl', 's/bBab[r', 'In/q/rji*', 'vr', 's/Fir'];
    const fiveAway = ['c&/cl', 's/bBab[r', 'In/q/rji*', 'vr', 's/Fir'];
    expect(classify('na', lists, fiveAway).label).toBe('probhat');
    expect(classify('na', lists, context).label).toBe('probhat');
  });

  it('needs the window to be mostly Probhat, not merely to contain a marker', () => {
    // One Probhat word among five English ones is not enough. Under the
    // old rule — "any marker in the window" — this flipped `na` to Probhat
    // and turned every ambiguous English word near a single Probhat word
    // into Bengali.
    const context = ['one', 'two', 'three', 'four', 'c&/cl'];
    expect(classify('na', lists, context).label).toBe('english');
  });

  it('weighs a distant marker less than a near one', () => {
    // The same two markers, at different distances. In the first window they
    // sit next to the word; in the second they sit at the far edge, and the
    // English words in between pull the density below the threshold.
    const near: ContextWord[] = [
      { text: 'c&/cl', offset: -1 },
      { text: 's/bBab[r', offset: 1 },
    ];
    const far: ContextWord[] = [
      { text: 'c&/cl', offset: -5 },
      { text: 'the', offset: -3 },
      { text: 'quick', offset: -2 },
      { text: 'brown', offset: -1 },
      { text: 's/bBab[r', offset: 1 },
    ];
    expect(classify('na', lists, near).label).toBe('probhat');
    expect(classify('na', lists, far).label).toBe('english');
  });

  it('reads only the five-token window around the word', () => {
    // `classifySentence` is what slices the window; `classify` reads every
    // neighbour it is handed. A marker further than five tokens away must
    // not reach the word.
    const sentence = 'c&/cl one two three four five six seven eight nine ten na';
    const results = classifySentence(sentence, lists);
    const naIndex = results.length - 1;
    expect(results[naIndex]?.label).not.toBe('probhat');
  });
});

describe('classifySentence', () => {
  it('returns one classification per token', () => {
    const sentence = 'bangla bhasha niyom khub sundor';
    const tokens = tokenize(sentence);
    const results = classifySentence(sentence, lists);
    expect(results).toHaveLength(tokens.length);
  });

  it('labels a whole Probhat sentence', () => {
    const results = classifySentence('c&/cl s/bBab[r In/q/rji* vr s/Fir Fakf[ parl na', lists);
    const labels = results.map((r) => r.label);
    expect(labels.every((l) => l === 'probhat')).toBe(true);
  });

  it('labels a whole English sentence', () => {
    const results = classifySentence(
      'The committee will meet again on Monday to discuss the budget proposal.',
      lists,
    );
    expect(results.every((r) => r.label === 'english')).toBe(true);
  });
});

describe('classify — reporting', () => {
  it('reports every signal score', () => {
    const result = classify('bangla', lists);
    expect(Object.keys(result.scores).sort()).toEqual([
      'implausibleEnglish',
      'midWordSymbols',
      'notEnglishWord',
      'oddCapitalsPunctuation',
      'validBengaliWord',
    ]);
    for (const value of Object.values(result.scores)) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('reports the converted form', () => {
    expect(classify('baLla', lists).converted).toBe('বাংলা');
  });

  it('keeps the confidence inside 0..1', () => {
    for (const word of ['bangla', 'computer', 'na', 'X-ray', 'g/ram[r']) {
      const result = classify(word, lists);
      expect(result.confidence).toBeGreaterThanOrEqual(0);
      expect(result.confidence).toBeLessThanOrEqual(1);
    }
  });

  it('returns a zero-confidence result for an empty word', () => {
    const result = classify('', lists);
    expect(result.label).toBe('english');
    expect(result.confidence).toBe(0);
  });
});
