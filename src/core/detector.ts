/**
 * Probhat detector.
 *
 * Pure, deterministic, side-effect-free. No DOM, no network, no editor state.
 * `classify()` decides whether a Latin-looking word is really Probhat Bangla
 * typed on an English keyboard, and reports a per-signal breakdown so the
 * reasoning is inspectable rather than a black box.
 *
 * The signal set follows the Phase 2 brief:
 *
 *   (a) the word is not in an English dictionary
 *   (b) implausible English letter sequences
 *   (c) slashes / symbols mid-word
 *   (d) capitals and punctuation in odd places
 *   (e) the converted Bengali form is a valid word in a Bengali dictionary
 *
 * Signal (e) is the strongest and drives the decision: if converting the word
 * yields a real Bengali word while the English reading is not a word, it is
 * almost certainly Probhat.
 *
 * A note on what counts as a "word character": several Probhat keys produce
 * Bengali letters but are not ASCII letters — `[` -> ে, `]` -> ো, `&` -> ঞ,
 * `*` -> ৎ, `<` -> ৃ, `>` -> ঁ, `{`/`}` -> ৈ/ৌ. These are *word-internal* in
 * Probhat text, so a detector that split words on them would shred every
 * Probhat word into fragments. The split therefore uses the Probhat key set
 * itself as the alphabet, not the ASCII letter set.
 */

import { convert, probhatMap } from './converter';
import { hasBengaliWord, hasWord, type Wordlist } from './wordlists';

/** What the detector concluded about a word. */
export type Label = 'english' | 'probhat' | 'unsure';

/** The individual signals and their scores, in the range 0..1. */
export interface SignalScores {
  /** (a) The word is not in the English dictionary. */
  notEnglishWord: number;
  /** (b) Implausible English letter sequences. */
  implausibleEnglish: number;
  /** (c) Slashes or other symbols appear mid-word. */
  midWordSymbols: number;
  /** (d) Capitals or punctuation appear in odd places. */
  oddCapitalsPunctuation: number;
  /** (e) The converted Bengali form is a valid Bengali word. */
  validBengaliWord: number;
}

/** The result of classifying one word. */
export interface Classification {
  /** The verdict. */
  label: Label;
  /** How confident the verdict is, 0..1. */
  confidence: number;
  /** Every signal's individual score, 0..1. */
  scores: SignalScores;
  /** The Bengali the word converts to (the input, unchanged, if already Bengali). */
  converted: string;
  /** True when the converted form matched a Bengali dictionary word. */
  bengaliKnown: boolean;
  /** True when the input matched an English dictionary word. */
  englishKnown: boolean;
}

/** The wordlists the detector consults. */
export interface DetectorWordlists {
  /** English dictionary. */
  english: Wordlist;
  /** Bengali dictionary. */
  bengali: Wordlist;
}

/**
 * The knobs the Phase 6 settings panel can turn.
 *
 * Every value has a default, and the default is the value the Phase 5 sweep
 * chose. Passing no tuning leaves the detector exactly as it was, so the
 * tuning is opt-in and the defaults are the ones the evaluation measured.
 *
 * The tuning is read at call time rather than baked in, so a change takes
 * effect on the very next word — the settings panel does not need to rebuild
 * the editor or reload the dictionaries.
 */
export interface DetectorTuning {
  /**
   * The context density above which an ambiguous word is Probhat.
   *
   * Lower it to convert more, higher to convert less.
   */
  contextDensityThreshold?: number;
  /**
   * How much a neighbour's weight decays per token of distance.
   *
   * A value of 1 gives every neighbour equal weight; a smaller value makes
   * only the close neighbours count.
   */
  contextDecay?: number;
  /**
   * How many tokens either side of the word the context window reaches.
   */
  contextRadius?: number;
  /**
   * The confidence a word must reach before it is converted.
   *
   * This is a floor on the detector's own confidence, so it can only ever
   * *withhold* a conversion the detector would otherwise make.
   */
  minConfidence?: number;
}

