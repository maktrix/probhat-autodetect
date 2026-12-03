/**
 * Phase 2 evaluation harness.
 *
 * Measures the detector against the hand-typed ground truth:
 *
 *   - recall     on the 249 Probhat sentences in `pairs_combined.tsv`
 *   - precision  on real English, measured over the whole English dictionary
 *
 * Run with:  npm run eval
 *
 * The false-positive rate is measured over every purely-alphabetic word in
 * `data/words.en.txt` (~73,000 words), not a hand-picked sample. A small
 * sample flatters the detector; the full dictionary does not, and it is the
 * number that decides whether the editor is usable.
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { classify, classifySentence, tokenize } from '../src/core/detector';
import { parseEnglishWordlist, parseWordlist } from '../src/core/wordlists';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const PAIR_FILES = ['pairs.tsv', 'pairs_combined.tsv'];
const pairFile = PAIR_FILES.map((f) => resolve(root, 'testdata', f)).find((p) => existsSync(p));
if (!pairFile) throw new Error(`No pair file found. Looked for: ${PAIR_FILES.join(', ')}`);

const DATA_DIR = resolve(root, 'data');

function readList(name: string): string {
  const p = resolve(DATA_DIR, name);
  if (!existsSync(p)) throw new Error(`Missing wordlist: ${p}`);
  return readFileSync(p, 'utf8');
}

const lists = {
  english: parseEnglishWordlist(readList('words.en.txt')),
  bengali: parseWordlist(readList('words.bn.txt')),
};

const raw = readFileSync(pairFile, 'utf8');
const rows = raw
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => {
    const tab = l.indexOf('\t');
    return { latin: l.slice(0, tab), bengali: l.slice(tab + 1) };
  });

// --- Probhat recall ------------------------------------------------------

let probhatTokens = 0;
let probhatDetected = 0;
const missedSamples: string[] = [];

for (const row of rows) {
  const tokens = tokenize(row.latin);
  const results = classifySentence(row.latin, lists);

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    const result = results[i]!;
    probhatTokens += 1;

    if (result.label === 'probhat') {
      probhatDetected += 1;
    } else if (missedSamples.length < 30) {
      missedSamples.push(
        `  ${JSON.stringify(token)} -> label=${result.label} ` +
          `converted=${JSON.stringify(result.converted)} ` +
          `en=${result.englishKnown} bn=${result.bengaliKnown} ` +
          `scores=${JSON.stringify(result.scores)}`,
      );
    }
  }
}

// --- English precision over the whole dictionary -------------------------

const englishWords = [...lists.english.words].filter((w) => /^[a-z]+$/.test(w));
let falsePositives = 0;
const fpSamples: string[] = [];

for (const word of englishWords) {
  const result = classify(word, lists);
  if (result.label === 'probhat') {
    falsePositives += 1;
    if (fpSamples.length < 30) {
      fpSamples.push(
        `  ${JSON.stringify(word)} -> converted=${JSON.stringify(result.converted)} ` +
          `scores=${JSON.stringify(result.scores)}`,
      );
    }
  }
}

// --- English precision over a running-text corpus ------------------------
//
// The dictionary sweep above is the worst case: every word judged on its
// own. In real text a word is judged with its neighbours, which is what
// `classifySentence` provides.

const ENGLISH_CORPUS = `
The quick brown fox jumps over the lazy dog near the riverbank at dawn.
She was reading a book about the history of the ancient kingdom while rain
fell steadily outside the window and the wind rattled the old shutters.
There are many reasons to believe that the economy will improve next year.
He asked whether the committee had approved the proposal before the meeting.
Please send the document to my email address before Friday afternoon.
It is important to remember that every change requires careful consideration.
We went to the market on Sunday and bought fresh vegetables and some fish.
The children were playing outside while their mother prepared lunch inside.
Do you know when the train to the northern capital leaves the station?
Reading books expands the mind and improves vocabulary for everyone.
There was no reason to believe that anything had changed since the last visit.
The committee will meet again on Monday to discuss the budget proposal.
She said that she would come to the party but she never arrived that evening.
He worked as a software engineer at a company that builds software tools.
Most people who travel abroad say that the experience changes their lives.
The report said that the results were mixed and further work was necessary.
We should probably leave now if we want to arrive before the meeting starts.
A small group of students gathered near the entrance to the main building.
The weather forecast predicted rain for the entire weekend across the region.
Please remember to lock the back door when you leave the house tonight.
`.trim();

let corpusFalsePositives = 0;
for (const token of tokenize(ENGLISH_CORPUS)) {
  if (classify(token, lists).label === 'probhat') corpusFalsePositives += 1;
}
const corpusTokens = tokenize(ENGLISH_CORPUS).length;

// --- English precision over hyphenated and mixed English --------------------
//
// The hyphen is word-internal in both scripts, so a hyphenated token is in
// neither dictionary and has to be judged by its parts. These corpora are
// where that judgement is easiest to get wrong, and they caught the biggest
// regression of the phase: treating the hyphen as a Probhat marker sent
// `well-known`, `X-ray` and `COVID-19` down the Probhat branch.

const HYPHENATED_ENGLISH = `
well-known state-of-the-art long-term so-called self-made read-only off-site
up-to-date second-rate all-purpose part-time high-quality low-level
one-time two-way three-dimensional
`.trim();

const MISC_ENGLISH = `
e.g. i.e. U.S.A. Ph.D. COVID-19 H-1N1 A4 X-ray T-shirt re-enter
`.trim();

function countFalsePositives(text: string): { hits: number; total: number; samples: string[] } {
  const tokens = tokenize(text);
  const samples: string[] = [];
  let hits = 0;

  for (const token of tokens) {
    if (classify(token, lists).label === 'probhat') {
      hits += 1;
      if (samples.length < 30) samples.push(`  ${JSON.stringify(token)}`);
    }
  }

  return { hits, total: tokens.length, samples };
}

const hyphenated = countFalsePositives(HYPHENATED_ENGLISH);
const misc = countFalsePositives(MISC_ENGLISH);

// --- Report ---------------------------------------------------------------

const recall = probhatTokens > 0 ? probhatDetected / probhatTokens : 0;
const fpPerThousand =
  englishWords.length > 0 ? (falsePositives / englishWords.length) * 1000 : 0;
const corpusPerThousand =
  corpusTokens > 0 ? (corpusFalsePositives / corpusTokens) * 1000 : 0;

const pct = (n: number) => `${(n * 100).toFixed(2)}%`;

console.log('=== Phase 2 detector evaluation ===\n');
console.log('Wordlists');
console.log(`  English: ${lists.english.uniqueSize.toLocaleString()} entries`);
console.log(`  Bengali: ${lists.bengali.uniqueSize.toLocaleString()} entries`);
console.log('');

console.log('Probhat recall (hand-typed ground truth)');
console.log(`  sentences:   ${rows.length}`);
console.log(`  tokens:      ${probhatTokens}`);
console.log(`  detected:    ${probhatDetected}  (${pct(recall)})`);
console.log(`  missed:      ${probhatTokens - probhatDetected}`);
console.log('');

console.log('English precision (full dictionary, each word judged alone)');
console.log(`  words:             ${englishWords.length.toLocaleString()}`);
console.log(`  false positives:   ${falsePositives}`);
console.log(`  per 1,000 words:   ${fpPerThousand.toFixed(3)}`);
console.log('');

console.log('English precision (running-text corpus)');
console.log(`  words:             ${corpusTokens}`);
console.log(`  false positives:   ${corpusFalsePositives}`);
console.log(`  per 1,000 words:   ${corpusPerThousand.toFixed(3)}`);
console.log('');

console.log('English precision (hyphenated compounds)');
console.log(`  words:             ${hyphenated.total}`);
console.log(`  false positives:   ${hyphenated.hits}`);
console.log('');

console.log('English precision (abbreviations and codes)');
console.log(`  words:             ${misc.total}`);
console.log(`  false positives:   ${misc.hits}`);
console.log('');

if (missedSamples.length > 0) {
  console.log('Missed Probhat tokens (first 30):');
  console.log(missedSamples.join('\n'));
  console.log('');
}

if (fpSamples.length > 0) {
  console.log('English false positives (first 30):');
  console.log(fpSamples.join('\n'));
  console.log('');
}

if (hyphenated.samples.length > 0) {
  console.log('Hyphenated English false positives:');
  console.log(hyphenated.samples.join('\n'));
  console.log('');
}

if (misc.samples.length > 0) {
  console.log('Abbreviation false positives:');
  console.log(misc.samples.join('\n'));
  console.log('');
}
