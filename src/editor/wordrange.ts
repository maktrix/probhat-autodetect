/**
 * The active word: the run of characters around the caret that the user is
 * still typing.
 *
 * Pure: no DOM, no network, no editor state. It works on a string and an
 * offset, which is what makes it testable in Node.
 *
 * The boundary rules are the detector's, not a second set. `isWordBoundary()`
 * and `dotJoinsWord()` come from `src/core/detector.ts`, so the editor cannot
 * disagree with the detector about where a word ends — which is exactly the
 * bug class the hyphen rule was (splitting `R-yr` into `R` + `yr` and
 * orphaning the first half).
 *
 * Two rules deserve their own note:
 *
 *   - The hyphen separates nothing. It is word-internal in both scripts.
 *   - A dot separates only when it is *not* part of a dotted initialism or a
 *     host name. `e.g.`, `U.S.A.`, `Ph.D.` and `example.com` keep their dots;
 *     a sentence-ending dot ends the word.
 */

import { dotJoinsWord, isWordBoundary } from '../core/detector';

/**
 * A range of document offsets.
 */
export interface Range {
  /** Inclusive start offset. */
  from: number;
  /** Exclusive end offset. */
  to: number;
}

/**
 * The word around a caret position.
 */
export interface ActiveWord extends Range {
  /** The word's text. */
  text: string;
}

/**
 * Find the word that ends at `position`.
 *
 * The word *starts* at the first word character to the left of `position`
 * and *ends* at `position`. It never extends to the right, because the text
 * to the right belongs to the rest of the document, not to the word being
 * finished.
 *
 * This matches the editor's real flow: the boundary keystroke is intercepted
 * in `keydown`, *before* the character is inserted, so the document still
 * holds the word and the caret sits immediately after it.
 *
 * A caret at the very start of the text, or one preceded by a boundary
 * character, has no word to its left and yields an empty word.
 *
 * @param text The full document text.
 * @param position The caret offset.
 */
export function findActiveWord(text: string, position: number): ActiveWord {
  const clamped = Math.max(0, Math.min(position, text.length));

  let from = clamped;
  while (from > 0) {
    const char = text[from - 1] ?? '';

    // The dot is tested first, because a dot is a word separator in general
    // but joins the two sides of an initialism or a host name. Testing the
    // generic boundary first would split `example.com` at the dot.
    if (char === '.') {
      if (!dotJoinsWord(text, from - 1)) break;
      from -= 1;
      continue;
    }

    if (isWordBoundary(char)) break;

    from -= 1;
  }

  return { from, to: clamped, text: text.slice(from, clamped) };
}
