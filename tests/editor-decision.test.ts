/**
 * The conversion decision.
 *
 * Everything that decides *whether* a word becomes Bengali lives in one
 * function, so the rules can be checked in one place. The order of the
 * checks matters: a protected token is protected even in always-bangla
 * mode, and a word that already holds Bengali is never touched.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { parseEnglishWordlist, parseWordlist } from '../src/core/wordlists';
import type { DetectorWordlists } from '../src/core/detector';
import { decideConversion } from '../src/editor/decision';

const DATA_DIR = resolve(__dirname, '..', 'data');

function readList(name: string): string {
  return readFileSync(resolve(DATA_DIR, name), 'utf8');
}

const lists: DetectorWordlists = {
  english: parseEnglishWordlist(readList('words.en.txt')),
  bengali: parseWordlist(readList('words.bn.txt')),
};

describe('decideConversion', () => {
  it('refuses an empty word', () => {
    const decision = decideConversion('', [], lists);
    expect(decision.convert).toBe(false);
    expect(decision.reason).toBe('empty');
  });

  it('refuses a word that already holds Bengali', () => {
    const decision = decideConversion('গ্রামের', [], lists);
    expect(decision.convert).toBe(false);
    expect(decision.reason).toBe('already-bengali');
  });

  it('refuses a protected token', () => {
    for (const token of ['example.com', 'https://example.com', 'a@b.com']) {
      const decision = decideConversion(token, [], lists);
      expect(decision.convert, token).toBe(false);
      expect(decision.reason, token).toBe('protected');
    }
  });

  it('refuses every word in always-english mode', () => {
    const decision = decideConversion('g/ram[r', [], lists, 'always-english');
    expect(decision.convert).toBe(false);
    expect(decision.reason).toBe('mode-always-english');
  });

  it('refuses a protected token even in always-bangla mode', () => {
    // Protection is not a mode: a URL is never prose.
    const decision = decideConversion('example.com', [], lists, 'always-bangla');
    expect(decision.convert).toBe(false);
    expect(decision.reason).toBe('protected');
  });

  it('converts a Probhat word in auto mode', () => {
    const decision = decideConversion('g/ram[r', [], lists);
    expect(decision.convert).toBe(true);
    expect(decision.bengali).toBe('গ্রামের');
    expect(decision.classification?.label).toBe('probhat');
  });

  it('converts an English word in always-bangla mode', () => {
    const decision = decideConversion('hello', [], lists, 'always-bangla');
    expect(decision.convert).toBe(true);
    expect(decision.bengali).toBeTruthy();
  });

  it('leaves an English word alone in auto mode', () => {
    const decision = decideConversion('hello', [], lists);
    expect(decision.convert).toBe(false);
    expect(decision.reason).toMatch(/^label-/);
  });

  it('reports the classification even when it does not convert', () => {
    const decision = decideConversion('hello', [], lists);
    expect(decision.classification).not.toBeNull();
    expect(decision.classification?.scores).toBeDefined();
  });

  it('resolves an ambiguous word with its context', () => {
    // `na` alone is unsure; with Probhat neighbours it resolves.
    const alone = decideConversion('na', [], lists);
    const withContext = decideConversion('na', ['g/ram[r', 'janalar'], lists);
    expect(alone.convert).toBe(false);
    expect(withContext.convert).toBe(true);
  });
});