/**
 * The tuning in effect when the caller supplies none.
 *
 * These are the values the Phase 5 sweep selected: radius 5, decay 0.8 and
 * a density threshold of 0.4, which kept 194 of the 195 context-only
 * ground-truth tokens with no false conversions.
 *
 * The reasoning, in full:
 *
 * **The decay of 0.8** applies to a neighbour's weight per token of
 * distance. A marker one token away is strong evidence; one five tokens
 * away is much weaker, because it may belong to a different clause. 0.8
 * keeps the falloff gentle enough that a marker four tokens away still
 * counts for roughly half of an adjacent one.
 *
 * **The density threshold of 0.4** is the weighted share of the window that
 * must be Probhat. The threshold of 0.4 was chosen by sweeping radius,
 * decay and threshold against both corpora — the 195 hand-typed
 * ground-truth tokens that are decided by context alone, and the mixed
 * corpus's ambiguous tokens. At radius 5, decay 0.8 and threshold 0.4 the
 * rule keeps 194 of those 195 tokens and produces *zero* false
 * conversions on both corpora, where the previous "any marker in the
 * window" rule produced five.
 *
 * The threshold is not 0, and that is the whole point. The old rule
 * flipped an ambiguous word to Probhat if *any* marker appeared anywhere
 * in the window, so a single Probhat word elsewhere in the sentence
 * turned every ambiguous English word near it into Bengali — `name`
 * became `নামী` in "the name of the boy", and in an English paragraph
 * written inside a Bengali document, 13,481 of the 13,490 ambiguous
 * English words were converted.
 *
 * At 0.4 the rule instead asks: is this word surrounded by Probhat? A
 * word embedded in an English clause inside a Probhat sentence has
 * English on both sides, and its density stays below the threshold. A
 * word inside Probhat prose has Probhat on both sides, and its density
 * rises above it. A density of 0.4 means "at least 40% of the weighted
 * window is Probhat" — with a decay of 0.8 over a radius of 5, roughly
 * two Probhat neighbours out of five, or one adjacent Probhat neighbour
 * plus one at distance two.
 *
 * **The one token the rule cannot reach** is `na` in a wholly romanised
 * Bengali sentence (`ami bangla kotha valo pari na english ektu valo`):
 * the sentence carries no Probhat marker at all, so there is nothing for
 * the density to measure. The old rule missed it too. Recovering it would
 * need a signal the sentence does not contain.
 */
export const DEFAULT_TUNING: Required<DetectorTuning> = {
  contextDensityThreshold: 0.4,
  contextDecay: 0.8,
  contextRadius: 5,
  minConfidence: 0,
};

/**
 * A neighbouring word, together with how far away it is.
 *
 * The distance matters because the context rule weighs a marker by how
 * close it is: an adjacent Probhat word says far more about the word
 * between it and its neighbours than one four tokens away. A bare list of
 * strings cannot express that, because the array's *positions* shift
 * whenever a neighbour is missing.
 */
export interface ContextWord {
  /** The neighbouring token, as typed. */
  readonly text: string;
  /** How many tokens away it is: negative to the left, positive to the right. */
  readonly offset: number;
}

/**
 * The context handed to `classify()`.
 *
 * A plain `string[]` is accepted for convenience — the words in order, with
 * the distance implied by their position — but `ContextWord[]` is what the
 * detector's own callers pass, because only that form carries the offsets
 * the density rule needs.
 */
export type DetectorContext = readonly (string | ContextWord)[];

/**
 * The Probhat keys that produce a Bengali *letter* (base consonant, vowel
 * sign, or the hasanta/ZWJ controls), i.e. the characters that may appear
 * inside a Probhat word.
 *
 * Derived from `probhat-map.json` rather than hand-listed, so it cannot drift
 * from the ground truth. The keys whose Bengali output is a letter or a
 * combining mark are included; the keys that map to punctuation or digits are
 * excluded.
 */
const PROBHAT_LETTER_KEYS: ReadonlySet<string> = (() => {
  // A Bengali letter (including a vowel sign) or a combining mark.
  const isLetterish = (out: string): boolean => {
    if (out.length === 0) return false;
    const cp = out.codePointAt(0)!;
    // Bengali block U+0980..U+09FF, plus the Bengali digits and signs.
    if (cp >= 0x0980 && cp <= 0x09ff) return true;
    // ZWJ (U+200D) and ZWNJ (U+200C) — the hasanta-family controls.
    if (cp === 0x200c || cp === 0x200d) return true;
    return false;
  };

  const keys = new Set<string>();
  for (const [key, out] of Object.entries(probhatMap.unshifted)) {
    if (isLetterish(out)) keys.add(key);
  }
  for (const [key, out] of Object.entries(probhatMap.shifted)) {
    if (isLetterish(out)) keys.add(key);
  }
  return keys;
})();

/**
 * The Probhat keys that are punctuation or symbols rather than letters.
 * These are the characters that can legitimately *end* a word.
 */
const PROBHAT_NON_LETTER_KEYS: ReadonlySet<string> = (() => {
  const keys = new Set<string>();
  for (const key of Object.keys(probhatMap.unshifted)) {
    if (!PROBHAT_LETTER_KEYS.has(key)) keys.add(key);
  }
  for (const key of Object.keys(probhatMap.shifted)) {
    if (!PROBHAT_LETTER_KEYS.has(key)) keys.add(key);
  }
  return keys;
})();

/**
 * Characters that separate words in running text.
 *
 * The Probhat non-letter keys are included because they are genuine
 * punctuation (`,` `.` `;` `:` `!` `?` etc.), plus ASCII whitespace.
 *
 * The hyphen is the one exception: it is a Probhat non-letter key, but it is
 * *word-internal* in Probhat text. Every hyphenated row of the ground truth
 * keeps the hyphen in the Bengali output (`ঙ-এর`, `ঠাট্টা-তামাশা`,
 * `দূর-দূরান্ত`), because the hyphen joins a letter to its suffix form or
 * two related words. Splitting on it shredded `R-yr` into `R` and `yr`, and
 * the orphaned half lost the context it needed to be classified.
 */
