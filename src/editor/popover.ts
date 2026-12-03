/**
 * The inline word control's popover.
 *
 * The one DOM module besides `view.ts` — it creates and positions a small
 * panel over a clicked word. It makes no decisions: the actions it shows
 * come from {@link planWordControl}, and the actions it performs are handed
 * to it as callbacks.
 *
 * The popover is a plain `div` appended to the editor's own DOM, so it moves
 * with the editor and needs no portal or global positioning. It closes on the
 * next click elsewhere, on Escape, and whenever the document changes under
 * it.
 */

import {
  describeWordAction,
  planWordControl,
  type WordAction,
  type WordControlState,
} from './wordcontrol';
import type { ConvertedSpan } from './spans';

/**
 * What the popover needs to know to draw itself.
 */
export interface PopoverContext {
  /** The word under the cursor. */
  word: string;
  /** Where the word starts in the document. */
  from: number;
  /** Where the word ends in the document. */
  to: number;
  /** The recorded conversion covering the word, if any. */
  span?: ConvertedSpan | undefined;
  /** Is the word on the ignore list? */
  ignored: boolean;
  /** Can the word be converted to Bengali? */
  convertible: boolean;
  /** The screen rectangle the word occupies. */
  rect: { top: number; left: number; bottom: number; right: number };
}

/**
 * The actions the popover invokes.
 */
export interface PopoverHandlers {
  /** Put the word back to its original Latin. */
  onToggleToLatin: () => void;
  /** Convert the word to Bengali. */
  onToggleToBangla: () => void;
  /** Add the word to the ignore list. */
  onIgnore: () => void;
  /** Remove the word from the ignore list. */
  onUnignore: () => void;
}

/**
 * The popover over a clicked word.
 */
export class WordPopover {
  /** The panel element. */
  private readonly element: HTMLElement;

  /** The word the popover is currently showing. */
  private current: WordControlState | null = null;

  /**
   * Create the popover.
   *
   * @param parent The element to append the panel to.
   */
  constructor(parent: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'word-control';
    this.element.hidden = true;
    this.element.setAttribute('role', 'menu');
    this.element.addEventListener('mousedown', (event) => {
      // A click on the panel must not reach the editor, which would treat it
      // as a click on the document and close the panel before the button's
      // own handler runs.
      event.preventDefault();
      event.stopPropagation();
    });
    parent.appendChild(this.element);
  }

  /**
   * Show the popover over a word.
   *
   * @param context What to show and where.
   * @param handlers What the actions do.
   */
  show(context: PopoverContext, handlers: PopoverHandlers): void {
    const state = planWordControl(
      context.word,
      context.from,
      context.to,
      context.span,
      context.ignored,
      context.convertible,
    );

    this.current = state;
    this.render(state, handlers);

    this.element.hidden = false;
    this.position(context.rect);
  }

  /**
   * Hide the popover.
   */
  hide(): void {
    this.current = null;
    this.element.hidden = true;
    this.element.replaceChildren();
  }

  /**
   * Is the popover showing?
   */
  get visible(): boolean {
    return !this.element.hidden;
  }

  /**
   * The state the popover is showing, if any.
   */
  get state(): WordControlState | null {
    return this.current;
  }

  /**
   * The panel element, for tests and for styling.
   */
  get dom(): HTMLElement {
    return this.element;
  }

  /**
   * Remove the panel from the DOM.
   */
  destroy(): void {
    this.element.remove();
  }

  /**
   * Draw the actions.
   */
  private render(state: WordControlState, handlers: PopoverHandlers): void {
    this.element.replaceChildren();

    if (state.toggleReason) {
      const note = document.createElement('p');
      note.className = 'word-control__note';
      note.textContent = toggleNote(state.toggleReason);
      this.element.appendChild(note);
    }

    for (const action of state.actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'word-control__action';
      button.dataset.action = action;
      button.textContent = describeWordAction(action);
      button.addEventListener('click', () => {
        this.invoke(action, handlers);
      });
      this.element.appendChild(button);
    }
  }

  /**
   * Run one action and close the panel.
   */
  private invoke(action: WordAction, handlers: PopoverHandlers): void {
    switch (action) {
      case 'toggle-to-latin':
        handlers.onToggleToLatin();
        break;
      case 'toggle-to-bangla':
        handlers.onToggleToBangla();
        break;
      case 'ignore':
        handlers.onIgnore();
        break;
      case 'unignore':
        handlers.onUnignore();
        break;
    }

    this.hide();
  }

  /**
   * Put the panel just below the word.
   */
  private position(rect: { top: number; left: number; bottom: number; right: number }): void {
    this.element.style.top = `${rect.bottom}px`;
    this.element.style.left = `${rect.left}px`;
  }
}

/**
 * The note shown when there is no toggle to offer.
 */
function toggleNote(reason: string): string {
  switch (reason) {
    case 'protected':
      return 'This is not prose, so it is never converted.';
    case 'no-original-latin':
      return 'This was typed as Bangla, so there is no Latin to restore.';
    case 'not-probhat':
      return 'This is not a Probhat word.';
    default:
      return '';
  }
}
