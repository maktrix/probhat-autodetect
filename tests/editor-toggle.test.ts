/**
 * Toggling a word between its Latin and its Bengali form.
 *
 * The revert is exact — the Latin is the keystrokes the user typed — while
 * the toggle to Bengali depends on the detector recognising the word.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { parseEnglishWordlist, parseWordlist } from '../src/core/wordlists';
import type { DetectorWordlists } from '../src/core/detector';
import { planRevert, planToggle } from '../src/editor/toggle';

const DATA_DIR = resolve(__dirname, '..', 'data');

function readList(name: string): string {
  return readFileSync(resolve(DATA_DIR, name), 'utf8');
}

const lists: DetectorWordlists = {
  english: parseEnglishWordlist(readList('words.en.txt')),
  bengali: parseWordlist(readList('words.bn.txt')),
};

describe('planToggle', () => {
  it('converts a Probhat word to Bengali', () => {
    const plan = planToggle(0, 7, 'g/ram[r', lists);
    expect(plan.kind).toBe('to-bengali');
    if (plan.kind !== 'to-bengali') return;
    expect(plan.bengali).toBe('গ্রামের');
    expect(plan.latin).toBe('g/ram[r');
    expect(plan.from).toBe(0);
    expect(plan.to).toBe(7);
  });

  it('does nothing for an empty word', () => {
    const plan = planToggle(0, 0, '', lists);
    expect(plan).toEqual({ kind: 'none', reason: 'empty' });
  });

  it('does nothing for an English word', () => {
    const plan = planToggle(0, 5, 'hello', lists);
    expect(plan.kind).toBe('none');
  });

  it('does nothing for a word that is already Bengali', () => {
    // A Bengali word has no known Latin to toggle back to; only the span
    // store knows that.
    const plan = planToggle(0, 7, 'গ্রামের', lists);
    expect(plan).toEqual({ kind: 'none', reason: 'no-original-latin' });
  });

  it('does nothing for a protected token', () => {
    const plan = planToggle(0, 11, 'example.com', lists);
    expect(plan.kind).toBe('none');
  });
});

describe('planRevert', () => {
  it('restores the exact original Latin', () => {
    const plan = planRevert(0, 7, 'g/ram[r', 'গ্রামের');
    expect(plan.kind).toBe('to-latin');
    if (plan.kind !== 'to-latin') return;
    expect(plan.latin).toBe('g/ram[r');
    expect(plan.bengali).toBe('গ্রামের');
    expect(plan.from).toBe(0);
    expect(plan.to).toBe(7);
  });

  it('does nothing when there is no Latin to restore', () => {
    const plan = planRevert(0, 7, '', 'গ্রামের');
    expect(plan).toEqual({ kind: 'none', reason: 'empty' });
  });

  it('restores a Latin that is longer than the Bengali', () => {
    // The Bengali is usually longer, but the revert does not assume so.
    const plan = planRevert(5, 8, 'abcd', 'ক');
    expect(plan.kind).toBe('to-latin');
    if (plan.kind !== 'to-latin') return;
    expect(plan.latin).toBe('abcd');
  });
});