const WORD_SEPARATORS = new Set<string>([
  ' ',
  '\t',
  '\n',
  '\r',
  '\f',
  '\v',
  ' ', // non-breaking space
  ' ', // ogham space mark
  ' ',
  ' ',
  ' ',
  ' ',
  ' ',
  ' ',
  ...[...PROBHAT_NON_LETTER_KEYS].filter((key) => key !== '-'),
]);

/** English words that are also plausible short Bengali-ambiguous tokens. */
const COMMON_SHORT_ENGLISH = new Set([
  'a', 'i', 'an', 'as', 'at', 'be', 'by', 'do', 'go', 'he', 'if', 'in', 'is',
  'it', 'me', 'my', 'no', 'of', 'on', 'or', 'so', 'to', 'up', 'us', 'we',
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her',
  'was', 'one', 'our', 'out', 'day', 'get', 'has', 'him', 'his', 'how',
]);

/**
 * Does the dot at `index` join the two sides of a word?
 *
 * A dot is a word separator in both scripts, but English writes dotted
 * initialisms (`e.g.`, `U.S.A.`, `Ph.D.`) and host names (`example.com`),
 * where the dot belongs *inside* the word. The rule has two cases:
 *
 *   - The dot sits between two word characters, with an alphanumeric on the
 *     left and a letter on the right. That covers both `e.g` and `example.com`.
 *   - The dot ends the text (or a non-word character) and the word so far
 *     is an initialism — one or more `letter + dot` groups, optionally
 *     ending in a bare letter (`Ph.D`). That covers `e.g.`, `U.S.A.`, `Ph.D.`.
 *
 * A dot that ends an ordinary word is a full stop, and ends the word.
 *
 * This is the single source of truth for the dot rule. The tokenizer uses
 * it, and so does the editor's word scan, so the two can never disagree —
 * the disagreement that split `e.g.` into `e` and `g` and left the detector
 * reading a bare `g` as the Bengali consonant গ.
 *
 * @param text The full text the dot sits in.
 * @param index The offset of the dot.
 */
export function dotJoinsWord(text: string, index: number): boolean {
  const previous = text[index - 1];
  const next = text[index + 1];

  // An internal dot: `e.g`, `example.com`.
  if (
    previous !== undefined &&
    next !== undefined &&
    /[A-Za-z0-9]/.test(previous) &&
    /[A-Za-z]/.test(next)
  ) {
    return true;
  }

  // A dot that ends a dotted initialism: `e.g.`, `U.S.A.`, `Ph.D.`.
  if (
    previous !== undefined &&
    /[A-Za-z]/.test(previous) &&
    (next === undefined || !/[A-Za-z0-9]/.test(next))
  ) {
    // The word so far must be an initialism: one or more short letter groups
    // each followed by a dot, optionally ending in a bare letter (`Ph.D`).
    //
    // The groups are short on purpose. `e.g.` and `U.S.A.` have one- or
    // two-letter groups; `Ph.D.` has a two-letter group. An ordinary word
    // like `word.` has one long group and no dot, so it fails the pattern
    // and the full stop ends the sentence.
    let start = index - 1;
    while (start > 0 && /[A-Za-z.]/.test(text[start - 1] ?? '')) start -= 1;
    return /^([A-Za-z]{1,2}\.)+[A-Za-z]?$/.test(text.slice(start, index));
  }

  return false;
}

/**
 * Split text into word tokens, dropping separators.
 *
 * A token keeps every Probhat letter-key character and drops trailing
 * punctuation, so `g/ram[r` stays one token while `UT[Cil,` loses its comma.
 *
 * A dot *between* two characters is kept, because English writes dotted
 * initialisms (`e.g.`, `U.S.A.`) and a dot that ends a sentence does not.
 * Splitting `e.g.` into `e` and `g` left a bare `g` that the detector then
 * read as the Bengali consonant গ.
 *
 * @param text The text to split.
 */
export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  let current = '';

  const flush = (): void => {
    if (current.length > 0) {
      tokens.push(current);
      current = '';
    }
  };

  const chars = [...text];

  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i]!;

    if (char === '.') {
      if (dotJoinsWord(text, i)) {
        current += char;
        continue;
      }
      flush();
      continue;
    }

    if (WORD_SEPARATORS.has(char)) {
      flush();
      continue;
    }
    current += char;
  }
  flush();

  return tokens;
}

/**
 * Is this character a boundary between two words?
 *
 * This is the single source of truth for word boundaries. The tokenizer uses
 * it, and the editor uses it, so the editor can never disagree with the
 * detector about where a word ends — the class of bug the hyphen rule was.
 *
 * The hyphen is a boundary in neither script, so it is not here. Neither are
 * the Probhat symbol keys (`/`, `[`, `]`, `*`, `&`, …), which are word-internal
 * in Probhat text: `g/ram[r` is one word.
 *
 * @param char The character to test.
 */
export function isWordBoundary(char: string): boolean {
  return WORD_SEPARATORS.has(char);
}

/**
 * Is this character part of a word?
 *
 * The inverse of {@link isWordBoundary}, stated separately because "not a
 * boundary" and "may appear in a word" are the same thing only where the
 * alphabet is closed. The editor needs the positive form.
 *
 * @param char The character to test.
 */
export function isWordCharacter(char: string): boolean {
  return !WORD_SEPARATORS.has(char);
}

