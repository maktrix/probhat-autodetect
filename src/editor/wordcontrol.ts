/**
 * The inline word control: what the popover over a clicked word may offer.
 *
 * Pure: no DOM, no network, no editor state.
 *
 * The control is a small panel that appears over a word when the user clicks
 * it. It offers at most two actions:
 *
 *   - **Toggle** — put the word back to its original Latin, or convert it
 *     to Bengali.
 *   - **Never convert this word** — add the word to the persisted ignore
 *     list, so it is never converted again.
 *
 * Which actions are offered depends on the state of the word, and that
 * decision is what this module makes. The DOM module asks it, and renders
 * whatever it says. Keeping the decision here means the rules are testable
 * without a browser.
 *
 * The rules are:
 *
 *   - A word that is currently Bengali *and* is a recorded conversion can be
 *     toggled back to Latin. The Latin is known exactly.
 *   - A word that is currently Latin can be toggled to Bengali if the
 *     detector recognises it as Probhat. The detector can say no, so the
 *     toggle is offered but may fail — the caller reports the failure.
 *   - A word that is currently Bengali but is *not* a recorded conversion was
 *     typed as Bengali. There is no Latin to go back to, so there is no
 *     toggle.
 *   - A protected word — a URL, an email, a domain — can be ignored but not
 *     converted, so it gets the ignore action only.
 */

import { containsBengali } from './vocab';
import { isProtected } from './protected';
import type { ConvertedSpan } from './spans';

/**
 * The actions the inline control may offer.
 */
export type WordAction = 'toggle-to-latin' | 'toggle-to-bangla' | 'ignore' | 'unignore';

/**
 * What the inline control should show for a word.
 */
export interface WordControlState {
  /** The word under the cursor. */
  word: string;
  /** Where the word starts in the document. */
  from: number;
  /** Where the word ends in the document. */
  to: number;
  /** The actions the control offers, in display order. */
  actions: WordAction[];
  /** Why there is no toggle, when there is none. */
  toggleReason?: string;
  /** Is the word on the ignore list? */
  ignored: boolean;
  /** Is the word a recorded conversion? */
  converted: boolean;
  /** The Latin the word was converted from, when it was converted. */
  latin?: string;
}

/**
 * Work out what the inline control should offer for a word.
 *
 * @param word The word under the cursor.
 * @param from Where the word starts in the document.
 * @param to Where the word ends in the document.
 * @param span The recorded conversion covering the word, if any.
 * @param ignored Is the word on the ignore list?
 * @param convertible Can the word be converted to Bengali? The detector
 *   decides; the control asks.
 */
export function planWordControl(
  word: string,
  from: number,
  to: number,
  span: ConvertedSpan | undefined,
  ignored: boolean,
  convertible: boolean,
): WordControlState {
  const state: WordControlState = {
    word,
    from,
    to,
    actions: [],
    ignored,
    converted: span !== undefined,
  };

  if (span) {
    state.latin = span.latin;
    state.actions.push('toggle-to-latin');
  } else if (containsBengali(word)) {
    // Bengali that was typed as Bengali: there is no Latin to restore.
    state.toggleReason = 'no-original-latin';
  } else if (isProtected(word)) {
    // A URL, an email or a domain is not prose. It may be ignored, but it
    // is never converted.
    state.toggleReason = 'protected';
  } else if (!convertible) {
    state.toggleReason = 'not-probhat';
  } else {
    state.actions.push('toggle-to-bangla');
  }

  state.actions.push(ignored ? 'unignore' : 'ignore');

  return state;
}

/**
 * The label for an action, as the control shows it.
 *
 * @param action The action.
 */
export function describeWordAction(action: WordAction): string {
  switch (action) {
    case 'toggle-to-latin':
      return 'Show Latin';
    case 'toggle-to-bangla':
      return 'Convert to Bangla';
    case 'ignore':
      return 'Never convert this word';
    case 'unignore':
      return 'Allow this word again';
  }
}
