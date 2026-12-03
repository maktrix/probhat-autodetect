/**
 * Phase 2 ground truth, run as part of `npm test`.
 *
 * `tests/detector.eval.ts` measures the detector against the same 249
 * hand-typed sentences, but it is a reporting script, not a test: nothing
 * fails when recall drops. This file closes that gap — the detector's
 * recall and its per-token verdicts are now guarded by the test suite, so a
 * regression is a red build rather than a number someone has to remember to
 * look at.
 *
 * The converter's own coverage of the same file lives in
 * `tests/converter.test.ts`; this file is about the *detector*.
 *
 * The Bengali column of the ground truth is the human's own typing. It is
 * never edited here, and neither is `probhat-map.json`. When a token is
 * missed, the failure message names the token so it can be judged.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { classifySentence, tokenize } from '../src/core/detector';
import { convert } from '../src/core/converter';
import { parseEnglishWordlist, parseWordlist } from '../src/core/wordlists';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const testdataDir = resolve(root, 'testdata');
const dataDir = resolve(root, 'data');

/**
 * The Phase 0 prompt names `pairs.tsv`; the committed file is
 * `pairs_combined.tsv`. Accept either so the test tracks the ground truth
 * regardless of its name.
 */
const PAIR_FILES = ['pairs.tsv', 'pairs_combined.tsv'];
const pairFile = PAIR_FILES.map((f) => resolve(testdataDir, f)).find((p) => existsSync(p));

if (!pairFile) {
  throw new Error(
    `No pair file found in ${testdataDir}. Looked for: ${PAIR_FILES.join(', ')}`,
  );
}

interface Pair {
  line: number;
  latin: string;
  bengali: string;
}

function loadPairs(file: string): Pair[] {
  const raw = readFileSync(file, 'utf8');
  const pairs: Pair[] = [];

  raw.split('\n').forEach((line, index) => {
    if (!line.trim()) return;

    const tab = line.indexOf('\t');
    if (tab === -1) {
      throw new Error(`${file}:${index + 1} has no tab separator`);
    }

    pairs.push({
      line: index + 1,
      latin: line.slice(0, tab),
      bengali: line.slice(tab + 1),
    });
  });

  return pairs;
}

function readWordlist(name: string): string {
  const path = resolve(dataDir, name);
  if (!existsSync(path)) {
    throw new Error(
      `Missing wordlist: ${path}\n` +
        `The detector cannot run without it. See README.md, "Reference assets".`,
    );
  }
  return readFileSync(path, 'utf8');
}

const pairs = loadPairs(pairFile);

const lists = {
  english: parseEnglishWordlist(readWordlist('words.en.txt')),
  bengali: parseWordlist(readWordlist('words.bn.txt')),
};

/**
 * Every Latin token in the ground truth, with the sentence it came from.
 *
 * The ground truth is Probhat all the way through — every Latin column is
 * Bengali typed on an English keyboard — so every token in it must be
 * detected as Probhat. There are no English words to exempt.
 */
interface TokenCase {
  line: number;
  token: string;
  index: number;
}

const tokenCases: TokenCase[] = [];

for (const pair of pairs) {
  const tokens = tokenize(pair.latin);
  tokens.forEach((token, index) => {
    tokenCases.push({ line: pair.line, token, index });
  });
}

describe('ground truth file', () => {
  it('loads the full hand-typed set', () => {
    expect(pairs.length).toBe(249);
  });

  it('tokenizes into a substantial corpus', () => {
    expect(tokenCases.length).toBeGreaterThan(2000);
  });

  it('has one tab-separated Latin/Bengali split per row', () => {
    for (const pair of pairs) {
      expect(pair.bengali, `line ${pair.line}`).not.toContain('\t');
      expect(pair.latin, `line ${pair.line}`).not.toContain('\t');
    }
  });
});