/**
 * Strip trailing punctuation that is not a Probhat letter key.
 *
 * Leading punctuation is kept because a Probhat word may legitimately begin
 * with a letter-key symbol (`&`, `*`, `{`, `}`).
 */
function stripTrailingPunctuation(token: string): string {
  let end = token.length;
  while (end > 0) {
    const char = token[end - 1]!;
    if (PROBHAT_LETTER_KEYS.has(char)) break;
    if (!WORD_SEPARATORS.has(char)) break;
    end -= 1;
  }
  return token.slice(0, end);
}

/**
 * Signal (b): are the ASCII letters in this word an implausible English
 * sequence?
 *
 * The heuristic looks for the shapes that real English words do not have:
 * three or more identical letters in a row (`jjj`), and long alternating
 * runs that read as a keyboard pattern rather than a word (`asdf`, `qwer`).
 *
 * @param letters The word's ASCII letters, lowercased.
 */
function scoreImplausibleEnglish(letters: string): number {
  if (letters.length < 4) return 0;

  let score = 0;

  // Three identical letters in a row: "bbb", "sss". English has almost none.
  const triple = /(.)\1\1/.exec(letters);
  if (triple) score += 0.6;

  // A four-letter run that is a straight keyboard row: "asdf", "qwer", "zxcv".
  const rows = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
  for (const row of rows) {
    for (let i = 0; i + 4 <= row.length; i += 1) {
      if (letters.includes(row.slice(i, i + 4))) {
        score += 0.5;
        break;
      }
    }
    if (score > 0) break;
  }

  // Three or more consonants in a row with no vowel: English words rarely
  // have "strngh"-style clusters longer than two.
  const consonantRun = /[^aeiou]{4,}/.exec(letters);
  if (consonantRun) score += 0.4;

  return Math.min(1, score);
}

/**
 * Signal (c): does the word carry slashes or other symbols mid-word?
 *
 * The hasanta key `/` is the strongest single indicator of Probhat text: it
 * appears in the middle of a word to form a conjunct, and no English word
 * contains a slash.
 *
 * The hyphen is deliberately *not* counted here. It is word-internal in
 * Probhat text (`R-yr` -> ড়-এর), but it is equally word-internal in English
 * (`well-known`, `re-enter`), so on its own it says nothing about which
 * script the word belongs to. A hyphenated token is judged by its parts
 * instead — see `compoundIsProbhat`.
 *
 * @param token The word token.
 */
