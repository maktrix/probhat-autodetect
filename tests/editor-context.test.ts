/**
 * The sentence-scoped context window.
 *
 * The detector resolves an ambiguous word by looking at its neighbours, and
 * the Phase 3 decision scopes that look to the current sentence: bounded by
 * sentence punctuation (`.`, `!`, `?`, `।`, `॥`) and by line breaks.
 */

import { describe, it, expect } from 'vitest';

import {
  CONTEXT_RADIUS,
  buildContext,
  buildSentenceTokens,
  findSentenceBounds,
} from '../src/editor/context';

describe('findSentenceBounds', () => {
  it('finds the whole text when there is no terminator', () => {
    const text = 'one two three';
    expect(findSentenceBounds(text, 4)).toEqual({ from: 0, to: text.length });
  });

  it('stops at a full stop', () => {
    const text = 'First. Second.';
    // The sentence starts at `Second` and ends before the final full stop.
    expect(findSentenceBounds(text, 8)).toEqual({ from: 7, to: 13 });
  });

  it('stops at a Bengali danda', () => {
    const text = 'এক। দুই।';
    expect(findSentenceBounds(text, 5)).toEqual({ from: 4, to: 7 });
  });

  it('stops at a question mark and an exclamation mark', () => {
    expect(findSentenceBounds('Why? Yes.', 6)).toEqual({ from: 5, to: 8 });
    expect(findSentenceBounds('Hi! There.', 6)).toEqual({ from: 4, to: 9 });
  });

  it('stops at a line break', () => {
    const text = 'first line\nsecond line';
    expect(findSentenceBounds(text, 14)).toEqual({ from: 11, to: text.length });
  });

  it('excludes the terminator from the sentence', () => {
    const text = 'First. Second.';
    // The position of the full stop itself.
    const bounds = findSentenceBounds(text, 5);
    expect(text.slice(bounds.from, bounds.to)).toBe('First');
  });
});

describe('buildSentenceTokens', () => {
  it('lists the sentence tokens with their offsets', () => {
    const text = 'the quick brown fox';
    const tokens = buildSentenceTokens(text, 5);
    expect(tokens.map((t) => t.text)).toEqual(['the', 'quick', 'brown', 'fox']);
    expect(tokens[0]).toEqual({ text: 'the', from: 0, to: 3 });
    expect(tokens[1]).toEqual({ text: 'quick', from: 4, to: 9 });
  });

  it('excludes the tokens of the previous sentence', () => {
    const text = 'alpha. bravo charlie';
    const tokens = buildSentenceTokens(text, 12);
    expect(tokens.map((t) => t.text)).toEqual(['bravo', 'charlie']);
  });

  it('excludes the tokens of the next sentence', () => {
    const text = 'bravo charlie. delta';
    const tokens = buildSentenceTokens(text, 3);
    expect(tokens.map((t) => t.text)).toEqual(['bravo', 'charlie']);
  });

  it('shows a converted span as its original Latin', () => {
    // The document now holds Bengali where the Latin used to be: `ami` is
    // three Bengali characters.
    const text = 'na আমি going home';
    const tokens = buildSentenceTokens(text, 12, [
      { from: 3, to: 6, latin: 'ami' },
    ]);
    expect(tokens.map((t) => t.text)).toEqual(['na', 'ami', 'going', 'home']);
  });
});

describe('buildContext', () => {
  it('returns the neighbours of the token, excluding the token itself', () => {
    // The token at offset 8 is `three`. Its neighbours are the two tokens
    // before it and the two after it, nearest first on each side.
    const text = 'one two three four five';
    const context = buildContext(text, 8);
    expect(context).toEqual([
      { text: 'one', offset: -2 },
      { text: 'two', offset: -1 },
      { text: 'four', offset: 1 },
      { text: 'five', offset: 2 },
    ]);
  });

  it('excludes the token being classified', () => {
    const text = 'one two three';
    const context = buildContext(text, 4);
    expect(context.map((c) => c.text)).not.toContain('two');
    expect(context).toEqual([
      { text: 'one', offset: -1 },
      { text: 'three', offset: 1 },
    ]);
  });

  it('limits the window to the sentence', () => {
    // `na` sits in the second sentence; the words before the full stop are
    // not its context.
    const text = 'far away sentences here. na and there';
    const context = buildContext(text, text.indexOf('na'));
    expect(context).toEqual([
      { text: 'and', offset: 1 },
      { text: 'there', offset: 2 },
    ]);
  });

  it('does not reach across a line break', () => {
    const text = 'above the line\nna below';
    const context = buildContext(text, text.indexOf('na') + 1);
    expect(context).toEqual([{ text: 'below', offset: 1 }]);
  });

  it('never returns more than twice the radius', () => {
    const words = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ');
    const context = buildContext(words, words.indexOf('w15') + 2);
    expect(context.length).toBeLessThanOrEqual(CONTEXT_RADIUS * 2);
  });

  it('returns an empty context when there is no token at the position', () => {
    const context = buildContext('   ', 1);
    expect(context).toEqual([]);
  });

  it('uses the Latin form of a converted neighbour', () => {
    // The Bengali has no marker, so the detector would see nothing. The
    // shadow text restores the Latin, which is what the marker logic needs.
    const text = 'na আমি going home';
    const context = buildContext(text, 12, [{ from: 3, to: 6, latin: 'ami' }]);
    expect(context.map((c) => c.text)).toContain('ami');
    expect(context.map((c) => c.text)).not.toContain('going');
  });

  it('reports the distance to each neighbour', () => {
    // The detector weighs a neighbour by how far away it is, so the offset
    // has to survive the trip from the editor to the detector.
    const text = 'one two three four five';
    const context = buildContext(text, 8);
    expect(context.map((c) => c.offset)).toEqual([-2, -1, 1, 2]);
    for (const neighbour of context) {
      expect(Math.abs(neighbour.offset)).toBeLessThanOrEqual(CONTEXT_RADIUS);
    }
  });
});