describe('detector recall on the hand-typed ground truth', () => {
  it('detects every token as probhat', () => {
    const missed: string[] = [];

    for (const pair of pairs) {
      const results = classifySentence(pair.latin, lists);
      const tokens = tokenize(pair.latin);

      tokens.forEach((token, index) => {
        const result = results[index];
        if (result?.label !== 'probhat') {
          missed.push(
            `  line ${pair.line} token ${index}: ${JSON.stringify(token)} -> ` +
              `${result?.label ?? 'no result'} ` +
              `(en=${result?.englishKnown ?? '?'} bn=${result?.bengaliKnown ?? '?'})`,
          );
        }
      });
    }

    if (missed.length > 0) {
      throw new Error(
        `${missed.length} of ${tokenCases.length} ground-truth tokens were not ` +
          `detected as Probhat.\n` +
          `Neither probhat-map.json nor the pair file was modified.\n\n` +
          `${missed.join('\n')}`,
      );
    }

    expect(missed).toHaveLength(0);
  });

  it('misses no token', () => {
    // The same assertion in aggregate, so the headline number is a test too.
    let detected = 0;

    for (const pair of pairs) {
      const results = classifySentence(pair.latin, lists);
      for (const result of results) {
        if (result.label === 'probhat') detected += 1;
      }
    }

    expect(detected).toBe(tokenCases.length);
  });
});

describe('detector and converter agree with the ground truth', () => {
  it('converts every sentence to the ground-truth Bengali', () => {
    // The converter's own coverage of this file lives in
    // `tests/converter.test.ts`; the check is repeated here so this file
    // stands on its own as the Phase 2 guardrail.
    //
    // The conversion is done on the whole line, not token by token: the
    // ground truth keeps punctuation attached to its words (`স্ক,`) and
    // sometimes doubles a space, and tokenizing would lose both.
    const mismatches: string[] = [];

    for (const pair of pairs) {
      const actual = convert(pair.latin);

      if (actual !== pair.bengali) {
        mismatches.push(
          `  line ${pair.line}\n` +
            `    latin:    ${JSON.stringify(pair.latin)}\n` +
            `    expected: ${JSON.stringify(pair.bengali)}\n` +
            `    actual:   ${JSON.stringify(actual)}`,
        );
      }
    }

    if (mismatches.length > 0) {
      throw new Error(
        `${mismatches.length} of ${pairs.length} sentences did not convert to ` +
          `the ground-truth Bengali.\n` +
          `Neither probhat-map.json nor the pair file was modified.\n\n` +
          `${mismatches.join('\n')}`,
      );
    }

    expect(mismatches).toHaveLength(0);
  });

  it('converts a token the same way the whole line does', () => {
    // The detector reports a converted form per token, and the editor will
    // use that per-token form rather than re-converting the line. So the
    // per-token conversion must agree with the line conversion, otherwise
    // the editor would render a sentence differently from the converter
    // does — a silent discrepancy between two halves of one pipeline.
    //
    // Only tokens that the tokenizer treats as words are compared. A token
    // that is just punctuation (`স্ক,`) is a different thing from the
    // Bengali word beside it, and the ground truth keeps the comma
    // attached.
    const mismatches: string[] = [];

    for (const pair of pairs) {
      const tokens = tokenize(pair.latin);
      const results = classifySentence(pair.latin, lists);

      tokens.forEach((token, index) => {
        // A token that is only punctuation is not a word to convert.
        if (!/[A-Za-z]/.test(token)) return;

        const lineConverted = convert(token);
        const tokenConverted = results[index]?.converted;

        if (lineConverted !== tokenConverted) {
          mismatches.push(
            `  line ${pair.line} token ${index}: ${JSON.stringify(token)}\n` +
              `    expected: ${JSON.stringify(lineConverted)}\n` +
              `    actual:   ${JSON.stringify(tokenConverted)}`,
          );
        }
      });
    }

    if (mismatches.length > 0) {
      throw new Error(
        `${mismatches.length} tokens converted differently on their own than ` +
          `in their sentence.\n` +
          `Neither probhat-map.json nor the pair file was modified.\n\n` +
          `${mismatches.slice(0, 20).join('\n')}`,
      );
    }

    expect(mismatches).toHaveLength(0);
  });
});