function scoreMidWordSymbols(token: string): number {
  let score = 0;

  // A slash anywhere inside the word is a hasanta keystroke.
  const slashCount = (token.match(/\//g) ?? []).length;
  if (slashCount > 0) score += 0.7;

  // Other Probhat symbol-keys (`*` `&` `{` `}` `<` `>`) inside a word.
  const symbolChars = [...token].filter(
    (c) => !/[A-Za-z0-9]/.test(c) && c !== '/' && c !== '-',
  );
  if (symbolChars.length > 0) score += Math.min(0.5, symbolChars.length * 0.25);

  return Math.min(1, score);
}

/**
 * Signal (d): are capitals or punctuation in odd places?
 *
 * Real English capitalizes only the first letter of a sentence and proper
 * nouns; it does not sprinkle capitals mid-word. In Probhat text, capitals
 * are ordinary letter keys (`Q` -> ধ, `K` -> খ), so a word with interior
 * capitals is a strong Probhat indicator.
 *
 * A *leading* capital is normal English and scores nothing — every
 * sentence-initial word has one.
 *
 * @param token The word token.
 */
function scoreOddCapitalsPunctuation(token: string): number {
  const letters = [...token].filter((c) => /[A-Za-z]/.test(c));
  if (letters.length === 0) return 0;

  let score = 0;

  const isUpper = (c: string) => c === c.toUpperCase() && c !== c.toLowerCase();

  // An interior capital (not the first letter) is odd for English.
  const interiorUpper = letters.slice(1).filter(isUpper).length;
  if (interiorUpper > 0) {
    score += Math.min(0.8, 0.4 + interiorUpper * 0.2);
  } else if (letters.length > 1 && letters.every(isUpper)) {
    // Every letter capital ("MI"): not English orthography either.
    score += 0.5;
  }

  // A capital in the middle of a Probhat word is common; the same is not
  // true of the ASCII letter "i" appearing mid-word in English.
  return Math.min(1, score);
}

/**
 * Classify one word.
 *
 * @param word The word to classify, without surrounding whitespace.
 * @param lists The English and Bengali wordlists to consult.
 * @param context Optional neighbouring words, used to resolve short ambiguous
 *   tokens ("to", "a", "of") that are ordinary in both scripts. Pass
 *   `ContextWord` entries to tell the detector how far away each neighbour
 *   is; a bare `string[]` is accepted and treated as adjacent.
 * @param tuning Optional overrides for the detector's thresholds. Omitting it
 *   uses {@link DEFAULT_TUNING}, the values the Phase 5 sweep chose.
 */
export function classify(
  word: string,
  lists: DetectorWordlists,
  context: DetectorContext = [],
  tuning: DetectorTuning = {},
): Classification {
  const token = stripTrailingPunctuation(word);

  if (token.length === 0) {
    return {
      label: 'english',
      confidence: 0,
      scores: {
        notEnglishWord: 0,
        implausibleEnglish: 0,
        midWordSymbols: 0,
        oddCapitalsPunctuation: 0,
        validBengaliWord: 0,
      },
      converted: '',
      bengaliKnown: false,
      englishKnown: false,
    };
  }

  const converted = convert(token);

  const englishKnown = hasWord(lists.english, token, true);
  const bengaliKnown = hasBengaliWord(lists.bengali, converted);

  const letters = token.toLowerCase().replace(/[^a-z]/g, '');

  const scores: SignalScores = {
    notEnglishWord: englishKnown ? 0 : 1,
    implausibleEnglish: scoreImplausibleEnglish(letters),
    midWordSymbols: scoreMidWordSymbols(token),
    oddCapitalsPunctuation: scoreOddCapitalsPunctuation(token),
    validBengaliWord: bengaliKnown ? 1 : 0,
  };

  // --- Decision -----------------------------------------------------------
  //
  // Signal (e) is the strongest: converted-Bengali-is-a-word together with
  // English-reading-is-not-a-word is nearly conclusive.
  //
  // The converse also holds: an English reading that *is* a dictionary word
  // with no Probhat markers (no slash, no odd capitals) is almost certainly
  // real English, even when the converted Bengali happens to be a word too.
  // That case is what keeps "to" from becoming "ট্র" (টো).
  const hasProbhatMarker =
    scores.midWordSymbols > 0 || scores.oddCapitalsPunctuation > 0;

  let label: Label;
  let confidence: number;

  if (isEnglishAbbreviation(token, hasProbhatMarker)) {
    // `e.g.`, `U.S.A.`, `COVID-19` — English typographic conventions that
    // the Probhat layout cannot express. Nothing else produces them.
    label = 'english';
    confidence = 0.9;
  } else if (token.includes('-')) {
    // A hyphenated token is judged by its parts. The hyphen is word-internal
    // in both scripts, so the whole token's dictionary status says little:
    // `well-known` is English and `R-yr` is Probhat, and neither appears as a
    // single dictionary entry. Each part carries the real signal.
    const compoundProbhat = compoundIsProbhat(token, lists);
    if (compoundProbhat === true) {
      label = 'probhat';
      confidence = 0.75;
    } else if (compoundProbhat === false) {
      label = 'english';
      confidence = 0.7;
    } else {
      // The parts alone do not settle it — `X-ray` and `M-yr` have the same
      // shape, and only the sentence distinguishes them. Defer to context,
      // as the project policy requires for ambiguous words.
      const contextual = scoreFromContext(token, context, lists, tuning);
      label = contextual.label;
      confidence = contextual.confidence;
    }
  } else if (bengaliKnown && !englishKnown) {
    label = 'probhat';
    confidence = 0.95;
  } else if (englishKnown && !bengaliKnown) {
    label = 'english';
    confidence = 0.9;
  } else if (englishKnown && bengaliKnown) {
    // Ambiguous: the word exists in both dictionaries.
    if (hasProbhatMarker) {
      label = 'probhat';
      confidence = 0.65;
    } else {
      // The word itself says nothing, so the sentence does. This branch
      // covers every length: `na` (না) and `banal` (বানাল) are ambiguous in
      // the same way `to` (টো) is, and all three are resolved the same way.
      const contextual = scoreFromContext(token, context, lists, tuning);
      label = contextual.label;
      confidence = contextual.confidence;
    }
  } else {
    // In neither dictionary.
    if (hasProbhatMarker) {
      // Probhat markers but no dictionary hit: probably Probhat, possibly a
      // rare Bengali word or a proper noun.
      label = 'probhat';
      confidence = 0.6;
    } else if (looksBengali(converted)) {
      // Not an English word, and the conversion is a well-formed run of
      // Bengali letters that the dictionary happens not to know — a rare
      // word, a proper noun, or an inflection the stemmer cannot reach.
      //
      // The project policy prefers a wrong conversion the user can undo over
      // a missed conversion, so this leans toward Probhat. The neighbouring
      // words break the tie when the token itself is ambiguous.
      const contextual = scoreFromContext(token, context, lists, tuning);
      if (contextual.label === 'probhat') {
        label = 'probhat';
        confidence = 0.55;
      } else {
        label = 'unsure';
        confidence = 0.4;
      }
    } else {
      label = 'unsure';
      confidence = 0.3;
    }
  }

  // The confidence floor. A Probhat verdict the detector is not sure enough
  // about is withheld rather than acted on, which is the only way a
  // "convert less often" setting can work: it can withhold a conversion the
  // detector would otherwise make, but it never forces one the detector
  // would not have made on its own.
  //
  // The floor applies only to the Probhat verdict. A word the detector
  // believes is English stays English whatever the floor is.
  const minConfidence = tuning.minConfidence ?? DEFAULT_TUNING.minConfidence;
  if (label === 'probhat' && minConfidence > 0 && confidence < minConfidence) {
    label = 'unsure';
  }

  return { label, confidence, scores, converted, bengaliKnown, englishKnown };
}

/**
 * How much a neighbouring word contributes to the context score.
 *
 * A neighbour counts as Probhat when it carries a Probhat marker (a hasanta
 * slash, an interior capital, a Probhat-only symbol key) — that is what
 * makes the word Probhat rather than English.
 *
 * The weights and the threshold were chosen by measurement, not by taste.
 * See {@link DEFAULT_TUNING} for the numbers and the reasoning.
 */

/**
 * Does this neighbour look like Probhat?
 *
 * A neighbour contributes to the context density in either of two ways.
 *
 *   1. **It carries a marker.** A hasanta slash, an interior capital, or a
 *      Probhat-only symbol is impossible in English, so its presence is
 *      proof that the writer was typing Probhat.
 *
 *   2. **It is a Bengali-only word.** `Exane`, `kaj`, `kutir` are not
 *      English, and they convert to Bengali words that are. That is the
 *      same signal (a) the detector uses for the word under consideration,
 *      applied to the neighbour: the writer was typing Bengali.
 *
 * The second clause matters more than it looks. A Probhat sentence is not
 * uniformly marked up — a writer types a run of ordinary Bengali
 * transliteration between the marker-heavy words, and those runs are the
 * neighbours that decide the ambiguous words between them. Counting only
 * markers makes those runs invisible, and the density of a real Probhat
 * sentence collapses.
 *
 * The check is deliberately strict about what counts as "not English": the
 * token must have at least one letter, must not be an English dictionary
 * word, and must convert to a Bengali word that is itself in the Bengali
 * dictionary. A short unknown token therefore contributes only if it
 * really is a Bengali word.
 *
 * @param token The neighbour to inspect.
 * @param lists The wordlists the detector consults.
 */
function neighbourIsProbhat(token: string, lists: DetectorWordlists): boolean {
  if (hasProbhatMarker(token)) return true;

  const letters = token.toLowerCase().replace(/[^a-z]/g, '');
  if (letters.length === 0) return false;

  // A word the English dictionary knows is English, whatever it converts to.
  if (hasWord(lists.english, token, true)) return false;

  let converted: string;
  try {
    converted = convert(token);
  } catch {
    return false;
  }

  return hasBengaliWord(lists.bengali, converted);
}

/**
 * Resolve an ambiguous word using the words around it.
 *
 * The project policy is explicit that short or ambiguous words ("to", "a",
 * "of") are resolved by sentence context, not in isolation.
 *
 * The context is judged by its *density* of Probhat, not by the presence of
 * a marker somewhere in it. Two earlier versions were worse:
 *
 *   - Looking only at the immediate neighbours missed `na` (না) in
 *     `c&/cl s/bBab[r In/q/rji* vr s/Fir Fakf[ parl na`, whose markers were
 *     four tokens away.
 *   - Looking for *any* marker in the window was too permissive in the
 *     other direction: one Probhat word elsewhere in the sentence was
 *     enough to convert every ambiguous English word near it.
 *
 * The density measure takes the middle road. It looks at the whole window,
 * but weighs each neighbour by distance, so a distant marker counts for
 * less than an adjacent one and a single marker in an otherwise English
 * neighbourhood is not enough.
 *
 * The one exception is the English function word: `of` is "of" far more
 * often than it is "ওফ", even inside a Probhat sentence.
 *
 * @param token The ambiguous word.
 * @param context The neighbouring words.
 * @param lists The wordlists the detector consults.
 * @param tuning The threshold overrides in effect.
 */
function scoreFromContext(
  token: string,
  context: DetectorContext,
  lists: DetectorWordlists,
  tuning: DetectorTuning = {},
): { label: Label; confidence: number } {
  const normalized = token.toLowerCase();

  const densityThreshold =
    tuning.contextDensityThreshold ?? DEFAULT_TUNING.contextDensityThreshold;
  const decay = tuning.contextDecay ?? DEFAULT_TUNING.contextDecay;

  if (context.length === 0) {
    // No context available. A word that is a genuine English word stays
    // English — the safe default, since a wrong conversion is recoverable
    // but a missed one is not noticed.
    return { label: 'english', confidence: 0.5 };
  }

  // An English function word stays English even inside a Probhat sentence.
  if (COMMON_SHORT_ENGLISH.has(normalized) && normalized.length >= 2) {
    return { label: 'english', confidence: 0.55 };
  }

  let probhatWeight = 0;
  let totalWeight = 0;
  let englishNeighbours = 0;

  for (const neighbour of context) {
    if (typeof neighbour === 'string') {
      // A bare string carries no distance, so it is treated as adjacent.
      // Callers that care about distance pass `ContextWord`.
      if (neighbour.length === 0) continue;
      const weight = 1;
      totalWeight += weight;
      if (neighbourIsProbhat(neighbour, lists)) {
        probhatWeight += weight;
      } else {
        englishNeighbours += 1;
      }
      continue;
    }

    if (neighbour.text.length === 0) continue;

    const distance = Math.abs(neighbour.offset);
    if (distance === 0) continue;

    const weight = Math.pow(decay, distance - 1);
    totalWeight += weight;
    if (neighbourIsProbhat(neighbour.text, lists)) {
      probhatWeight += weight;
    } else {
      englishNeighbours += 1;
    }
  }

  if (totalWeight > 0) {
    const density = probhatWeight / totalWeight;
    if (density >= densityThreshold) {
      // The confidence rises with the density: a word in the middle of
      // Probhat prose is a near-certainty, one on the boundary is less so.
      const confidence = 0.6 + Math.min(0.25, (density - densityThreshold) * 0.5);
      return { label: 'probhat', confidence };
    }
  }

  // The window is mostly English. The word is most likely real English
  // that happens to transliterate into a Bengali word.
  return { label: 'english', confidence: englishNeighbours > 0 ? 0.6 : 0.5 };
}

/**
 * Does this word carry a marker that only Probhat text produces?
 *
 * A hasanta slash, an interior capital, or a Probhat-only symbol key
 * (`*` `&` `{` `}` `<` `>`) are all impossible in an English word.
 *
 * Two exceptions, both about English typographic conventions rather than
 * about the Probhat layout:
 *
 *   - The hyphen is not a marker: it is word-internal in both scripts, so a
 *     hyphenated token is judged by its parts instead.
 *   - An abbreviation's interior capitals are not a marker either. `U.S.A.`
 *     is all capitals, but it is English by convention, and treating it as
 *     a marker made every word near it look Probhat.
 *
 * @param token The word to inspect.
 */
function hasProbhatMarker(token: string): boolean {
  if (token.includes('/')) return true;

  if (!isEnglishAbbreviation(token)) {
    const letters = [...token].filter((c) => /[A-Za-z]/.test(c));
    const isUpper = (c: string) => c === c.toUpperCase() && c !== c.toLowerCase();
    if (letters.length > 1 && letters.slice(1).some(isUpper)) return true;
  }

  // Probhat-only symbol keys, which are word-internal in Probhat text.
  // The brackets belong here too: `[` is the ে kar sign and `]` is the ো kar
  // sign, so they appear throughout Probhat text (`q[`, `kr[`, `kutir[r`) and
  // never in English.
  return /[*&{}<>[\]]/.test(token);
}

/**
 * English titles and honorifics, written in lower case.
 *
 * The tokenizer drops a trailing full stop before the detector sees the
 * token, so `mr.` arrives as `mr`. The dotted-initialism rule in
 * `isEnglishAbbreviation` cannot recognise it, because by then the dot is
 * gone — and `mr` converts to `মর`, a perfectly good Bengali word, so the
 * context rule happily converts it inside a Bengali sentence.
 *
 * These forms are safe to recognise because they must be *lower case* and
 * *free of Probhat markers*. Both conditions matter, and the ground truth
 * shows why:
 *
 *   - `sr[` and `vs[` are Probhat words in the hand-typed data. They are
 *     lower case, but they carry the hasanta bracket `[`, which no English
 *     title does.
 *   - `JR` is Probhat too. It is upper case, and English writes `Jr.` for
 *     the junior suffix.
 *
 * The rule is therefore: lower case, no Probhat marker, and in this list.
 * Measured against the ground truth, that combination never rejects a
 * Probhat token.
 */
const ENGLISH_TITLES = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'rev', 'hon', 'sr', 'jr', 'st',
  'capt', 'col', 'gen', 'no', 'vs', 'etc', 'inc', 'ltd', 'co', 'dept',
]);

