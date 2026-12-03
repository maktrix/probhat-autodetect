/**
 * Wordlist loading and lookup.
 *
 * Pure, deterministic, side-effect-free: this module never touches the
 * filesystem or the network. It takes raw list *text* and turns it into a
 * lookup structure. The caller decides where the text comes from — `node:fs`
 * in the Node test harness, a bundler import in the browser build (Phase 3).
 * That keeps `classify()` importable outside the UI, per the project rules.
 *
 * The two lists in `data/` are newline-delimited plain text, one word per
 * line, UTF-8, no BOM:
 *
 *   - `words.bn.txt` — a Bengali dictionary (~80k entries).
 *   - `words.en.txt` — an English dictionary (~104k entries), including
 *     one- and two-letter words.
 *
 * Both are stored with a trailing newline, so parsing yields a final empty
 * element; blank lines are skipped.
 *
 * Unicode note: a Bengali dictionary contains entries written with the
 * precomposed U+09DF (য + ়) and the decomposed sequence (U+09AF U+09BC)
 * in the same list. `normalize('NFC')` folds both onto the same code point so
 * a lookup cannot miss a word purely because of the spelling variant.
 */

/** A set of words, pre-normalized for lookup. */
export interface Wordlist {
  /** The words, in NFC form. */
  readonly words: ReadonlySet<string>;
  /** Number of entries in the source list (before normalization/dedup). */
  readonly size: number;
  /** Number of unique entries after normalization. */
  readonly uniqueSize: number;
}

/**
 * Parse raw wordlist text into a lookup set.
 *
 * Entries are trimmed, blank lines are dropped, and every entry is normalized
 * to NFC. A trailing newline produces a final empty element, which the blank
 * filter removes.
 *
 * @param rawText The wordlist file contents.
 */
export function parseWordlist(rawText: string): Wordlist {
  const lines = rawText.split('\n');
  let size = 0;
  const words = new Set<string>();

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    size += 1;
    words.add(trimmed.normalize('NFC'));
  }

  return { words, size, uniqueSize: words.size };
}

/**
 * Parse an English wordlist.
 *
 * English is case-insensitive for lookup, so entries are lowercased in
 * addition to being NFC-normalized. The dictionary mixes `A` and `a` and
 * possessive forms like `AA's`; lowercasing keeps all of them reachable.
 *
 * @param rawText The wordlist file contents.
 */
export function parseEnglishWordlist(rawText: string): Wordlist {
  const lines = rawText.split('\n');
  let size = 0;
  const words = new Set<string>();

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    size += 1;
    words.add(trimmed.toLowerCase().normalize('NFC'));
  }

  return { words, size, uniqueSize: words.size };
}

/**
 * Look up a word in a wordlist.
 *
 * The query is normalized the same way the list was (NFC for Bengali,
 * NFC + lowercase for English), so callers pass the raw word and do not need
 * to know the list's normalization convention.
 *
 * @param list The wordlist to search.
 * @param word The word to look for.
 * @param lowercase Whether the query should be lowercased before lookup.
 */
export function hasWord(list: Wordlist, word: string, lowercase = false): boolean {
  const query = lowercase ? word.toLowerCase().normalize('NFC') : word.normalize('NFC');
  return list.words.has(query);
}

/**
 * Bengali inflectional suffixes, longest first.
 *
 * The Bengali dictionary in `data/words.bn.txt` lists base forms, so a direct
 * lookup misses every inflected form: `করা` is in the dictionary but `করল`,
 * `করতে` and `করেছিল` are not. Stripping a productive suffix and finding the
 * stem recovers those.
 *
 * The groups, roughly:
 *
 *   - case/possession: ের, আর, য়ের, ির, িস, িত
 *   - locative/oblique: তে, ে, েয়, িতে
 *   - verbal participles: ছে, ছিল, ছিলেন, ছে, ছেছে, িয়ে, উয়ে
 *   - past tense: ল, লে, লেন, লো
 *   - nominal/adjectival: া, ি, ী, ু, ূ, ৌ, ময়
 *
 * Order matters: the longest matching suffix is stripped first, so `ের` is
 * preferred over `র`.
 */
const BENGALI_SUFFIXES: readonly string[] = [
  // Longest / most specific first.
  'াছিলেন', 'াছিল', 'াছে', 'ায়েছে', 'ায়েছিল', 'েছিলেন', 'েছিল', 'েছে',
  'াছিলো', 'েছিলো', 'ায়ে', 'েয়ে', 'ায়েছি', 'েছিলি', 'াছিলি', 'াছিলাম',
  'েছিলাম', 'াছিলেন', 'েছিলেন',
  'ায়ের', 'ের', 'ার', 'য়ের', 'ির', 'িস', 'িত', 'িরা', 'িতে', 'ারা', 'েরা',
  'ায়', 'েয়', 'ায়া', 'েয়া',
  'তেন', 'তার', 'তা', 'তে', 'তেই', 'তো',
  'কে', 'কেই', 'কেও', 'কার', 'টি', 'টির', 'টার', 'টিতে', 'টারা',
  'ছিলেন', 'ছিলাম', 'ছিলে', 'ছিল', 'ছে', 'ছো', 'ছ',
  'লেন', 'লাম', 'লো', 'লে', 'লি', 'ল',
  'বে', 'বা', 'বেন', 'ব',
  'খানার', 'খানা', 'করা', 'করে', 'করেন', 'কর', 'কারা',
  'হয়েছে', 'হয়েছিল', 'হয়েছি', 'হয়ে', 'হবে', 'হবি', 'হয়',
  'ময়', 'য', 'য়',
  'ানো', 'ান', 'াকার', 'াকারে', 'াকেও',
  'ো', 'ৌ', 'ৌ', 'ূ', 'ু', 'ী', 'ি', 'ৎ', 'া', 'ে', 'ৈ',
  'ও', 'ওই', 'ওর', 'ওরা',
  'ই', 'ইত', 'এ', 'এই', 'এর', 'এরা', 'এটা', 'এটি', 'এত', 'এতই',
  'র', 'রা', 'রার', 'রি', 'রে',
].sort((a, b) => b.length - a.length);

