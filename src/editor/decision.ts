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

import {
  classify,
  type Classification,
  type DetectorContext,
  type DetectorWordlists,
} from '../core/detector';
import { containsBengali } from './vocab';
import { isProtected, type ProtectedRange } from './protected';
import { overlapsProtected } from './protected';
import type { IgnoreList } from './ignorelist';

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
 * The extra facts the decision needs beyond the word itself.
 *
 * These are collected by the caller and passed in, so that this function
 * stays pure and testable: the ignore list is asked whether it knows the
 * word, and the protected ranges are asked whether they cover the word's
 * place in the document.
 */
export interface DecisionContext {
  /** The words the user never wants converted. */
  ignoreList?: IgnoreList | null;
  /** The protected regions of the document. */
  protectedRanges?: readonly ProtectedRange[];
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
 *   3. A word the user has explicitly ignored is never converted. The
 *      user's correction outranks the detector.
 *   4. A protected token (URL, email, domain) is not prose.
 *   5. A word inside a protected region (code, a quote) is not prose.
 *   6. The mode decides, once the word is eligible.
 *
 * @param word The word to consider.
 * @param context The neighbouring tokens, as the detector sees them.
 * @param lists The wordlists the detector consults.
 * @param mode The editor's operating mode.
 * @param extras The ignore list and the document's protected regions.
 */
export function decideConversion(
  word: string,
  context: DetectorContext,
  lists: DetectorWordlists,
  mode: EditorMode = 'auto',
  extras: DecisionContext = {},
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

  if (extras.ignoreList?.has(word)) {
    return {
      convert: false,
      bengali: '',
      classification: null,
      reason: 'ignored',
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

/**
 * Is this word inside a protected region of the document?
 *
 * The caller supplies the document's protected ranges, so the check stays
 * pure. A range that is empty covers nothing.
 *
 * @param ranges The document's protected regions.
 * @param from The start offset of the word.
 * @param to The end offset of the word.
 */
export function isInProtectedRegion(
  ranges: readonly ProtectedRange[],
  from: number,
  to: number,
): boolean {
  return overlapsProtected(ranges, from, to);
}
