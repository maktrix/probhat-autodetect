/**
 * Browser-side wordlist loading.
 *
 * The only DOM-aware thing in this module is `fetch`. The parsing is the
 * core's own — `parseWordlist` and `parseEnglishWordlist` — so the browser
 * and the tests read the very same files with the very same rules.
 */

import {
  parseEnglishWordlist,
  parseWordlist,
  type Wordlist,
} from '../core/wordlists';
import type { DetectorWordlists } from '../core/detector';

/**
 * Where the wordlists are served from.
 *
 * They live at the repository root under `data/`, because that is where the
 * tests read them from. The Vite config serves that directory as static
 * assets, so the same files back both.
 */
export const WORDLIST_BASE = 'data';

/**
 * The progress of the wordlist load, so the editor can say what it is doing.
 */
export type WordlistStatus = 'idle' | 'loading' | 'ready' | 'failed';

/**
 * A wordlist load in progress.
 */
export interface WordlistLoad {
  /** The current status. */
  status: WordlistStatus;
  /** The wordlists, once they are ready. */
  lists: DetectorWordlists | null;
  /** The error, if the load failed. */
  error: string | null;
}

/**
 * Fetch and parse both wordlists.
 *
 * The two files are fetched in parallel. Neither is bundled into the JS: the
 * standard build serves them as separate cacheable assets, and only the
 * single-file build inlines them.
 *
 * @param base The directory to fetch from.
 */
export async function loadWordlists(base: string = WORDLIST_BASE): Promise<DetectorWordlists> {
  // The single-file build has no server to fetch from, so the wordlists are
  // inlined as strings at build time instead.
  const inlined = readInlinedWordlists();
  if (inlined) {
    return wordlistsFromText(inlined.english, inlined.bengali);
  }

  const [englishRaw, bengaliRaw] = await Promise.all([
    fetchText(`${base}/words.en.txt`),
    fetchText(`${base}/words.bn.txt`),
  ]);

  return {
    english: parseEnglishWordlist(englishRaw),
    bengali: parseWordlist(bengaliRaw),
  };
}

/**
 * The wordlists the single-file build inlined, if this is that build.
 */
interface InlinedWordlists {
  english: string;
  bengali: string;
}

/**
 * Read the build-time wordlists, if they were inlined.
 *
 * The constant is defined by `vite.config.ts` only for the single-file
 * build; the `typeof` guard keeps the standard build working, where the
 * identifier is simply absent.
 */
function readInlinedWordlists(): InlinedWordlists | null {
  const injected = typeof __PROBHAT_WORDLISTS__ !== 'undefined' ? __PROBHAT_WORDLISTS__ : null;
  if (!injected) return null;
  return injected as InlinedWordlists;
}

/**
 * Fetch a file as text, with a clear error when it fails.
 */
async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not load ${url}: ${response.status} ${response.statusText}`);
  }
  return response.text();
}

/**
 * An empty wordlist pair, used before the real ones arrive.
 *
 * The detector works with empty lists — every word is simply "not in the
 * dictionary" — so the editor is usable while the wordlists load.
 */
export function emptyWordlists(): DetectorWordlists {
  return {
    english: parseEnglishWordlist(''),
    bengali: parseWordlist(''),
  };
}

/**
 * A wordlist pair built from raw text, for tests and for the single-file
 * build.
 */
export function wordlistsFromText(englishRaw: string, bengaliRaw: string): DetectorWordlists {
  return {
    english: parseEnglishWordlist(englishRaw),
    bengali: parseWordlist(bengaliRaw),
  };
}

export type { Wordlist };