/** The minimum stem length. Below this, stripping is too aggressive. */
const MIN_STEM_LENGTH = 2;

/**
 * Generate candidate stems for a Bengali word.
 *
 * Two shapes are produced:
 *
 *  1. **Suffix stripping** — remove one productive suffix.
 *  2. **Compound splitting** — for a suffix-stripped form, also try the two
 *     halves at every plausible split point. Bengali compounds put the
 *     inflection on the final constituent (`বিদ্যুতের` = বিদ্যুৎ + এর,
 *     `কুটিরটিকে` = কুটির + টিকে), so the stem of the first constituent
 *     often appears only after a split.
 *
 * The candidates are yielded in preference order; the caller stops at the
 * first dictionary hit.
 *
 * @param word The Bengali word, in NFC form.
 */
export function bengaliStems(word: string): string[] {
  const normalized = word.normalize('NFC');
  const stems: string[] = [];
  const seen = new Set<string>();

  const push = (candidate: string): void => {
    if (candidate.length < MIN_STEM_LENGTH) return;
    if (seen.has(candidate)) return;
    seen.add(candidate);
    stems.push(candidate);
  };

  for (const suffix of BENGALI_SUFFIXES) {
    if (!normalized.endsWith(suffix)) continue;
    if (normalized.length - suffix.length < MIN_STEM_LENGTH) continue;

    const stem = normalized.slice(0, normalized.length - suffix.length);
    push(stem);

    // Compound splitting on the suffix-stripped form.
    for (const boundary of compoundBoundaries(stem)) {
      push(stem.slice(0, boundary));
      push(stem.slice(boundary));
    }
  }

  return stems;
}

/**
 * Find the plausible morpheme boundaries of a Bengali stem.
 *
 * Bengali is written left-to-right with vowel signs *following* their
 * consonant (`ক` + `া` -> `কা`), so a compound boundary falls immediately
 * before the consonant that starts the second constituent. Splitting anywhere
 * else would cut a vowel sign away from its consonant and invent nonsense
 * stems — `ফলীস` would split to `ফল`, which is the real word "fruit".
 *
 * A boundary is therefore accepted only where the next character begins a
 * consonant cluster: it is a consonant (not a vowel sign, not a combining
 * mark) and the cluster it starts has at least one consonant.
 *
 * @param stem The suffix-stripped Bengali stem.
 * @returns The boundary offsets, in order.
 */
function compoundBoundaries(stem: string): number[] {
  const boundaries: number[] = [];
  const chars = [...stem];

  for (let i = MIN_STEM_LENGTH; i <= chars.length - MIN_STEM_LENGTH; i += 1) {
    const next = chars[i]!;

    // A vowel sign or combining mark is never a constituent's first letter.
    if (isBengaliVowelSign(next) || isBengaliCombiningMark(next)) continue;

    // The boundary must land on a consonant.
    if (!isBengaliConsonant(next)) continue;

    // The second constituent must start a cluster of at least one consonant
    // plus (optionally) its vowel sign.
    boundaries.push(i);
  }

  return boundaries;
}

/** Is this character a Bengali vowel sign (the `া`/`ি`/`ে` family)? */
function isBengaliVowelSign(char: string): boolean {
  const cp = char.codePointAt(0);
  if (cp === undefined) return false;
  // U+09BE..U+09CC covers the vowel signs and vocalic marks; U+09D7 is AU LENGTH.
  return (cp >= 0x09be && cp <= 0x09cc) || cp === 0x09d7;
}

/** Is this character a Bengali combining mark (hasanta, virama, anusvara…)? */
function isBengaliCombiningMark(char: string): boolean {
  const cp = char.codePointAt(0);
  if (cp === undefined) return false;
  // U+0981..U+0983 (signs), U+09BC (nukta), U+09CD (virama), U+09D7 (au).
  return (
    (cp >= 0x0981 && cp <= 0x0983) ||
    cp === 0x09bc ||
    cp === 0x09cd ||
    cp === 0x09d7
  );
}

/** Is this character a Bengali consonant letter? */
function isBengaliConsonant(char: string): boolean {
  const cp = char.codePointAt(0);
  if (cp === undefined) return false;
  // U+0995..U+09B9 are the Bengali consonants (ক .. হ), plus U+09DC..U+09DF
  // for the nukta forms (ড়, ঢ়, য়).
  return (
    (cp >= 0x0995 && cp <= 0x09b9) ||
    (cp >= 0x09dc && cp <= 0x09df)
  );
}

/**
 * A Bengali-aware lookup: exact match, or a known word via its stem.
 *
 * @param list The Bengali wordlist.
 * @param word The Bengali word to look for.
 */
export function hasBengaliWord(list: Wordlist, word: string): boolean {
  const normalized = word.normalize('NFC');
  if (list.words.has(normalized)) return true;

  for (const stem of bengaliStems(normalized)) {
    if (list.words.has(stem)) return true;
  }

  return false;
}