/**
 * Is this token an English abbreviation or acronym?
 *
 * English abbreviations have shapes the Probhat layout cannot produce,
 * because the conventions involved are typographic rather than phonetic:
 *
 *   - dotted initialisms — `e.g.`, `i.e.`, `U.S.A.`, `Ph.D.`
 *   - alphanumeric codes — `COVID-19`, `H2O`, `A4`
 *
 * These must be excluded from the Probhat side, because the detector's
 * generic signals misread them: the dot of `e.g.` looks like a mid-word
 * symbol, and the interior capitals of `U.S.A.` and `COVID-19` look like
 * the Probhat habit of using capitals as ordinary letter keys.
 *
 * A dotted initialism is one or more single letters, each followed by a
 * dot. A code is a run of capitals (or a single capital followed by
 * digits) joined to digits by a hyphen.
 *
 * @param token The word token.
 * @param hasProbhatMarker Whether the token carries a Probhat-only marker.
 *   A title that carries one (`sr[`, `S/t`) is Probhat, not an English
 *   abbreviation, so this must be consulted before the title rule fires.
 */
function isEnglishAbbreviation(token: string, hasProbhatMarker = false): boolean {
  // Dotted initialism: "e.g.", "i.e.", "U.S.A.", "Ph.D." — one or more
  // letter groups, each followed by a dot, with an optional trailing letter.
  // Groups may be several letters long ("Ph.D", "M.Sc"), because English
  // writes those too.
  if (/^([A-Za-z]+\.)+[A-Za-z]*$/.test(token)) return true;

  // Alphanumeric code: "COVID-19", "H-1N1", "A4".
  if (/^[A-Z][A-Za-z]*-\d+[A-Za-z0-9]*$/.test(token)) return true;

  // A short capitalised code with digits: "A4", "H2O", "3M". Scoped to short
  // tokens so that an ordinary English word that merely ends in a digit
  // ("Model2", "COVID19") is not swept up with it.
  if (token.length <= 5 && /^[A-Z][A-Za-z]*\d+[A-Za-z0-9]*$/.test(token)) return true;

  // A bare English title, once the tokenizer has stripped its full stop:
  // "mr", "dr", "prof". Only when the token is lower case and carries no
  // Probhat marker, so that "sr[" and "JR" stay Probhat.
  if (!hasProbhatMarker && token === token.toLowerCase() && ENGLISH_TITLES.has(token)) {
    return true;
  }

  return false;
}

