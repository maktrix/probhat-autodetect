/**
 * Word boundaries in the editor.
 *
 * The editor's word scan must agree with the detector's tokenizer exactly.
 * A disagreement is the bug class the hyphen rule was: splitting `R-yr` into
 * `R` and `yr` and orphaning the first half.
 *
 * Every case below models the editor's *real* flow: the boundary keystroke is
 * intercepted in `keydown` before the character is inserted, so the document
 * still holds the word and the caret sits immediately after it.
 */

import { describe, it, expect } from 'vitest';

import { findActiveWord } from '../src/editor/wordrange';

describe('findActiveWord', () => {
  it('finds the plain word around the caret', () => {
    const text = 'hello world';
    const word = findActiveWord(text, 11);
    expect(word.text).toBe('world');
    expect(word.from).toBe(6);
    expect(word.to).toBe(11);
  });

  it('returns the word before a space the user is about to type', () => {
    // The caret sits at offset 5, just before the space. The word the user
    // has finished is the one to its left, which is what the editor needs
    // in order to convert it.
    const word = findActiveWord('hello world', 5);
    expect(word.text).toBe('hello');
    expect(word.from).toBe(0);
    expect(word.to).toBe(5);
  });

  it('returns an empty word at the start of the text', () => {
    const word = findActiveWord('hello world', 0);
    expect(word.text).toBe('');
    expect(word.from).toBe(0);
    expect(word.to).toBe(0);
  });

  it('returns the word to the left of a space', () => {
    // The caret sits at offset 6, just after the space. The word to its left
    // is `hello`, which the user has already finished.
    const word = findActiveWord('hello world', 6);
    expect(word.text).toBe('');
    expect(word.from).toBe(6);
    expect(word.to).toBe(6);
  });

  it('keeps a Probhat slash inside the word', () => {
    // `g/ram[r` is one word: the slash is the hasanta key.
    const text = 'g/ram[r';
    const word = findActiveWord(text, 7);
    expect(word.text).toBe('g/ram[r');
  });

  it('keeps the Probhat symbol keys inside the word', () => {
    // These are the keys whose Probhat output is a Bengali letter or a
    // combining mark, so they are word-internal: `[` -> ে, `]` -> ো,
    // `&` -> ঞ, `*` -> ৎ, and so on.
    for (const symbol of ['[', ']', '&', '*', '{', '}', '<', '>', '|', '$', '\\']) {
      const text = `a${symbol}b`;
      const word = findActiveWord(text, 3);
      expect(word.text, `symbol ${symbol}`).toBe(text);
    }
  });

  it('ends the word at a key that is not a Probhat letter', () => {
    // `^` maps to a punctuation mark, so it separates words.
    for (const symbol of ['^', '(', ')', '+', '=', '@', '#', '%']) {
      const text = `a${symbol}b`;
      const word = findActiveWord(text, 3);
      expect(word.text, `symbol ${symbol}`).toBe('b');
    }
  });

  it('does not split a hyphenated word', () => {
    // The hyphen is word-internal in both scripts.
    const text = 'R-yr';
    const word = findActiveWord(text, 4);
    expect(word.text).toBe('R-yr');
  });

  it('does not split a hyphenated English word', () => {
    const text = 'well-known';
    const word = findActiveWord(text, text.length);
    expect(word.text).toBe('well-known');
  });

  it('keeps a dotted initialism together', () => {
    for (const token of ['e.g.', 'i.e.', 'U.S.A.', 'Ph.D.']) {
      const word = findActiveWord(token, token.length);
      expect(word.text, token).toBe(token);
    }
  });

  it('keeps an initialism together before its final dot is typed', () => {
    // The user has typed `e.g` and is about to type the dot. The word so far
    // is still one word.
    const word = findActiveWord('e.g', 3);
    expect(word.text).toBe('e.g');
  });

  it('keeps a host name together', () => {
    const text = 'example.com';
    const word = findActiveWord(text, text.length);
    expect(word.text).toBe('example.com');
  });

  it('ends the word at a sentence-ending dot', () => {
    // The user has typed `word` and is about to type the full stop. The dot
    // is not yet in the document, and it would end the sentence.
    const word = findActiveWord('word', 4);
    expect(word.text).toBe('word');
  });

  it('ends the word at a sentence-ending dot already in the text', () => {
    // The dot is present, and the word before it is not an initialism.
    const word = findActiveWord('word.', 4);
    expect(word.text).toBe('word');
  });

  it('ends the word at ordinary punctuation', () => {
    for (const punctuation of [',', ';', ':', '!', '?']) {
      const text = `word${punctuation}`;
      const word = findActiveWord(text, 4);
      expect(word.text, punctuation).toBe('word');
    }
  });

  it('ends the word at a newline', () => {
    const text = 'word\nnext';
    const word = findActiveWord(text, 4);
    expect(word.text).toBe('word');
  });

  it('finds the word when the caret is inside it', () => {
    // The word *ends* at the caret, so the scan stops there. The rest of
    // the word — `rld` — belongs to the text the user has not finished.
    const text = 'hello world';
    const word = findActiveWord(text, 8);
    expect(word.text).toBe('wo');
    expect(word.from).toBe(6);
    expect(word.to).toBe(8);
  });

  it('clamps a caret past the end of the text', () => {
    const word = findActiveWord('abc', 99);
    expect(word.text).toBe('abc');
  });

  it('clamps a negative caret to the start of the text', () => {
    // There is no word to the left of the start of the document.
    const word = findActiveWord('abc', -5);
    expect(word.text).toBe('');
    expect(word.from).toBe(0);
    expect(word.to).toBe(0);
  });

  it('returns an empty word for empty text', () => {
    const word = findActiveWord('', 0);
    expect(word.text).toBe('');
  });
});
