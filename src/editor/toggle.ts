/**
 * Toggling a word between its Latin form and its Bengali form.
 *
 * Pure: no DOM, no network, no editor state.
 *
 * This is the logic behind the click-to-toggle control and behind the
 * one-keystroke revert. Both are the same operation in different clothes:
 *
 *   - **Reverting** a conversion puts the *original Latin keystrokes* back.
 *     The Latin is known exactly — it is what the user typed — so a revert
 *     is exact rather than a re-conversion.
 *   - **Toggling** a word that was converted puts the Latin back; toggling
 *     a word that is still Latin converts it to Bengali.
 *
 * The distinction matters for the *span store*. A word that is currently
 * Bengali and is toggled back to Latin must leave the store, because the
 * store's job is to record converted spans and a Latin word is not one. A
 * word that is currently Latin and is toggled to Bengali must join it.
 *
 * The Bengali side of a toggle is produced by the detector, so a toggle can
 * fail: a word that is not Probhat has no Bengali form. In that case the
 * toggle does nothing, and the caller says so.
 */

import { classify, type DetectorWordlists } from '../core/detector';
import { containsBengali } from './vocab';
import { isProtected } from './protected';

/**
 * The result of planning a toggle.
 */
export type TogglePlan =
  | {
      /** The word should be replaced with its Bengali form. */
      kind: 'to-bengali';
      /** Where the change starts. */
      from: number;
      /** Where the change ends. */
      to: number;
      /** The Latin that was replaced. */
      latin: string;
      /** The Bengali that replaces it. */
      bengali: string;
    }
  | {
      /** The word should be replaced with the Latin it originally had. */
      kind: 'to-latin';
      /** Where the change starts. */
      from: number;
      /** Where the change ends. */
      to: number;
      /** The Latin to restore. */
      latin: string;
      /** The Bengali that was replaced. */
      bengali: string;
    }
  | {
      /** Nothing should happen. */
      kind: 'none';
      /** Why nothing happened. */
      reason: string;
    };

/**
 * Plan the toggle of a word.
 *
 * @param from The start offset of the word.
 * @param to The end offset of the word.
 * @param text The word's current text.
 * @param lists The wordlists the detector consults.
 */
export function planToggle(
  from: number,
  to: number,
  text: string,
  lists: DetectorWordlists,
): TogglePlan {
  if (text.length === 0) {
    return { kind: 'none', reason: 'empty' };
  }

  // Already Bengali: the caller must supply the original Latin, which only
  // the span store knows. A Bengali word with no known Latin has nothing to
  // toggle to.
  if (containsBengali(text)) {
    return { kind: 'none', reason: 'no-original-latin' };
  }

  // A protected token is not prose, so a click must not convert it. The
  // protection must hold for the manual gesture as much as for the
  // automatic one.
  if (isProtected(text)) {
    return { kind: 'none', reason: 'protected' };
  }

  const classification = classify(text, lists, []);

  // The gate is the *label*, not the converted form. The detector always
  // populates `converted` — every token has a Bengali reading — so testing
  // it would convert every English word in the document.
  if (classification.label !== 'probhat') {
    return { kind: 'none', reason: 'not-probhat' };
  }

  return {
    kind: 'to-bengali',
    from,
    to,
    latin: text,
    bengali: classification.converted,
  };
}

/**
 * Plan the revert of a converted word.
 *
 * The revert is exact: the Latin is the keystrokes the user typed, restored
 * verbatim.
 *
 * @param from The start offset of the converted span.
 * @param to The end offset of the converted span.
 * @param latin The Latin the span replaced.
 * @param bengali The Bengali now in the document.
 */
export function planRevert(
  from: number,
  to: number,
  latin: string,
  bengali: string,
): TogglePlan {
  if (latin.length === 0) {
    return { kind: 'none', reason: 'empty' };
  }

  return { kind: 'to-latin', from, to, latin, bengali };
}