/**
 * Is this hyphenated token Probhat, judged by its parts?
 *
 * A hyphen joins two pieces, and each piece is judged on its own. This
 * matters because the hyphen itself is ambiguous: English writes
 * `well-known` and `re-enter` as readily as Probhat writes `R-yr`.
 *
 * The verdict is three-way. `true` and `false` are decided by the parts
 * alone; `null` means the parts do not settle it and the sentence must.
 *
 * Signals, in order of strength:
 *
 *  1. A part carries a Probhat marker of its own — `&-kar[r`, `teka-tip/pne`.
 *     That is decisive: nothing in English produces a hasanta slash or a
 *     Probhat-only symbol key.
 *  2. A part is a Bengali-only word — not English, but a valid Bengali word.
 *     `y-kar` and `Z-Pla` are caught here, because `kar` and `Pla` are
 *     Bengali suffix forms that are not English words.
 *  3. The first part is a *single character* and the second is a short
 *     fragment — `M-yr`, `h-yr`, `k-yr`. Bengali attaches a suffix form to a
 *     bare letter (`R-yr` -> ড়-এর). This is suggestive but not decisive:
 *     `X-ray` has the same shape and is English, so it defers to context.
 *
 * @param token The word token.
 * @param lists The wordlists to consult.
 * @returns `true` for Probhat, `false` for English, `null` when undecided.
 */
