/**
 * Phase 5 evaluation harness.
 *
 * Measures the two numbers that decide whether the editor is usable:
 *
 *   - **false conversions per 1,000 English words** — an English word the
 *     detector turned into Bengali.
 *   - **missed conversions per 1,000 Probhat Bengali words** — a Probhat
 *     word the detector left in Latin.
 *
 * Both are measured on the mixed corpus in `mixed-corpus.ts`, where English
 * and Probhat share sentences, and recall is also measured on the hand-typed
 * ground truth in `testdata/pairs_combined.tsv`.
 *
 * Run with:  npm run eval
 *
 * The two numbers trade against each other, so the harness prints them
 * together and never reports one without the other. A threshold change that
 * improves one and ruins the other is not an improvement.
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { classify, classifySentence, tokenize } from '../src/core/detector';
import { parseEnglishWordlist, parseWordlist } from '../src/core/wordlists';
import { MIXED_CORPUS, corpusCounts, type CorpusSentence } from './mixed-corpus';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const PAIR_FILES = ['pairs.tsv', 'pairs_combined.tsv'];
const pairFile = PAIR_FILES.map((f) => resolve(root, 'testdata', f)).find((p) =>
  existsSync(p),
);
if (!pairFile) {
  throw new Error(`No pair file found. Looked for: ${PAIR_FILES.join(', ')}`);
}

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

/** A single labelled token and what the detector did with it. */
interface Judgement {
  readonly sentence: string;
  readonly note: string;
  readonly token: string;
  readonly label: 'en' | 'bn';
  readonly verdict: 'probhat' | 'english' | 'unsure';
  readonly converted: string;
  readonly englishKnown: boolean;
  readonly bengaliKnown: boolean;
}

/**
 * Judge every labelled token of a corpus sentence, in context.
 *
 * The corpus is tokenized with the detector's own tokenizer so that the
 * harness and the detector agree about where words begin and end. A
 * mismatch here would silently mislabel the corpus.
 */
function judgeSentence(sentence: CorpusSentence): Judgement[] {
  const text = sentence.tokens.map((t) => t.text).join(' ');
  const tokens = tokenize(text);
  const results = classifySentence(text, lists);

  if (tokens.length !== sentence.tokens.length) {
    throw new Error(
      `Corpus tokenization mismatch in "${sentence.note}".\n` +
        `  expected ${sentence.tokens.length} tokens, tokenizer produced ${tokens.length}.\n` +
        `  corpus: ${text}\n` +
        `  tokens: ${tokens.join(' | ')}`,
    );
  }

  return sentence.tokens.map((token, index) => {
    const result = results[index]!;
    return {
      sentence: text,
      note: sentence.note,
      token: token.text,
      label: token.label,
      verdict: result.label,
      converted: result.converted,
      englishKnown: result.englishKnown,
      bengaliKnown: result.bengaliKnown,
    };
  });
}

const judgements: Judgement[] = MIXED_CORPUS.flatMap(judgeSentence);

// --- The two headline metrics --------------------------------------------

const englishTokens = judgements.filter((j) => j.label === 'en');
const probhatTokens = judgements.filter((j) => j.label === 'bn');

/**
 * A false conversion is an English word the detector called Probhat.
 *
 * An `unsure` verdict is *not* a false conversion: the editor does not
 * convert on `unsure`, so the word stays English, which is the right
 * outcome for an English word.
 */
const falseConversions = englishTokens.filter((j) => j.verdict === 'probhat');

/**
 * A missed conversion is a Probhat word the detector did not call Probhat.
 */
const missedConversions = probhatTokens.filter((j) => j.verdict !== 'probhat');

const perThousand = (count: number, total: number): number =>
  total > 0 ? (count / total) * 1000 : 0;

const falsePerThousand = perThousand(falseConversions.length, englishTokens.length);
const missedPerThousand = perThousand(missedConversions.length, probhatTokens.length);

// --- Recall on the hand-typed ground truth --------------------------------

const pairRows = readFileSync(pairFile, 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => {
    const tab = l.indexOf('\t');
    return { latin: l.slice(0, tab), bengali: l.slice(tab + 1) };
  });

let groundTruthTokens = 0;
let groundTruthDetected = 0;
const groundTruthMissed: Judgement[] = [];

for (const row of pairRows) {
  const tokens = tokenize(row.latin);
  const results = classifySentence(row.latin, lists);
  for (let i = 0; i < tokens.length; i += 1) {
    groundTruthTokens += 1;
    const result = results[i]!;
    if (result.label === 'probhat') {
      groundTruthDetected += 1;
    } else {
      groundTruthMissed.push({
        sentence: row.latin,
        note: 'hand-typed ground truth',
        token: tokens[i]!,
        label: 'bn',
        verdict: result.label,
        converted: result.converted,
        englishKnown: result.englishKnown,
        bengaliKnown: result.bengaliKnown,
      });
    }
  }
}

