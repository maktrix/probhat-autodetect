/**
 * The conversion pipeline.
 *
 * The pipeline is the pure orchestration the CodeMirror layer calls. It takes
 * the document, the caret and the boundary character, and returns what should
 * happen: the text change, where it starts and ends, and where the caret
 * ends up.
 *
 * The pipeline models the editor's real flow. The boundary keystroke is
 * intercepted in `keydown`, *before* the character is inserted, so the
 * document still holds the word and the caret sits immediately after it. The
 * plan therefore says "replace this word, and put the boundary character
 * after the Bengali".
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { parseEnglishWordlist, parseWordlist } from '../src/core/wordlists';
import type { DetectorWordlists } from '../src/core/detector';
import { planConversion } from '../src/editor/pipeline';
import { SpanStore } from '../src/editor/spans';

const DATA_DIR = resolve(__dirname, '..', 'data');

function readList(name: string): string {
  return readFileSync(resolve(DATA_DIR, name), 'utf8');
}

const lists: DetectorWordlists = {
  english: parseEnglishWordlist(readList('words.en.txt')),
  bengali: parseWordlist(readList('words.bn.txt')),
};

describe('planConversion', () => {
  it('inserts the boundary character when there is no word', () => {
    const spans = new SpanStore();
    const plan = planConversion('', 0, ' ', lists, spans);
    expect(plan.kind).toBe('insert');
    expect(plan.insert).toBe(' ');
    expect(plan.from).toBe(0);
    expect(plan.to).toBe(0);
    expect(plan.caret).toBe(1);
  });

  it('inserts the boundary character when the caret follows a space', () => {
    const spans = new SpanStore();
    const plan = planConversion('hello ', 6, '.', lists, spans);
    expect(plan.kind).toBe('insert');
    expect(plan.insert).toBe('.');
    expect(plan.caret).toBe(7);
  });

  it('converts a Probhat word and puts the boundary after it', () => {
    const spans = new SpanStore();
    // `g/ram[r` is the ground truth for `গ্রামের`.
    const plan = planConversion('g/ram[r', 7, ' ', lists, spans);
    expect(plan.kind).toBe('convert');
    expect(plan.latin).toBe('g/ram[r');
    expect(plan.bengali).toBe('গ্রামের');
    expect(plan.from).toBe(0);
    expect(plan.to).toBe(7);
    expect(plan.insert).toBe('গ্রামের ');
    // The caret ends after the Bengali *and* the boundary character.
    expect(plan.caret).toBe('গ্রামের '.length);
  });

  it('leaves an English word alone and inserts the boundary', () => {
    const spans = new SpanStore();
    const plan = planConversion('hello', 5, ' ', lists, spans);
    expect(plan.kind).toBe('insert');
    expect(plan.insert).toBe(' ');
    expect(plan.reason).toBeTruthy();
  });

  it('does not convert a protected token', () => {
    const spans = new SpanStore();
    const plan = planConversion('example.com', 11, ' ', lists, spans);
    expect(plan.kind).toBe('insert');
    expect(plan.reason).toBe('protected');
  });

  it('does not re-convert a word that is already Bengali', () => {
    const spans = new SpanStore();
    const plan = planConversion('গ্রামের', 7, ' ', lists, spans);
    expect(plan.kind).toBe('insert');
    expect(plan.reason).toBe('already-bengali');
  });

  it('does not convert a word that overlaps a converted span', () => {
    const spans = new SpanStore();
    spans.record(0, 7, 'g/ram[r', 'গ্রামের');
    const plan = planConversion('গ্রামের', 7, ' ', lists, spans);
    expect(plan.kind).toBe('insert');
  });

  it('converts a word after a converted one', () => {
    const spans = new SpanStore();
    // The document holds the Bengali where the Latin used to be, and the
    // user has typed another Probhat word after it.
    const text = 'গ্রামের In/q/rji*';
    const plan = planConversion(text, text.length, ' ', lists, spans);
    expect(plan.kind).toBe('convert');
    expect(plan.latin).toBe('In/q/rji*');
    expect(plan.from).toBe(text.indexOf('In/q/rji*'));
  });

  it('converts only the word at the caret, not the whole line', () => {
    const spans = new SpanStore();
    const text = 'g/ram[r In/q/rji*';
    const plan = planConversion(text, 7, ' ', lists, spans);
    expect(plan.latin).toBe('g/ram[r');
    expect(plan.from).toBe(0);
    expect(plan.to).toBe(7);
  });

  it('puts the caret after the converted word and the boundary', () => {
    const spans = new SpanStore();
    const plan = planConversion('g/ram[r', 7, '.', lists, spans);
    expect(plan.insert).toBe('গ্রামের.');
    expect(plan.caret).toBe('গ্রামের.'.length);
  });

  it('never converts in always-english mode', () => {
    const spans = new SpanStore();
    const plan = planConversion('g/ram[r', 7, ' ', lists, spans, 'always-english');
    expect(plan.kind).toBe('insert');
    expect(plan.reason).toBe('mode-always-english');
  });

  it('converts every word in always-bangla mode', () => {
    const spans = new SpanStore();
    const plan = planConversion('hello', 5, ' ', lists, spans, 'always-bangla');
    expect(plan.kind).toBe('convert');
  });

  it('keeps the boundary character out of the converted range', () => {
    const spans = new SpanStore();
    const plan = planConversion('g/ram[r', 7, ' ', lists, spans);
    // The replaced range is the word only; the boundary is part of the
    // inserted text.
    expect(plan.to - plan.from).toBe(plan.latin!.length);
  });

  it('resolves an ambiguous word with its sentence context', () => {
    // `na` is English *and* Bengali on its own. The detector's policy is
    // that short or ambiguous words are resolved by their neighbours, not in
    // isolation — and the pipeline supplies the sentence context.
    const spans = new SpanStore();
    const text = 'g/ram[r na janalar';
    const plan = planConversion(text, text.indexOf('na') + 2, ' ', lists, spans);
    expect(plan.kind).toBe('convert');
    expect(plan.latin).toBe('na');
  });
});