function compoundIsProbhat(
  token: string,
  lists: DetectorWordlists,
): boolean | null {
  if (!token.includes('-')) return false;

  const parts = token.split('-').filter((part) => part.length > 0);
  if (parts.length === 0) return false;

  // 1. A part with a Probhat marker settles it.
  for (const part of parts) {
    if (hasProbhatMarker(part)) return true;
  }

  // Otherwise: if the whole token is a known English word, it is English.
  if (hasWord(lists.english, token, true)) return false;

  // 2. A part that is Bengali-only: not an English word, but a valid
  // Bengali word.
  for (const part of parts) {
    if (hasWord(lists.english, part, true)) continue;
    if (hasBengaliWord(lists.bengali, convert(part))) return true;
  }

  // 3. A single-character part joined to a short fragment. Suggestive, but
  // `X-ray` looks the same, so this leaves the decision to the context.
  if (parts.length === 2) {
    const [first, second] = parts as [string, string];
    if (first.length === 1 && second.length >= 2 && second.length <= 3) {
      return null;
    }
  }

  return false;
}

/**
 * Does the converted form look like well-formed Bengali?
 *
 * A word that converts to a run of Bengali letters is at least *shaped* like
 * Bengali, even when the dictionary does not know it (rare words, proper
 * nouns, and inflections the stemmer cannot reach). A conversion that leaves
 * ASCII letters behind — because the word contained characters with no
 * Probhat mapping — is not a Bengali word and should not be trusted.
 *
 * @param converted The converted text.
 */
function looksBengali(converted: string): boolean {
  if (converted.length === 0) return false;

  const chars = [...converted];
  // Every character must be Bengali script (or a ZWJ/ZWNJ control).
  for (const char of chars) {
    const cp = char.codePointAt(0);
    if (cp === undefined) return false;
    const isBengali = cp >= 0x0980 && cp <= 0x09ff;
    const isControl = cp === 0x200c || cp === 0x200d;
    if (!isBengali && !isControl) return false;
  }

  // It must start with a letter, not a combining mark or a vowel sign.
  const first = chars[0]!;
  const firstCp = first.codePointAt(0)!;
  return firstCp >= 0x0995 && firstCp <= 0x09b9;
}

/**
 * Classify every word in a sentence, carrying context forward.
 *
 * @param sentence The sentence to classify.
 * @param lists The wordlists to consult.
 * @param tuning The detector knobs to apply. The context window's width is
 *   read from here, so a settings change widens or narrows it for the whole
 *   sentence.
 */
export function classifySentence(
  sentence: string,
  lists: DetectorWordlists,
  tuning: DetectorTuning = {},
): Classification[] {
  const radius = tuning.contextRadius ?? DEFAULT_TUNING.contextRadius;
  const tokens = tokenize(sentence);
  return tokens.map((token, index) => {
    const context: ContextWord[] = [];
    for (let offset = -radius; offset <= radius; offset += 1) {
      if (offset === 0) continue;
      const neighbour = tokens[index + offset];
      if (neighbour) context.push({ text: neighbour, offset });
    }
    return classify(token, lists, context, tuning);
  });
}
