/**
 * The conversion decision.
 *
 * Pure: no DOM, no network, no editor state.
 *
 * Everything that decides *whether* a word becomes Bengali lives in one
 * function, {@link decideConversion}. The Phase 4 mode switch (Auto /
 * Always-Bangla / Always-English) will change what this function consults
 * and nothing else, which is why the decision is not scattered through the
 * transaction code.
 */

import { classify, type Classification, type DetectorWordlists } from '../core/detector';
import { containsBengali } from './vocab';
import { isProtected } from './protected';

/**
 * The editor's operating mode.
 *
 * `auto` is the only mode implemented in Phase 3; the other two are Phase 4.
 */
export type EditorMode = 'auto' | 'always-bangla' | 'always-english';

/**
 * Why a word was or was not converted.
 */
export interface ConversionDecision {
  /** Should the word be replaced with its Bengali form? */
  convert: boolean;
  /** The Bengali form, when there is one. */
  bengali: string;
  /** The detector's verdict, when the word was eligible. */
  classification: Classification | null;
  /** Why the word was skipped, when it was. */
  reason?: string;
}

/**
 * Decide whether a word should be converted.
 *
 * The order of the checks is the order of the cheapness, and each one is a
 * reason the word must be left alone:
 *
 *   1. An empty word is nothing to convert.
 *   2. A word that already contains Bengali is converted text. Re-converting
 *      it would corrupt it.
 *   3. A protected token (URL, email, domain) is not prose.
 *   4. The mode decides, once the word is eligible.
 *
 * @param word The word to consider.
 * @param context The neighbouring tokens, as the detector sees them.
 * @param lists The wordlists the detector consults.
 * @param mode The editor's operating mode.
 */
export function decideConversion(
  word: string,
  context: string[],
  lists: DetectorWordlists,
  mode: EditorMode = 'auto',
): ConversionDecision {
  if (word.length === 0) {
    return { convert: false, bengali: '', classification: null, reason: 'empty' };
  }

  if (containsBengali(word)) {
    return {
      convert: false,
      bengali: '',
      classification: null,
      reason: 'already-bengali',
    };
  }

  if (isProtected(word)) {
    return {
      convert: false,
      bengali: '',
      classification: null,
      reason: 'protected',
    };
  }

  if (mode === 'always-english') {
    return {
      convert: false,
      bengali: '',
      classification: null,
      reason: 'mode-always-english',
    };
  }

  const classification = classify(word, lists, context);

  if (mode === 'always-bangla') {
    return {
      convert: true,
      bengali: classification.converted,
      classification,
    };
  }

  if (classification.label === 'probhat') {
    return {
      convert: true,
      bengali: classification.converted,
      classification,
    };
  }

  return {
    convert: false,
    bengali: '',
    classification,
    reason: `label-${classification.label}`,
  };
}
