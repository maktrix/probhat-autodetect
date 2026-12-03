/**
 * Probhat converter core.
 *
 * Pure, deterministic, side-effect-free. No DOM, no network, no editor state.
 *
 * The Probhat layout is a fixed-position keymap: each physical key produces one
 * Bengali glyph, and a few keys are "shifted variants" of the same physical key
 * (`&` -> ঞ, `{` -> ৈ, `}` -> ৌ, `|` -> ZWJ). The keymap in `probhat-map.json`
 * is the domain expert's ground truth and is the single source of truth here —
 * it is imported, never duplicated or edited.
 *
 * Conjuncts need no special handling: the hasanta key (`/` -> ্) is emitted in
 * place, and canonical Unicode ordering plus NFC yields the correct conjunct
 * forms (e.g. ক + ্ + র -> ক্র).
 */

import mapJson from '../../testdata/probhat-map.json';

export interface ProbhatMap {
  name: string;
  version: string;
  description: string;
  unshifted: Record<string, string>;
  shifted: Record<string, string>;
}

export const probhatMap = mapJson as ProbhatMap;

/**
 * Resolve a single character to its Bengali output.
 *
 * The map's `shifted` table holds the shifted variants of keys that also have an
 * unshifted form. `shifted` is consulted first so that e.g. `&` resolves to ঞ
 * rather than falling through to `unshifted`. Any character absent from both
 * tables passes through unchanged, so ASCII punctuation and spaces survive.
 */
function convertChar(char: string): string {
  const shifted = probhatMap.shifted[char];
  if (shifted !== undefined) return shifted;

  const unshifted = probhatMap.unshifted[char];
  if (unshifted !== undefined) return unshifted;

  return char;
}

/**
 * Convert Probhat-on-English-keyboard text into Bengali.
 *
 * Key-by-key and positional: every character is replaced by its mapped Bengali
 * glyph, and the hasanta lands exactly where its keystroke appeared. The result
 * is normalized to Unicode NFC so that canonically-equivalent spellings compare
 * equal.
 *
 * @param latinText Probhat Latin text (or any mixed text).
 * @returns The converted Bengali text, NFC-normalized.
 */
export function convert(latinText: string): string {
  if (latinText.length === 0) return '';

  let out = '';
  // Iterate by code point, so astral characters (e.g. ZWJ, emoji) stay intact
  // rather than being split into surrogate halves.
  for (const char of latinText) {
    out += convertChar(char);
  }

  return out.normalize('NFC');
}