// --- English false positives over the whole dictionary --------------------
//
// Judged alone, which is the worst case for the detector: no context to
// lean on. This is the number that says whether an English-only document
// survives untouched.

const dictionaryWords = [...lists.english.words].filter((w) => /^[a-z]+$/.test(w));
let dictionaryFalsePositives = 0;
const dictionarySamples: string[] = [];
for (const word of dictionaryWords) {
  if (classify(word, lists).label === 'probhat') {
    dictionaryFalsePositives += 1;
    if (dictionarySamples.length < 20) dictionarySamples.push(word);
  }
}

// --- Report ---------------------------------------------------------------

const pct = (n: number) => `${(n * 100).toFixed(2)}%`;
const counts = corpusCounts(MIXED_CORPUS);

console.log('=== Phase 5 evaluation ===\n');

console.log('Corpora');
console.log(`  mixed corpus sentences:      ${MIXED_CORPUS.length}`);
console.log(`  mixed corpus tokens:         ${counts.total}`);
console.log(`    English (labelled en):     ${counts.en}`);
console.log(`    Probhat (labelled bn):     ${counts.bn}`);
console.log(`  ground-truth sentences:      ${pairRows.length}`);
console.log(`  ground-truth tokens:         ${groundTruthTokens}`);
console.log('');

console.log('HEADLINE METRICS (mixed corpus — English and Probhat in the same sentences)');
console.log(`  false conversions / 1,000 English words:   ${falsePerThousand.toFixed(3)}`);
console.log(`    ${falseConversions.length} of ${englishTokens.length} English words`);
console.log(`  missed conversions / 1,000 Probhat words:  ${missedPerThousand.toFixed(3)}`);
console.log(`    ${missedConversions.length} of ${probhatTokens.length} Probhat words`);
console.log('');

console.log('Ground-truth recall (hand-typed, whole sentences)');
console.log(`  detected:   ${groundTruthDetected} / ${groundTruthTokens}  (${pct(groundTruthDetected / groundTruthTokens)})`);
console.log(`  missed:     ${groundTruthMissed.length}`);
console.log('');

console.log('English false positives (full dictionary, each word judged alone)');
console.log(`  words:            ${dictionaryWords.length.toLocaleString()}`);
console.log(`  false positives:  ${dictionaryFalsePositives}`);
console.log(`  per 1,000 words:  ${perThousand(dictionaryFalsePositives, dictionaryWords.length).toFixed(3)}`);
console.log('');

// --- Error breakdown, so the numbers are actionable ----------------------

if (falseConversions.length > 0) {
  console.log('FALSE CONVERSIONS (English words converted)');
  const byNote = new Map<string, Judgement[]>();
  for (const j of falseConversions) {
    const list = byNote.get(j.note) ?? [];
    list.push(j);
    byNote.set(j.note, list);
  }
  for (const [note, list] of byNote) {
    console.log(`  ${note}`);
    for (const j of list) {
      console.log(
        `    ${JSON.stringify(j.token).padEnd(16)} -> ${JSON.stringify(j.converted).padEnd(20)} ` +
          `en=${j.englishKnown ? 'Y' : 'n'} bn=${j.bengaliKnown ? 'Y' : 'n'}`,
      );
    }
  }
  console.log('');
}

if (missedConversions.length > 0) {
  console.log('MISSED CONVERSIONS (Probhat words left in Latin)');
  const byNote = new Map<string, Judgement[]>();
  for (const j of missedConversions) {
    const list = byNote.get(j.note) ?? [];
    list.push(j);
    byNote.set(j.note, list);
  }
  for (const [note, list] of byNote) {
    console.log(`  ${note}`);
    for (const j of list) {
      console.log(
        `    ${JSON.stringify(j.token).padEnd(16)} verdict=${j.verdict.padEnd(8)} ` +
          `-> ${JSON.stringify(j.converted).padEnd(20)} ` +
          `en=${j.englishKnown ? 'Y' : 'n'} bn=${j.bengaliKnown ? 'Y' : 'n'}`,
      );
    }
  }
  console.log('');
}

if (groundTruthMissed.length > 0) {
  console.log(`GROUND-TRUTH MISSES (first 30 of ${groundTruthMissed.length})`);
  for (const j of groundTruthMissed.slice(0, 30)) {
    console.log(
      `    ${JSON.stringify(j.token).padEnd(16)} verdict=${j.verdict.padEnd(8)} ` +
        `-> ${JSON.stringify(j.converted).padEnd(20)} ` +
        `en=${j.englishKnown ? 'Y' : 'n'} bn=${j.bengaliKnown ? 'Y' : 'n'}`,
    );
  }
  console.log('');
}

if (dictionarySamples.length > 0) {
  console.log('DICTIONARY FALSE POSITIVES (first 20)');
  for (const word of dictionarySamples) console.log(`    ${word}`);
  console.log('');
}
